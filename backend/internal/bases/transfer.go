// @file transfer.go
// @description Import, undo import, export, row history and "Create page" endpoints of a base (steps 31f and 31g).
// Used by: routes (RegisterRoutes).
//
// Import: the browser parses the file (CSV, TSV, JSON or XLSX), maps columns to fields and sends the rows as NDJSON,
// at most a few thousand per request, all tagged with one batch id; the last request says `final=1` and rebuilds the
// links once. `mode=upsert&key=<field>` updates the rows whose key matches instead (importupsert.go), and `dryRun=1`
// only counts. "Undo import" trashes the rows of a batch (they stay restorable for 30 days like any trashed row) and
// restores the values an update replaced (imports.go).
package bases

import (
	"bufio"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime"
	"net/http"
	"regexp"
	"strings"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/hook"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"
)

// Limits of the transfer endpoints.
const (
	MaxImportBytes   = 64 << 20
	MaxImportRows    = 5000
	HistoryLimit     = 50
	HistoryRetention = 90 // days
)

var batchPattern = regexp.MustCompile(`^[a-z0-9]{8,15}$`)

func registerTransferRoutes(r *router.Router[*core.RequestEvent], auth *hook.Handler[*core.RequestEvent]) {
	r.POST("/api/bases/{id}/import", handleImport).Bind(auth)
	r.POST("/api/bases/{id}/import/undo", handleUndoImport).Bind(auth)
	r.GET("/api/bases/{id}/imports", handleImports).Bind(auth)
	r.PUT("/api/bases/{id}/imports/{batch}", handleDescribeImport).Bind(auth)
	r.GET("/api/bases/{id}/export", handleExport).Bind(auth)
	// The browser's own download UI needs a form post, which cannot carry the Authorization header: the token goes in the body.
	r.POST("/api/bases/{id}/export", handleExport).BindFunc(formAuth).Bind(auth)
	r.GET("/api/bases/{id}/rows/{rid}/history", handleHistory).Bind(auth)
	r.POST("/api/bases/{id}/rows/{rid}/page", handleRowPage).Bind(auth)
}

func handleImport(e *core.RequestEvent) error {
	b, err := loadFor(e)
	if err != nil {
		return err
	}
	batch := e.Request.URL.Query().Get("batch")
	if !batchPattern.MatchString(batch) {
		return router.NewBadRequestError("batch must be 8 to 15 lowercase letters or digits", nil)
	}
	q := e.Request.URL.Query()
	final := q.Get("final") == "1"
	opts := ImportOptions{Batch: batch, KeepDerived: !final, ReadOnly: true, Strict: true, DryRun: q.Get("dryRun") == "1", WantIDs: q.Get("ids") == "1"}
	switch q.Get("mode") {
	case "", "add":
	case ModeUpsert:
		opts.Mode, opts.Key = ModeUpsert, q.Get("key")
		if err := CheckImportKey(b, opts.Key); err != nil {
			return asHTTP(err)
		}
	default:
		return router.NewBadRequestError("mode must be add or upsert", nil)
	}
	body := http.MaxBytesReader(e.Response, e.Request.Body, MaxImportBytes)
	dec := json.NewDecoder(bufio.NewReaderSize(body, 256<<10))
	count := 0
	next := func() (*ImportRow, error) {
		var row ImportRow
		if err := dec.Decode(&row); err != nil {
			if errors.Is(err, io.EOF) {
				return nil, io.EOF
			}
			return nil, fmt.Errorf("read import rows: %w", err)
		}
		count++
		if count > MaxImportRows {
			return nil, opError(fmt.Sprintf("send at most %d rows per request", MaxImportRows))
		}
		// An import never sets ids, orders or times: rows are appended in the order they arrive.
		row.ID, row.Order, row.ParentRow, row.Created, row.Updated = "", "", "", "", ""
		return &row, nil
	}
	rep, err := ImportRowsWith(e.App, b, userID(e), opts, next, nil)
	if err != nil {
		var oe opError
		if errors.As(err, &oe) {
			return router.NewBadRequestError(string(oe), nil)
		}
		if strings.HasPrefix(err.Error(), "read import rows") {
			return router.NewBadRequestError("The rows could not be read: send one JSON object per line", nil)
		}
		return err
	}
	if rep.Errors == nil {
		rep.Errors = []string{}
	}
	if !opts.DryRun {
		if err := noteImport(e.App, b, userID(e), batch, opts.Mode, opts.Key, rep); err != nil {
			return err
		}
	}
	out := map[string]any{"rows": rep.Rows, "updated": rep.Updated, "unchanged": rep.Unchanged, "duplicates": rep.Duplicates, "dropped": rep.Dropped, "errors": rep.Errors, "batch": batch}
	if opts.WantIDs {
		out["ids"] = rep.IDs
	}
	return e.JSON(http.StatusOK, out)
}

