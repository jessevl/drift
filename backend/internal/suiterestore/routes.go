// @file routes.go
// @description The suite restore routes: POST /api/suite/restore/plan, PUT /api/suite/restore/blob and POST /api/suite/restore/apply, with which Yard puts chosen files from a backup's index straight back into Drift. Push key only (Authorization: Suite <key>); standalone they answer 404.
// Used by: internal/server (registerRoutes). Contract: docs/api/suite-restore.md.
package suiterestore

import (
	"database/sql"
	"encoding/json"
	"errors"
	"net/http"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/apis"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"

	"drift/internal/blobs"
	"drift/internal/suite"
	"drift/internal/uploads"
	"drift/internal/webdav"
)

// maxBody bounds the JSON bodies of plan and apply (1000 rows with 4 KB paths fit).
const maxBody = 1 << 20

// RegisterRoutes binds the three routes. m is nil when standalone (they answer 404).
func RegisterRoutes(r *router.Router[*core.RequestEvent], m *suite.Managed, svc *uploads.Service) {
	h := &handler{svc: svc, now: time.Now, blobCap: diskCap(svc)}
	m.PushRoute(r, http.MethodPost, "/api/suite/restore/plan", h.plan)
	// PocketBase cuts bodies over 32 MB by default, which made every file above that size fail with a 500 against a real Drift; the
	// blob is streamed to a staging file and bounded by the quota, the free disk space and its hash, so the route has no body limit of its own.
	m.PushRoute(r, http.MethodPut, "/api/suite/restore/blob", h.putBlob).Bind(apis.BodyLimit(0))
	m.PushRoute(r, http.MethodPost, "/api/suite/restore/apply", h.apply)
}

type handler struct {
	svc *uploads.Service
	now func() time.Time
	// blobCap is the most bytes one blob may have: normal uploads have no size limit of their own beyond the quota, so
	// the limit is the free space on the disk less a margin. ok is false when it is unknown (files on S3).
	blobCap func() (int64, bool)
}

// diskMargin is the free space left over by the largest blob accepted.
const diskMargin = 256 << 20

// FreeSpace reads the free disk space; tests replace it.
var FreeSpace = webdav.StorageFree

func diskCap(svc *uploads.Service) func() (int64, bool) {
	return func() (int64, bool) {
		free, ok := FreeSpace(svc.App)
		return max(free-diskMargin, 0), ok
	}
}

type request struct {
	Workspace string `json:"workspace"`
	Rows      []Row  `json:"rows"`
}

// PlanRow is the answer for one row of a plan.
type PlanRow struct {
	Fate   string `json:"fate"` // restore, same or refused
	As     string `json:"as,omitempty"`
	Need   bool   `json:"need"`
	Reason string `json:"reason,omitempty"`
}

// ApplyRow is the answer for one row of an apply.
type ApplyRow struct {
	Result string `json:"result"` // restored, same or refused
	As     string `json:"as,omitempty"`
	Reason string `json:"reason,omitempty"`
}

const gone = "This workspace is no longer in Drift. Copy the files to a folder instead."

// read parses the body and finds the workspace; it returns the owner (the creator of restored items).
func (h *handler) read(e *core.RequestEvent) (req request, owner string, err error) {
	e.Request.Body = http.MaxBytesReader(e.Response, e.Request.Body, maxBody)
	if err := json.NewDecoder(e.Request.Body).Decode(&req); err != nil || req.Workspace == "" || req.Rows == nil {
		return req, "", router.NewBadRequestError(`Send {"workspace": "<id>", "rows": [...]} as JSON, at most 1 MB.`, nil)
	}
	if len(req.Rows) > MaxRows {
		return req, "", router.NewBadRequestError("At most 1000 rows per call.", nil)
	}
	owner, err = h.owner(req.Workspace)
	return req, owner, err
}

// owner returns the workspace's owner, or a 404 with a plain message when the workspace is gone.
func (h *handler) owner(ws string) (string, error) {
	var owner string
	err := h.svc.App.DB().NewQuery("SELECT COALESCE(owner, '') FROM workspaces WHERE id = {:id}").Bind(dbx.Params{"id": ws}).Row(&owner)
	if errors.Is(err, sql.ErrNoRows) || err == nil && owner == "" {
		return "", router.NewNotFoundError(gone, nil)
	}
	return owner, err
}

