// @file routes_settings.go
// @description Settings › Compass, for the server owner: GET/PUT /api/compass/settings (the address and token, locked when DRIFT_COMPASS_URL sets them; whether Compass answers, its version, device and models, what it is still loading; the switch per feature and how far the background work is), POST /api/compass/test (try an address and token without saving) and POST /api/compass/catchup (read the whole backlog of a workspace now instead of at night).
// Used by: routes.go (registration).
package compass

import (
	"context"
	"net/http"
	"slices"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"

	"drift/internal/accounts"
	"drift/internal/workspaces"
)

func requireOwner(e *core.RequestEvent) error {
	if !accounts.IsAdmin(e.Auth) {
		return router.NewForbiddenError("Only the server owner can change Compass", nil)
	}
	return nil
}

type progressJSON struct {
	Done  int `json:"done"`
	Total int `json:"total"`
}

// progressOf counts how far the background work of a workspace is, per feature (reads for Settings, not a hot path).
func (s *Service) progressOf(workspace string) map[string]progressJSON {
	caps, _ := s.Caps()
	count := func(q string, params dbx.Params) int {
		var n int
		_ = s.App.DB().NewQuery(q).Bind(params).Row(&n)
		return n
	}
	p := dbx.Params{"ws": workspace, "since": "", "ti": caps.TextModel(), "im": caps.ImageModel()}
	out := map[string]progressJSON{}
	out[FeaturePictures] = progressJSON{
		Done:  count(`SELECT COUNT(*) FROM items WHERE `+photoCondition+` AND EXISTS (SELECT 1 FROM ai_done d WHERE d.item = items.id AND d.space = 'image' AND d.stamp = items.currentVersion AND d.model = {:im})`, p),
		Total: count(`SELECT COUNT(*) FROM items WHERE `+photoCondition, p),
	}
	out[FeatureMeaning] = progressJSON{
		Done:  count(`SELECT COUNT(*) FROM items WHERE `+textCondition+` AND EXISTS (SELECT 1 FROM ai_done d WHERE d.item = items.id AND d.space = 'text' AND d.stamp = items.updated AND d.model = {:ti})`, p),
		Total: count(`SELECT COUNT(*) FROM items WHERE `+textCondition, p),
	}
	return out
}

func (s *Service) settingsBody(workspace string) map[string]any {
	s.mu.RLock()
	st, caps, ok, capsErr, client := s.stored, s.caps, s.capsOK, s.capsErr, s.client
	s.mu.RUnlock()
	url := st.URL
	if s.Locked() {
		url = s.EnvURL
	}
	state := "off"
	switch {
	case client == nil:
	case ok && len(caps.Loading) > 0:
		state = "loading"
	case ok:
		state = "connected"
	default:
		state = "unreachable"
	}
	features := []map[string]any{}
	for _, f := range append(append([]string{}, Switchable...), FeatureFaces) {
		features = append(features, map[string]any{"id": f, "on": !st.isOff(f), "supported": ok && caps.Supports(f), "switch": f != FeatureFaces})
	}
	body := map[string]any{
		"url": url, "tokenSet": (s.Locked() && s.EnvToken != "") || (!s.Locked() && st.Token != ""), "locked": s.Locked(),
		"state": state, "error": capsErr, "features": features,
		"night": map[string]int{"start": NightStart, "end": NightEnd},
	}
	if ok {
		body["version"], body["device"], body["models"], body["loading"] = caps.Version, caps.Device, caps.Models, caps.Loading
	}
	if workspace != "" && client != nil {
		body["progress"] = s.progressOf(workspace)
	}
	return body
}

func (s *Service) getSettings(e *core.RequestEvent) error {
	if err := requireOwner(e); err != nil {
		return err
	}
	ws := e.Request.URL.Query().Get("workspace")
	if ws != "" {
		if _, err := workspaces.RequireMember(e, ws, workspaces.RoleMember); err != nil {
			return err
		}
	}
	e.Response.Header().Set("Cache-Control", "no-store")
	return e.JSON(http.StatusOK, s.settingsBody(ws))
}

func (s *Service) putSettings(e *core.RequestEvent) error {
	if err := requireOwner(e); err != nil {
		return err
	}
	var in struct {
		URL   *string  `json:"url"`
		Token *string  `json:"token"`
		Off   []string `json:"off"`
	}
	if err := e.BindBody(&in); err != nil {
		return router.NewBadRequestError("Invalid body", err)
	}
	st := loadStored(e.App)
	if (in.URL != nil || in.Token != nil) && s.Locked() {
		return router.NewApiError(http.StatusConflict, "The address is set by the server's environment", nil)
	}
	if in.URL != nil {
		u, err := validURL(*in.URL)
		if err != nil {
			return router.NewBadRequestError(err.Error(), nil)
		}
		if u != st.URL && in.Token == nil {
			st.Token = "" // the saved token is never sent to another address: a new address needs its token entered again
		}
		st.URL = u
	}
	if in.Token != nil {
		st.Token = *in.Token
	}
	if in.Off != nil {
		st.Off = slices.DeleteFunc(slices.Clone(in.Off), func(f string) bool { return !slices.Contains(Switchable, f) })
	}
	if err := saveStored(e.App, st); err != nil {
		return err
	}
	s.Reload()
	ctx, cancel := context.WithTimeout(e.Request.Context(), 15*time.Second)
	defer cancel()
	_ = s.Refresh(ctx)
	return e.JSON(http.StatusOK, s.settingsBody(e.Request.URL.Query().Get("workspace")))
}

// test tries an address and token (the saved ones when none are given) without saving them. The saved token goes only
// to the saved address: another address is tried with the token typed, or none.
func (s *Service) test(e *core.RequestEvent) error {
	if err := requireOwner(e); err != nil {
		return err
	}
	var in struct {
		URL   string `json:"url"`
		Token string `json:"token"`
	}
	if e.Request.ContentLength != 0 {
		if err := e.BindBody(&in); err != nil {
			return router.NewBadRequestError("Invalid body", err)
		}
	}
	c := s.Client()
	if in.URL != "" && !s.Locked() {
		u, err := validURL(in.URL)
		if err != nil {
			return router.NewBadRequestError(err.Error(), nil)
		}
		tok := in.Token
		if saved := loadStored(e.App); tok == "" && u == saved.URL {
			tok = saved.Token
		}
		c = NewClient(u, tok)
	}
	if c == nil {
		return e.JSON(http.StatusOK, map[string]any{"ok": false, "error": "No address"})
	}
	ctx, cancel := context.WithTimeout(e.Request.Context(), 10*time.Second)
	defer cancel()
	start := time.Now()
	caps, err := c.Capabilities(ctx)
	if err != nil {
		return e.JSON(http.StatusOK, map[string]any{"ok": false, "error": err.Error()})
	}
	return e.JSON(http.StatusOK, map[string]any{"ok": true, "version": caps.Version, "device": caps.Device, "ms": time.Since(start).Milliseconds()})
}

func (s *Service) catchup(e *core.RequestEvent) error {
	if err := requireOwner(e); err != nil {
		return err
	}
	ws := e.Request.URL.Query().Get("workspace")
	if _, err := workspaces.RequireMember(e, ws, workspaces.RoleMember); err != nil {
		return err
	}
	if s.Client() == nil {
		return router.NewApiError(http.StatusConflict, "Compass is not set up", nil)
	}
	if err := s.enqueue(ws, true, true); err != nil {
		return err
	}
	return e.JSON(http.StatusOK, s.settingsBody(ws))
}