// UndoImport trashes the live rows of an import batch and returns how many.
func UndoImport(app core.App, b *Base, actor, batch string) (int, error) {
	total := 0
	for {
		var ids []string
		if err := app.DB().NewQuery("SELECT id FROM base_rows WHERE base = {:b} AND batch = {:batch} AND deleted = '' LIMIT {:n}").
			Bind(dbx.Params{"b": b.ID, "batch": batch, "n": MaxBatchOps}).Column(&ids); err != nil {
			return total, fmt.Errorf("find the rows of import %s: %w", batch, err)
		}
		if len(ids) == 0 {
			return total, nil
		}
		stamp := fmt.Sprintf("%015d:%06d:srv", clock().UnixMilli(), 1)
		ops := make([]Op, len(ids))
		for i, id := range ids {
			ops[i] = Op{Op: "delete", ID: id, HLC: stamp}
		}
		res, err := ApplyBatch(app, b, actor, ops)
		if err != nil {
			return total, err
		}
		if len(res.Rejected) > 0 {
			return total, fmt.Errorf("undo import %s: %s", batch, res.Rejected[0].Error)
		}
		total += len(ids)
		// Reload the base: the counters moved.
		b, err = LoadBase(app.DB(), b.ID)
		if err != nil {
			return total, err
		}
	}
}

func handleUndoImport(e *core.RequestEvent) error {
	b, err := loadFor(e)
	if err != nil {
		return err
	}
	batch := e.Request.URL.Query().Get("batch")
	if !batchPattern.MatchString(batch) {
		return router.NewBadRequestError("batch must be 8 to 15 lowercase letters or digits", nil)
	}
	res, err := UndoImportAll(e.App, b, userID(e), batch)
	if err != nil {
		return err
	}
	return e.JSON(http.StatusOK, res)
}

func handleExport(e *core.RequestEvent) error {
	b, err := loadFor(e)
	if err != nil {
		return err
	}
	param := func(key string) string {
		if v := e.Request.URL.Query().Get(key); v != "" {
			return v
		}
		return e.Request.PostForm.Get(key)
	}
	opts := ExportOptions{Format: param("format"), ViewID: param("view"), Raw: param("values") == "raw", Today: param("today")}
	var contentType, ext string
	switch opts.Format {
	case FormatCSV:
		contentType, ext = "text/csv; charset=utf-8", "csv"
	case FormatTSV:
		contentType, ext = "text/tab-separated-values; charset=utf-8", "tsv"
	case FormatJSON:
		contentType, ext = "application/json; charset=utf-8", "json"
	default:
		return router.NewBadRequestError("format must be csv, tsv or json (xlsx is built in the browser)", nil)
	}
	// Validate the view and the fields before the first byte, so a bad request is a 400 and not a cut-off file.
	if _, err := exportFields(b, opts.ViewID); err != nil {
		return asHTTP(err)
	}
	if _, _, _, _, err := pageSQL(e.App, b, userID(e), QueryRequest{ViewID: opts.ViewID, Limit: 1, Today: opts.Today}); err != nil {
		return asHTTP(err)
	}
	name := strings.TrimSuffix(b.Name, ".dbase")
	e.Response.Header().Set("Content-Type", contentType)
	e.Response.Header().Set("Content-Disposition", mime.FormatMediaType("attachment", map[string]string{"filename": name + "." + ext}))
	e.Response.Header().Set("Cache-Control", "no-store")
	e.Response.WriteHeader(http.StatusOK)
	if err := ExportRows(e.App, b, userID(e), opts, e.Response); err != nil {
		// The status is sent; all that is left is to cut the stream so the client sees an incomplete file.
		e.App.Logger().Error("export base", "base", b.ID, "error", err)
	}
	return nil
}

