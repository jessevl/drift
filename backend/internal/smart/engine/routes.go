// @file routes.go
// @description The smart-folder endpoints: evaluate (a stored folder or a draft), counts (a batch for the sidebar and Drive rows) and drop-preview. Contracts are in docs/api/smart.md.
// Used by: internal/server (RegisterRoutes, RegisterHooks).
//
// Every handler requires a workspace member. Results are computed for the requesting user and carry an ETag made of the
// process id, the workspace revision, the structure epoch, the day in the user's time zone and a hash of the question,
// so an unchanged workspace is answered with 304 before any query runs.
package engine

import (
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/apis"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"

	"drift/internal/items"
	"drift/internal/smart"
	"drift/internal/types"
	"drift/internal/workspaces"
)

// MaxCountItems is how many smart folders one counts request may ask about.
const MaxCountItems = 30

// CountBudget is how long a counts request works before it answers with what it has.
const CountBudget = 300 * time.Millisecond

// RegisterRoutes binds the smart-folder endpoints.
func RegisterRoutes(r *router.Router[*core.RequestEvent]) {
	auth := apis.RequireAuth("users")
	r.POST("/api/smart/evaluate", evaluate).Bind(auth)
	r.POST("/api/smart/counts", counts).Bind(auth)
	r.POST("/api/smart/drop-preview", dropPreview).Bind(auth)
	r.POST("/api/smart/home", home).Bind(auth)
}

// home returns the "Smart folders" folder where new smart folders go when the caller names no other place, creating
// it on first use. It is a system folder, so a client cannot create it (the `system` field is server-only).
func home(e *core.RequestEvent) error {
	var body struct {
		Workspace string `json:"workspace"`
	}
	if err := e.BindBody(&body); err != nil {
		return badRequest("Invalid request body")
	}
	if _, err := workspaces.RequireMember(e, body.Workspace, workspaces.RoleMember); err != nil {
		return err
	}
	id, err := items.EnsureSmartHome(e.App, body.Workspace, e.Auth.Id)
	if err != nil {
		return err
	}
	return e.JSON(http.StatusOK, map[string]string{"id": id})
}

// RegisterHooks bumps the workspace revision whenever items or per-user item state change.
func RegisterHooks(app core.App) {
	touch := func(collection string) func(e *core.RecordEvent) error {
		return func(e *core.RecordEvent) error {
			switch collection {
			case "user_item_state":
				var ws string
				if err := e.App.DB().NewQuery(`SELECT workspace FROM items WHERE id = {:id}`).Bind(dbx.Params{"id": e.Record.GetString("item")}).Row(&ws); err == nil {
					smart.Touch(ws)
				}
			default:
				smart.Touch(e.Record.GetString("workspace"))
			}
			return e.Next()
		}
	}
	for _, c := range []string{"items", "user_item_state"} {
		app.OnRecordAfterCreateSuccess(c).BindFunc(touch(c))
		app.OnRecordAfterUpdateSuccess(c).BindFunc(touch(c))
		app.OnRecordAfterDeleteSuccess(c).BindFunc(touch(c))
	}
}

func badRequest(format string, args ...any) *router.ApiError {
	return router.NewBadRequestError(fmt.Sprintf(format, args...), nil)
}

// question is the part of a request that names a smart folder: a stored one or a draft document.
type question struct {
	Workspace string          `json:"workspace"`
	ID        string          `json:"id"`
	Key       string          `json:"key"`
	Doc       json.RawMessage `json:"doc"`
}

// load resolves the document of a question for a member of the workspace.
func (q question) load(e *core.RequestEvent) (smart.Doc, error) {
	if q.ID != "" {
		var row struct {
			Doc       string `db:"doc"`
			Workspace string `db:"workspace"`
			Type      string `db:"type"`
			Deleted   string `db:"deleted"`
		}
		err := e.App.DB().NewQuery(`SELECT COALESCE(doc, '') AS doc, workspace, type, deleted FROM items WHERE id = {:id}`).Bind(dbx.Params{"id": q.ID}).One(&row)
		if errors.Is(err, sql.ErrNoRows) || (err == nil && (row.Workspace != q.Workspace || row.Type != types.TypeSmart || row.Deleted != "")) {
			return smart.Doc{}, router.NewNotFoundError("Smart folder not found", nil)
		}
		if err != nil {
			return smart.Doc{}, err
		}
		doc, err := smart.ParseString(row.Doc)
		if err != nil {
			return doc, badRequest("%v", err)
		}
		return doc, nil
	}
	if len(q.Doc) == 0 {
		return smart.Doc{}, badRequest("Send an id or a doc")
	}
	doc, err := smart.Parse(q.Doc)
	if err != nil {
		return doc, badRequest("%v", err)
	}
	return doc, nil
}

func etagOf(ctx Context, doc smart.Doc, extra ...string) string {
	h := sha256.New()
	h.Write(doc.Canonical())
	h.Write([]byte(ctx.UserID + "|" + ctx.today().Format(dayLayout) + "|" + strings.Join(extra, "|")))
	return fmt.Sprintf(`"%s-%d-%d-%s"`, smart.ProcessID(), smart.Revision(ctx.Workspace), items.Epoch(), hex.EncodeToString(h.Sum(nil))[:16])
}