func (h *handler) plan(e *core.RequestEvent) error {
	req, _, err := h.read(e)
	if err != nil {
		return err
	}
	held := map[string]bool{}
	out := make([]PlanRow, len(req.Rows))
	for i, row := range req.Rows {
		p, reason := check(row, h.now())
		if reason != "" {
			out[i] = PlanRow{Fate: Refused, Reason: reason}
			continue
		}
		l, err := locate(h.svc.App, req.Workspace, p)
		if err != nil {
			return e.InternalServerError("", err)
		}
		switch {
		case l.reason != "":
			out[i] = PlanRow{Fate: Refused, Reason: l.reason}
		case l.same:
			out[i] = PlanRow{Fate: "same", As: l.as(p)}
		default:
			has, ok := held[p.sha]
			if !ok {
				if has, err = heldBy(h.svc, req.Workspace, p.sha); err != nil {
					return e.InternalServerError("", err)
				}
				held[p.sha] = has
			}
			out[i] = PlanRow{Fate: "restore", As: l.as(p), Need: !has}
		}
	}
	return e.JSON(http.StatusOK, map[string]any{"rows": out})
}

func (h *handler) apply(e *core.RequestEvent) error {
	req, owner, err := h.read(e)
	if err != nil {
		return err
	}
	out := make([]ApplyRow, len(req.Rows))
	for i, row := range req.Rows {
		p, reason := check(row, h.now())
		if reason != "" {
			out[i] = ApplyRow{Result: Refused, Reason: reason}
			continue
		}
		o, err := applyRow(e.Request.Context(), h.svc, req.Workspace, owner, p)
		if err != nil {
			// The row's transaction rolled back, so nothing of it is left; the others go on and a second call retries it.
			e.App.Logger().Error("suite restore: apply a row", "workspace", req.Workspace, "error", err)
			out[i] = ApplyRow{Result: Refused, Reason: "Drift could not restore this file just now. Try again."}
			continue
		}
		out[i] = ApplyRow{Result: o.result, As: o.as, Reason: o.reason}
	}
	return e.JSON(http.StatusOK, map[string]any{"rows": out})
}

func (h *handler) putBlob(e *core.RequestEvent) error {
	q := e.Request.URL.Query()
	ws := q.Get("workspace")
	m := blobValue.FindStringSubmatch(q.Get("blob"))
	if m == nil || m[2][:2] != m[1] || ws == "" {
		return router.NewBadRequestError("Send ?workspace=<id>&blob=blobs/<2 hex>/<64 hex>.", nil)
	}
	sha := m[2]
	if _, err := h.owner(ws); err != nil {
		return err
	}
	// Quota: a blob the workspace already counts adds nothing. Otherwise the bytes must fit, checked up front when the
	// length is known and while reading when it is not.
	limit := int64(-1) // no limit
	capBytes, capped := h.blobCap()
	if capped && e.Request.ContentLength > capBytes {
		return router.NewApiError(http.StatusRequestEntityTooLarge, "Not enough free space on the disk for this file.", nil)
	}
	if capped {
		limit = capBytes
	}
	if holds, err := h.svc.Store.WorkspaceHolds(ws, sha); err != nil {
		return e.InternalServerError("", err)
	} else if !holds {
		if n := e.Request.ContentLength; n > 0 {
			if err := h.svc.CheckQuota(ws, n); err != nil {
				return err
			}
		}
		free, limited, err := h.svc.Free(ws)
		if err != nil {
			return e.InternalServerError("", err)
		}
		if limited && (limit < 0 || free < limit) {
			limit = free
		}
	}
	_, err := h.svc.Store.IngestVerified(e.Request.Context(), ws, e.Request.Body, "", sha, limit)
	switch {
	case errors.Is(err, blobs.ErrHashMismatch):
		return router.NewApiError(http.StatusUnprocessableEntity, "The bytes sent do not match the blob they were sent for; nothing was kept.", nil)
	case errors.Is(err, blobs.ErrOverLimit):
		free, _, _ := h.svc.Free(ws)
		if qerr := h.svc.CheckQuota(ws, free+1); qerr != nil {
			return qerr
		}
		return router.NewApiError(http.StatusRequestEntityTooLarge, "Not enough storage in this workspace.", nil)
	case err != nil:
		return e.InternalServerError("", err)
	}
	return e.JSON(http.StatusOK, map[string]any{"ok": true})
}