// HistoryEvent is one change of one cell.
type HistoryEvent struct {
	ID      string          `json:"id"`
	Created string          `json:"created"`
	Actor   string          `json:"actor"`
	Field   string          `json:"field"`
	Before  json.RawMessage `json:"before"`
	After   json.RawMessage `json:"after"`
}

// History returns the last changes of a row, newest first.
func History(app core.App, baseID, rowID string, limit int) ([]HistoryEvent, error) {
	if limit <= 0 || limit > HistoryLimit {
		limit = HistoryLimit
	}
	var rows []struct {
		ID      string `db:"id"`
		Created string `db:"created"`
		Actor   string `db:"actor"`
		Field   string `db:"field"`
		Before  string `db:"before"`
		After   string `db:"after"`
	}
	err := app.DB().NewQuery("SELECT id, created, COALESCE(actor, '') AS actor, COALESCE(field, '') AS field, COALESCE(before, '') AS before, COALESCE(after, '') AS after FROM base_row_events WHERE base = {:b} AND row = {:r} ORDER BY created DESC, id DESC LIMIT {:n}").
		Bind(dbx.Params{"b": baseID, "r": rowID, "n": limit}).All(&rows)
	if err != nil {
		return nil, fmt.Errorf("read the history of row %s: %w", rowID, err)
	}
	out := make([]HistoryEvent, len(rows))
	for i, r := range rows {
		out[i] = HistoryEvent{ID: r.ID, Created: r.Created, Actor: r.Actor, Field: r.Field, Before: rawOrNull(r.Before), After: rawOrNull(r.After)}
	}
	return out, nil
}

func rawOrNull(s string) json.RawMessage {
	if s == "" {
		return json.RawMessage("null")
	}
	return json.RawMessage(s)
}

func handleHistory(e *core.RequestEvent) error {
	b, err := loadFor(e)
	if err != nil {
		return err
	}
	rid := e.Request.PathValue("rid")
	if !itemIDPattern.MatchString(rid) {
		return router.NewNotFoundError("Row not found", nil)
	}
	events, err := History(e.App, b.ID, rid, HistoryLimit)
	if err != nil {
		return err
	}
	return e.JSON(http.StatusOK, map[string]any{"events": events})
}

// formAuth signs in a form post by the token in its body, like the item downloads do.
func formAuth(e *core.RequestEvent) error {
	if e.Auth == nil && e.Request.Method == http.MethodPost && strings.HasPrefix(e.Request.Header.Get("Content-Type"), "application/x-www-form-urlencoded") {
		if err := e.Request.ParseForm(); err == nil {
			if token := e.Request.PostForm.Get("token"); token != "" {
				if rec, err := e.App.FindAuthRecordByToken(token, core.TokenTypeAuth); err == nil && rec.Collection().Name == "users" {
					e.Auth = rec
				}
			}
		}
	}
	return e.Next()
}

// PurgeOldEvents deletes row history older than the retention (90 days), in chunks.
func PurgeOldEvents(app core.App, cutoff string) (int64, error) {
	var total int64
	for {
		res, err := app.DB().NewQuery("DELETE FROM base_row_events WHERE id IN (SELECT id FROM base_row_events WHERE created < {:cutoff} LIMIT 1000)").Bind(dbx.Params{"cutoff": cutoff}).Execute()
		if err != nil {
			return total, fmt.Errorf("trim row history: %w", err)
		}
		n, _ := res.RowsAffected()
		total += n
		if n < 1000 {
			return total, nil
		}
	}
}
