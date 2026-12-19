// @file routes_settings.go
// @description GET/PATCH /api/people/settings (on or off, Pause, Only at night, whether Compass finds faces, progress; only the workspace owner changes them) and POST /api/people/notice (a member read the one-time notice). Turning People off queues the purge of every face of the workspace.
// Used by: routes.go (registration).
package faces

import (
	"net/http"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"

	"drift/internal/workspaces"
)

type progressJSON struct {
	Analysed int `json:"analysed"`
	Total    int `json:"total"`
}

// progress counts the analysed photos and all photos of the workspace (reads, not counters; the media index serves the total).
func progress(app core.App, workspace string) progressJSON {
	var p progressJSON
	_ = app.DB().NewQuery(`SELECT COUNT(*) FROM face_scans WHERE workspace = {:ws}`).Bind(dbx.Params{"ws": workspace}).Row(&p.Analysed)
	_ = app.DB().NewQuery(`SELECT COUNT(*) FROM items WHERE ` + photosCondition).Bind(dbx.Params{"ws": workspace}).Row(&p.Total)
	p.Analysed = min(p.Analysed, p.Total)
	return p
}

func (s *Service) settingsBody(e *core.RequestEvent, workspace string, m *workspaces.Membership) (map[string]any, error) {
	set, err := LoadSettings(e.App, workspace)
	if err != nil {
		return nil, err
	}
	owner := m.Role == workspaces.RoleOwner
	body := map[string]any{
		"enabled": set.Enabled, "nightOnly": set.NightOnly, "paused": set.Paused, "purging": set.Purging,
		"canManage": owner,
		"notice":    set.Enabled && !owner && noticeDue(e.App, workspace, e.Auth.Id),
		"compass":   s.Available(),
		"progress":  progressJSON{},
	}
	if set.Enabled {
		pr := progress(e.App, workspace)
		body["progress"] = pr
		body["status"] = s.status(e.App, workspace, set, pr)
	}
	return body, nil
}

// statusJSON is the honest one-line state of the analysis for Settings.
type statusJSON struct {
	// State is "no-compass", "analysing", "waiting" (for the night), "paused", "done" or "idle" (queued, about to start).
	State    string `json:"state"`
	Analysed int    `json:"analysed"`
	Total    int    `json:"total"`
	Faces    int    `json:"faces"`
	// Until is when a waiting scan starts by itself (RFC 3339, server time zone).
	Until string `json:"until,omitempty"`
}

func (s *Service) status(app core.App, workspace string, set Settings, pr progressJSON) statusJSON {
	st := statusJSON{Analysed: pr.Analysed, Total: pr.Total}
	_ = app.DB().NewQuery(`SELECT COUNT(*) FROM faces WHERE workspace = {:ws}`).Bind(dbx.Params{"ws": workspace}).Row(&st.Faces)
	var running int
	_ = app.DB().NewQuery(`SELECT COUNT(*) FROM jobs WHERE type = {:t} AND target = {:ws} AND state = 'running'`).
		Bind(dbx.Params{"t": JobScan, "ws": workspace}).Row(&running)
	switch g := set.gate(s.Now()); {
	case !s.Available():
		st.State = "no-compass"
	case set.Paused:
		st.State = "paused"
	case pr.Analysed >= pr.Total:
		st.State = "done"
	case running > 0:
		st.State = "analysing"
	case !g.Open && !g.Next.IsZero():
		st.State = "waiting"
		st.Until = g.Next.Format(time.RFC3339)
	default:
		st.State = "idle"
	}
	return st
}

// analyseNow is "Analyse now": it runs the scan right away even when "Only at night" is on and the night has not come.
func (s *Service) analyseNow(e *core.RequestEvent) error {
	ws := e.Request.URL.Query().Get("workspace")
	if _, err := workspaces.RequireMember(e, ws, workspaces.RoleMember); err != nil {
		return err
	}
	m, err := workspaces.RequireMember(e, ws, workspaces.RoleOwner)
	if err != nil {
		return router.NewForbiddenError("Only the workspace owner can change People", nil)
	}
	set, err := LoadSettings(e.App, ws)
	if err != nil {
		return err
	}
	if !set.Enabled || set.Purging {
		return errOff
	}
	if set.Paused {
		return router.NewApiError(http.StatusConflict, "People is paused", nil)
	}
	if !s.Available() {
		return router.NewApiError(http.StatusConflict, "People needs Compass", nil)
	}
	if err := s.startScanNow(ws, true); err != nil {
		return err
	}
	body, err := s.settingsBody(e, ws, m)
	if err != nil {
		return err
	}
	return e.JSON(http.StatusOK, body)
}

func (s *Service) getSettings(e *core.RequestEvent) error {
	ws := e.Request.URL.Query().Get("workspace")
	m, err := workspaces.RequireMember(e, ws, workspaces.RoleMember)
	if err != nil {
		return err
	}
	body, err := s.settingsBody(e, ws, m)
	if err != nil {
		return err
	}
	e.Response.Header().Set("Cache-Control", "no-store")
	return e.JSON(http.StatusOK, body)
}

func (s *Service) patchSettings(e *core.RequestEvent) error {
	ws := e.Request.URL.Query().Get("workspace")
	if _, err := workspaces.RequireMember(e, ws, workspaces.RoleMember); err != nil {
		return err
	}
	m, err := workspaces.RequireMember(e, ws, workspaces.RoleOwner)
	if err != nil {
		return router.NewForbiddenError("Only the workspace owner can change People", nil)
	}
	var in struct {
		Enabled   *bool `json:"enabled"`
		NightOnly *bool `json:"nightOnly"`
		Paused    *bool `json:"paused"`
	}
	if err := e.BindBody(&in); err != nil {
		return router.NewBadRequestError("Invalid body", err)
	}
	set, err := LoadSettings(e.App, ws)
	if err != nil {
		return err
	}
	if set.Purging && in.Enabled != nil && *in.Enabled {
		return router.NewApiError(http.StatusConflict, "Face data is still being deleted", nil)
	}
	was := set
	if in.Enabled != nil {
		set.Enabled = *in.Enabled
	}
	if in.NightOnly != nil {
		set.NightOnly = *in.NightOnly
	}
	if in.Paused != nil {
		set.Paused = *in.Paused
	}
	turnOff := was.Enabled && !set.Enabled
	if turnOff {
		set.Purging, set.Paused = true, false
	}
	if was.Enabled != set.Enabled && set.Enabled {
		set.Paused = false
	}
	if err := saveSettings(e.App, ws, set, s.Now()); err != nil {
		return err
	}
	switch {
	case turnOff:
		if err := s.enqueue(JobPurge, ws, s.Now(), ""); err != nil {
			return err
		}
	case set.Enabled && (!was.Enabled || (was.Paused && !set.Paused) || (was.NightOnly && !set.NightOnly)):
		if err := s.ensureScan(ws); err != nil {
			return err
		}
	}
	body, err := s.settingsBody(e, ws, m)
	if err != nil {
		return err
	}
	return e.JSON(http.StatusOK, body)
}

func (s *Service) dismissNotice(e *core.RequestEvent) error {
	ws := e.Request.URL.Query().Get("workspace")
	if _, err := workspaces.RequireMember(e, ws, workspaces.RoleMember); err != nil {
		return err
	}
	if err := markNotice(e.App, ws, e.Auth.Id, s.Now()); err != nil {
		return err
	}
	return e.NoContent(http.StatusNoContent)
}
