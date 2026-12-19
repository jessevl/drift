// @file pages.go
// @description Page history endpoints: list (with the virtual current version), snapshot document and text, named snapshots, labels, delete, the leave checkpoint, and restore.
// Used by: routes.go. Contracts are documented in docs/api/versions.md ("Pages").
//
// Snapshots are rows of doc_versions that point at a gzip blob (internal/doclog). Reading one needs workspace
// membership; changing history needs the same (workspaces have no read-only role). A restore writes the old document
// back through the normal record save, so derived fields, links, assets, search and counters follow, and it is
// itself a new state: the current page is saved as a restore point first.
package versions

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"

	"drift/internal/activity"
	"drift/internal/doclog"
	"drift/internal/preview"
	"drift/internal/types"
	"drift/internal/types/pkg"
)

// pageSize is how many snapshots one list response carries.
const pageSize = 50

// currentID is the id of the virtual current version.
const currentID = "current"

// Editor is a person who edited in a snapshot's window.
type Editor struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

// PageVersion is one entry of a page's history.
type PageVersion struct {
	ID            string   `json:"id"`
	Created       string   `json:"created"`
	CreatedBy     string   `json:"createdBy"`
	CreatedByName string   `json:"createdByName"`
	Editors       []Editor `json:"editors"`
	Kind          string   `json:"kind"`
	Label         string   `json:"label"`
	Size          int64    `json:"size"`
	Blocks        int      `json:"blocks"`
	TextLen       int      `json:"textLen"`
	Current       bool     `json:"current"`
}

type pageRow struct {
	ID            string `db:"id"`
	Created       string `db:"created"`
	CreatedBy     string `db:"createdBy"`
	CreatedByName string `db:"createdByName"`
	Editors       string `db:"editors"`
	Kind          string `db:"kind"`
	Label         string `db:"label"`
	Size          int64  `db:"size"`
	Blocks        int    `db:"blocks"`
	TextLen       int    `db:"textLen"`
}

// pageListSQL reads a page of snapshots newest first straight off idx_doc_versions_item (item, created). The cursor is
// the id of the last row of the previous page.
const pageListSQL = `SELECT v.id, v.created, COALESCE(v.createdBy, '') AS createdBy, COALESCE(u.name, '') AS createdByName,
		COALESCE(v.editors, '[]') AS editors, v.kind, COALESCE(v.label, '') AS label, v.size, v.blocks, v.textLen
	FROM doc_versions v LEFT JOIN users u ON u.id = v.createdBy
	WHERE v.item = {:item} %s
	ORDER BY v.created DESC, v.rowid DESC LIMIT {:limit}`

const afterClause = `AND (v.created, v.rowid) < (SELECT created, rowid FROM doc_versions WHERE id = {:after} AND item = {:item})`

// ListPage returns up to limit snapshots of the item, newest first, starting after the snapshot `after` ("" for the first page).
func ListPage(db dbx.Builder, item, after string, limit int) ([]PageVersion, error) {
	clause, params := "", dbx.Params{"item": item, "limit": limit}
	if after != "" {
		clause, params["after"] = afterClause, after
	}
	return queryRows(db, clause, params)
}

func queryRows(db dbx.Builder, clause string, params dbx.Params) ([]PageVersion, error) {
	var rows []pageRow
	if err := db.NewQuery(fmt.Sprintf(pageListSQL, clause)).Bind(params).All(&rows); err != nil {
		return nil, fmt.Errorf("list snapshots: %w", err)
	}
	ids := map[string]bool{}
	for _, r := range rows {
		for _, id := range decodeEditors(r.Editors) {
			ids[id] = true
		}
	}
	names, err := userNames(db, ids)
	if err != nil {
		return nil, err
	}
	out := make([]PageVersion, len(rows))
	for i, r := range rows {
		v := PageVersion{ID: r.ID, Created: r.Created, CreatedBy: r.CreatedBy, CreatedByName: r.CreatedByName, Kind: r.Kind,
			Label: r.Label, Size: r.Size, Blocks: r.Blocks, TextLen: r.TextLen, Editors: []Editor{}}
		for _, id := range decodeEditors(r.Editors) {
			v.Editors = append(v.Editors, Editor{ID: id, Name: names[id]})
		}
		out[i] = v
	}
	return out, nil
}