func matches(header, etag string) bool {
	for _, c := range strings.Split(header, ",") {
		if c = strings.TrimPrefix(strings.TrimSpace(c), "W/"); c == etag {
			return true
		}
	}
	return false
}

func evaluate(e *core.RequestEvent) error {
	var body struct {
		question
		Cursor string `json:"cursor"`
		Limit  int    `json:"limit"`
	}
	if err := e.BindBody(&body); err != nil {
		return badRequest("Invalid request body")
	}
	if _, err := workspaces.RequireMember(e, body.Workspace, workspaces.RoleMember); err != nil {
		return err
	}
	doc, err := body.question.load(e)
	if err != nil {
		return err
	}
	ctx := NewContext(e.App, body.Workspace, e.Auth.Id, time.Now())
	h := e.Response.Header()
	h.Set("Cache-Control", "private, no-cache")
	// Record writes do not move the workspace revision, so a records smart folder is always evaluated.
	if !doc.ShowsRows() {
		etag := etagOf(ctx, doc, body.Cursor, fmt.Sprint(body.Limit))
		h.Set("ETag", etag)
		if matches(e.Request.Header.Get("If-None-Match"), etag) {
			return e.NoContent(http.StatusNotModified)
		}
	}
	res, err := Evaluate(ctx, doc, body.Cursor, body.Limit, body.Cursor == "")
	if err != nil {
		if strings.Contains(err.Error(), "invalid cursor") {
			return badRequest("Invalid cursor")
		}
		return err
	}
	return e.JSON(http.StatusOK, res)
}

type countValue struct {
	Total  int  `json:"total"`
	Capped bool `json:"capped"`
}

func counts(e *core.RequestEvent) error {
	var body struct {
		Workspace string `json:"workspace"`
		Items     []struct {
			ID  string          `json:"id"`
			Key string          `json:"key"`
			Doc json.RawMessage `json:"doc"`
		} `json:"items"`
	}
	if err := e.BindBody(&body); err != nil {
		return badRequest("Invalid request body")
	}
	if _, err := workspaces.RequireMember(e, body.Workspace, workspaces.RoleMember); err != nil {
		return err
	}
	if len(body.Items) > MaxCountItems {
		return badRequest("At most %d smart folders per request", MaxCountItems)
	}
	ctx := NewContext(e.App, body.Workspace, e.Auth.Id, time.Now())
	type job struct {
		name string
		doc  smart.Doc
	}
	var jobs []job
	rows := false // a records smart folder has no revision to cache on
	hash := sha256.New()
	for _, it := range body.Items {
		q := question{Workspace: body.Workspace, ID: it.ID, Doc: it.Doc}
		name := it.ID
		if name == "" {
			name = it.Key
		}
		if name == "" {
			return badRequest("Each entry needs an id or a key")
		}
		doc, err := q.load(e)
		if err != nil {
			var apiErr *router.ApiError
			if errors.As(err, &apiErr) && apiErr.Status == http.StatusNotFound {
				continue // a missing smart folder has no count
			}
			return err
		}
		hash.Write([]byte(name))
		hash.Write(doc.Canonical())
		rows = rows || doc.ShowsRows()
		jobs = append(jobs, job{name, doc})
	}
	etag := fmt.Sprintf(`"%s-%d-%d-%s"`, smart.ProcessID(), smart.Revision(ctx.Workspace), items.Epoch(),
		hex.EncodeToString(hash.Sum([]byte(ctx.UserID + ctx.today().Format(dayLayout))))[:16])
	e.Response.Header().Set("Cache-Control", "private, no-cache")
	if !rows {
		e.Response.Header().Set("ETag", etag)
		if matches(e.Request.Header.Get("If-None-Match"), etag) {
			return e.NoContent(http.StatusNotModified)
		}
	}

	deadline := time.Now().Add(CountBudget)
	out := make(map[string]*countValue, len(jobs))
	for _, j := range jobs {
		if time.Now().After(deadline) {
			out[j.name] = nil
			continue
		}
		v, err := CountDoc(ctx, j.doc, deadline)
		if err != nil {
			out[j.name] = nil // unfinished: the client retries it
			continue
		}
		out[j.name] = v
	}
	return e.JSON(http.StatusOK, map[string]any{"counts": out})
}

// CountDoc counts one document within the deadline.
func CountDoc(ctx Context, doc smart.Doc, deadline time.Time) (*countValue, error) {
	if doc.ShowsRows() {
		return countRows(ctx, doc, deadline)
	}
	plan, err := Compile(doc, ctx)
	if err != nil {
		return nil, err
	}
	qctx, cancel := contextUntil(deadline)
	defer cancel()
	n, capped, err := count(qctx, ctx, plan)
	if err != nil {
		return nil, err
	}
	return &countValue{Total: n, Capped: capped}, nil
}