func decodeEditors(raw string) []string {
	var ids []string
	_ = json.Unmarshal([]byte(raw), &ids)
	return ids
}

func userNames(db dbx.Builder, ids map[string]bool) (map[string]string, error) {
	names := map[string]string{}
	if len(ids) == 0 {
		return names, nil
	}
	list := make([]string, 0, len(ids))
	for id := range ids {
		list = append(list, id)
	}
	in, params := inList(list)
	var rows []struct {
		ID   string `db:"id"`
		Name string `db:"name"`
	}
	if err := db.NewQuery(`SELECT id, COALESCE(NULLIF(name, ''), email) AS name FROM users WHERE id IN (` + in + `)`).Bind(params).All(&rows); err != nil {
		return nil, err
	}
	for _, r := range rows {
		names[r.ID] = r.Name
	}
	return names, nil
}

func inList(ids []string) (string, dbx.Params) {
	params := dbx.Params{}
	parts := make([]string, len(ids))
	for i, id := range ids {
		k := fmt.Sprintf("u%d", i)
		parts[i], params[k] = "{:"+k+"}", id
	}
	return strings.Join(parts, ","), params
}

// currentVersion is the live document as the top row of the list.
func currentVersion(db dbx.Builder, item string) (PageVersion, error) {
	var row struct {
		Updated   string `db:"updated"`
		UpdatedBy string `db:"updatedBy"`
		Name      string `db:"name"`
		Size      int64  `db:"size"`
		Doc       string `db:"doc"`
	}
	err := db.NewQuery(`SELECT i.updated, COALESCE(i.updatedBy, '') AS updatedBy, COALESCE(u.name, '') AS name, i.size, COALESCE(i.doc, '') AS doc
		FROM items i LEFT JOIN users u ON u.id = i.updatedBy WHERE i.id = {:id}`).Bind(dbx.Params{"id": item}).One(&row)
	if err != nil {
		return PageVersion{}, err
	}
	blocks, textLen := doclog.Stats(row.Doc)
	v := PageVersion{ID: currentID, Created: row.Updated, CreatedBy: row.UpdatedBy, CreatedByName: row.Name, Kind: "current", Size: row.Size,
		Blocks: blocks, TextLen: textLen, Current: true, Editors: []Editor{}}
	if row.UpdatedBy != "" {
		v.Editors = append(v.Editors, Editor{ID: row.UpdatedBy, Name: row.Name})
	}
	return v, nil
}

func listPage(e *core.RequestEvent, f *fileRow) error {
	after := e.Request.URL.Query().Get("after")
	size := pageSize
	if n, err := strconv.Atoi(e.Request.URL.Query().Get("limit")); err == nil && n >= 1 && n < pageSize {
		size = n // the header caption asks for just the newest snapshot
	}
	rows, err := ListPage(e.App.DB(), f.ID, after, size+1)
	if err != nil {
		return err
	}
	next := ""
	if len(rows) > size {
		rows = rows[:size]
		next = rows[size-1].ID
	}
	if after == "" {
		cur, err := currentVersion(e.App.DB(), f.ID)
		if err != nil {
			return err
		}
		rows = append([]PageVersion{cur}, rows...)
	}
	return e.JSON(http.StatusOK, map[string]any{"versions": rows, "next": next})
}

// tracker returns the page history of the app, or an error when the server runs without it.
func tracker(e *core.RequestEvent) (*doclog.Tracker, error) {
	t := doclog.Get(e.App)
	if t == nil {
		return nil, router.NewApiError(http.StatusServiceUnavailable, "Page history is not available", nil)
	}
	return t, nil
}

// docOf returns the canonical document of a snapshot, or of the live item for the id "current".
func docOf(e *core.RequestEvent, f *fileRow) ([]byte, bool, error) {
	vid := e.Request.PathValue("vid")
	if vid == currentID {
		it, ok, err := doclog.LoadItem(e.App.DB(), f.ID)
		if err != nil || !ok {
			return nil, false, err
		}
		doc, err := doclog.Canonical(it.Doc)
		return doc, err == nil, err
	}
	t, err := tracker(e)
	if err != nil {
		return nil, false, err
	}
	return t.OpenDoc(vid, f.ID)
}

func pageDoc(e *core.RequestEvent) error {
	f, err := itemOfRequest(e)
	if err != nil {
		return err
	}
	if !isVersioned(f) {
		return router.NewNotFoundError("Version not found", nil)
	}
	doc, ok, err := docOf(e, f)
	if err != nil {
		return err
	}
	if !ok {
		return router.NewNotFoundError("Version not found", nil)
	}
	if e.Request.PathValue("vid") != currentID {
		// Snapshots never change and the id is unique; the caller could read the live document anyway.
		e.Response.Header().Set("Cache-Control", "private, max-age=31536000, immutable")
	} else {
		e.Response.Header().Set("Cache-Control", "no-store")
	}
	e.Response.Header().Set("Content-Type", "application/json; charset=utf-8")
	e.Response.WriteHeader(http.StatusOK)
	_, err = e.Response.Write(doc)
	return err
}

func pageText(e *core.RequestEvent) error {
	f, err := itemOfRequest(e)
	if err != nil {
		return err
	}
	if !isVersioned(f) {
		return router.NewNotFoundError("Version not found", nil)
	}
	doc, ok, err := docOf(e, f)
	if err != nil {
		return err
	}
	if !ok {
		return router.NewNotFoundError("Version not found", nil)
	}
	if e.Request.PathValue("vid") != currentID {
		e.Response.Header().Set("Cache-Control", "private, max-age=31536000, immutable")
	} else {
		e.Response.Header().Set("Cache-Control", "no-store")
	}
	text := strings.Join(preview.BlockLines(string(doc)), "\n")
	if doclog.IsBoard(string(doc)) {
		text = preview.WhiteboardText(string(doc)) // a board's text elements, not page blocks
	}
	return e.Blob(http.StatusOK, "text/plain; charset=utf-8", []byte(text))
}

func validLabel(raw string, required bool) (string, error) {
	label := strings.TrimSpace(raw)
	if len([]rune(label)) > doclog.MaxLabel {
		return "", router.NewBadRequestError(fmt.Sprintf("A label is at most %d characters", doclog.MaxLabel), nil)
	}
	if required && label == "" {
		return "", router.NewBadRequestError("A name is required", nil)
	}
	return label, nil
}

func createNamed(e *core.RequestEvent) error {
	f, err := itemOfRequest(e)
	if err != nil {
		return err
	}
	if !isVersioned(f) {
		return router.NewNotFoundError("Item not found", nil)
	}
	var body struct {
		Label string `json:"label"`
	}
	if err := e.BindBody(&body); err != nil {
		return router.NewBadRequestError("Invalid request body", nil)
	}
	label, err := validLabel(body.Label, true)
	if err != nil {
		return err
	}
	t, err := tracker(e)
	if err != nil {
		return err
	}
	taken, err := t.Named(e.Request.Context(), f.ID, label, e.Auth.Id)
	if err != nil {
		return err
	}
	if taken == nil {
		return router.NewNotFoundError("Item not found", nil)
	}
	return respondVersion(e, taken.ID, f.ID)
}

func respondVersion(e *core.RequestEvent, id, item string) error {
	v, err := oneVersion(e.App.DB(), item, id)
	if err != nil {
		return err
	}
	return e.JSON(http.StatusOK, map[string]any{"version": v})
}

func oneVersion(db dbx.Builder, item, id string) (PageVersion, error) {
	rows, err := queryRows(db, `AND v.id = {:id}`, dbx.Params{"item": item, "id": id, "limit": 1})
	if err != nil {
		return PageVersion{}, err
	}
	if len(rows) == 0 {
		return PageVersion{}, router.NewNotFoundError("Version not found", nil)
	}
	return rows[0], nil
}

func labelPage(e *core.RequestEvent, f *fileRow, raw string) error {
	label, err := validLabel(raw, false)
	if err != nil {
		return err
	}
	vid := e.Request.PathValue("vid")
	// A label protects the snapshot from thinning (it becomes named); clearing it returns a named one to auto.
	res, err := e.App.DB().NewQuery(`UPDATE doc_versions SET label = {:l},
			kind = CASE WHEN {:l} != '' THEN 'named' WHEN kind = 'named' THEN 'auto' ELSE kind END
		WHERE id = {:v} AND item = {:i}`).Bind(dbx.Params{"l": label, "v": vid, "i": f.ID}).Execute()
	if err != nil {
		return fmt.Errorf("label snapshot %s: %w", vid, err)
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return router.NewNotFoundError("Version not found", nil)
	}
	return respondVersion(e, vid, f.ID)
}

func deleteVersion(e *core.RequestEvent) error {
	f, err := itemOfRequest(e)
	if err != nil {
		return err
	}
	if !isVersioned(f) {
		return router.NewNotFoundError("Version not found", nil)
	}
	vid := e.Request.PathValue("vid")
	var newest string
	err = e.App.DB().NewQuery(`SELECT id FROM doc_versions WHERE item = {:i} ORDER BY created DESC, rowid DESC LIMIT 1`).Bind(dbx.Params{"i": f.ID}).Row(&newest)
	if errors.Is(err, sql.ErrNoRows) {
		return router.NewNotFoundError("Version not found", nil)
	}
	if err != nil {
		return err
	}
	var exists int
	if err := e.App.DB().NewQuery(`SELECT COUNT(*) FROM doc_versions WHERE id = {:v} AND item = {:i}`).Bind(dbx.Params{"v": vid, "i": f.ID}).Row(&exists); err != nil {
		return err
	}
	if exists == 0 {
		return router.NewNotFoundError("Version not found", nil)
	}
	if vid == newest {
		return router.NewBadRequestError("The latest version cannot be deleted", nil)
	}
	if err := e.App.RunInTransaction(func(tx core.App) error { return doclog.Delete(tx, []string{vid}, time.Now()) }); err != nil {
		return err
	}
	return e.NoContent(http.StatusNoContent)
}

// checkpointLimit bounds the leave trigger per person: switching pages quickly is normal, a script is not.
var checkpoints = newLimiter(30, time.Minute)

type limiter struct {
	mu     sync.Mutex
	max    int
	window time.Duration
	hits   map[string][]time.Time
}

func newLimiter(max int, window time.Duration) *limiter {
	return &limiter{max: max, window: window, hits: map[string][]time.Time{}}
}

func (l *limiter) allow(key string) bool {
	now := time.Now()
	l.mu.Lock()
	defer l.mu.Unlock()
	recent := l.hits[key][:0]
	for _, t := range l.hits[key] {
		if now.Sub(t) < l.window {
			recent = append(recent, t)
		}
	}
	if len(recent) >= l.max {
		l.hits[key] = recent
		return false
	}
	l.hits[key] = append(recent, now)
	return true
}

func checkpoint(e *core.RequestEvent) error {
	f, err := itemOfRequest(e)
	if err != nil {
		return err
	}
	if !isVersioned(f) {
		return router.NewNotFoundError("Item not found", nil)
	}
	if !checkpoints.allow(e.Auth.Id) {
		return router.NewApiError(http.StatusTooManyRequests, "Too many checkpoints", nil)
	}
	if t := doclog.Get(e.App); t != nil {
		t.Checkpoint(f.Workspace, f.ID)
	}
	return e.NoContent(http.StatusNoContent)
}

func restorePage(e *core.RequestEvent, f *fileRow) error {
	t, err := tracker(e)
	if err != nil {
		return err
	}
	vid := e.Request.PathValue("vid")
	snapshot, ok, err := t.OpenDoc(vid, f.ID)
	if err != nil {
		return err
	}
	if !ok {
		return router.NewNotFoundError("Version not found", nil)
	}
	it, ok, err := doclog.LoadItem(e.App.DB(), f.ID)
	if err != nil {
		return err
	}
	if !ok {
		return router.NewNotFoundError("Item not found", nil)
	}
	current, err := doclog.Canonical(it.Doc)
	if err != nil {
		return err
	}
	if doclog.Hash(current) == doclog.Hash(snapshot) {
		return router.NewBadRequestError("This is already the current version", nil)
	}
	if err := pkg.ValidateDoc(f.Type, snapshot); err != nil {
		return router.NewBadRequestError("The version cannot be restored: "+err.Error(), nil)
	}

	// A board merges by element version: the restored elements must outrank the live ones on every device.
	if f.Type == types.TypeWhiteboard {
		if snapshot, err = RestoreBoardDoc(current, snapshot, time.Now()); err != nil {
			return router.NewBadRequestError("The version cannot be restored: "+err.Error(), nil)
		}
	}

	// The restore point is what Undo goes back to; when the page equals its latest snapshot, that snapshot is it.
	ctx := e.Request.Context()
	point, err := t.RestorePoint(ctx, f.ID, e.Auth.Id)
	if err != nil {
		return err
	}
	restorePoint := ""
	if point != nil {
		restorePoint = point.ID
	} else if err := e.App.DB().NewQuery(`SELECT id FROM doc_versions WHERE item = {:i} ORDER BY created DESC, rowid DESC LIMIT 1`).
		Bind(dbx.Params{"i": f.ID}).Row(&restorePoint); err != nil && !errors.Is(err, sql.ErrNoRows) {
		return err
	}

	described, err := describeVersion(e.App.DB(), vid, f.ID)
	if err != nil {
		return err
	}
	var saved *core.Record
	err = t.Quiet(f.ID, func() error {
		return e.App.RunInTransaction(func(tx core.App) error {
			rec, err := tx.FindRecordById("items", f.ID)
			if err != nil {
				return router.NewNotFoundError("Item not found", nil)
			}
			rec.Set("doc", string(snapshot))
			rec.Set("updatedBy", e.Auth.Id)
			// Other open editors learn that the content was replaced (not edited) from this field, which travels with the
			// item record: they show "Restored to the version from ... by ..." and replace their editor content.
			rec.Set("meta", map[string]any{"restored": map[string]any{
				"at": time.Now().UTC().Format("2006-01-02 15:04:05.000Z"), "by": e.Auth.Id, "byName": e.Auth.GetString("name"), "version": described,
			}})
			if err := tx.Save(rec); err != nil {
				return err
			}
			saved = rec
			return activity.Record(tx.DB(), activity.Event{
				Workspace: f.Workspace, Item: f.ID, Actor: e.Auth.Id, Action: activity.Restored,
				Name: rec.GetString("name"), Type: f.Type, Parent: f.Parent, Version: described,
			})
		})
	})
	if err != nil {
		return err
	}
	t.AfterRestore(f.ID)
	if _, err := t.Take(ctx, f.ID, doclog.TakeOpts{Kind: doclog.KindAuto, CreatedBy: e.Auth.Id, Editors: []string{e.Auth.Id}}); err != nil {
		return err
	}

	out := saved.PublicExport()
	delete(out, "doc")
	delete(out, "docText")
	delete(out, "previewStructured")
	out["restorePoint"] = restorePoint
	return e.JSON(http.StatusOK, out)
}

// describeVersion is the label of a snapshot, or its time, for the activity row.
func describeVersion(db dbx.Builder, vid, item string) (string, error) {
	var row struct {
		Label   string `db:"label"`
		Created string `db:"created"`
	}
	if err := db.NewQuery(`SELECT COALESCE(label, '') AS label, created FROM doc_versions WHERE id = {:v} AND item = {:i}`).
		Bind(dbx.Params{"v": vid, "i": item}).One(&row); err != nil {
		return "", err
	}
	if row.Label != "" {
		return row.Label, nil
	}
	return row.Created, nil
}
