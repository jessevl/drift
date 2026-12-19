// @file imports.go
// @description The record of each import of a base (`base_imports`, migration 044c): who ran it, when, from which file, what it added, updated and left unchanged, and the fields and options it added to the schema; the "Recent imports" listing; and the undo that takes an import back whole (its rows to the trash, the values it replaced restored, and what it added to the schema handed back to the client to remove).
// Used by: the import endpoints (transfer.go), the About this base panel (through the API).
//
// Imports made before the record existed still list: their rows carry the batch id (`base_rows.batch`, 028a), so the
// listing adds the batches it finds there.
package bases

import (
	"encoding/json"
	"fmt"
	"net/http"
	"sort"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"
)

// ImportsListed is how many recent imports the listing returns.
const ImportsListed = 20

// MaxImportAdded bounds the description of what an import added to the schema.
const MaxImportAdded = 256 << 10

// ImportRecord is one import of a base as "Recent imports" shows it.
type ImportRecord struct {
	Batch       string          `json:"batch"`
	Actor       string          `json:"actor"`
	Created     string          `json:"created"`
	Name        string          `json:"name"`
	Mode        string          `json:"mode"`
	Key         string          `json:"key"`
	Rows        int64           `json:"rows"` // rows it added that are still live
	Updated     int64           `json:"updated"`
	Unchanged   int64           `json:"unchanged"`
	Added       json.RawMessage `json:"added"`
	CreatedBase bool            `json:"createdBase"`
	Undone      string          `json:"undone"`
}

// noteImport adds the counts of one request to the import's record, making the record on the first request.
func noteImport(app core.App, b *Base, actor, batch, mode, key string, rep *ImportReport) error {
	if mode == "" {
		mode = "add"
	}
	_, err := app.DB().NewQuery(`INSERT INTO base_imports (base, batch, actor, created, mode, keyField, createdRows, updatedRows, unchangedRows)
		VALUES ({:b}, {:batch}, {:actor}, {:now}, {:mode}, {:key}, {:c}, {:u}, {:n})
		ON CONFLICT(base, batch) DO UPDATE SET createdRows = createdRows + excluded.createdRows, updatedRows = updatedRows + excluded.updatedRows, unchangedRows = unchangedRows + excluded.unchangedRows`).
		Bind(dbx.Params{"b": b.ID, "batch": batch, "actor": actor, "now": dbTime(clock()), "mode": mode, "key": key, "c": rep.Rows, "u": rep.Updated, "n": rep.Unchanged}).Execute()
	if err != nil {
		return fmt.Errorf("record import %s: %w", batch, err)
	}
	return nil
}

// ImportInfo is what the client tells about an import: the file's name, the fields and options it added to the schema
// (opaque JSON the undo hands back), and whether the import made the base.
type ImportInfo struct {
	Name        string          `json:"name"`
	Added       json.RawMessage `json:"added"`
	CreatedBase bool            `json:"createdBase"`
}

// DescribeImport saves what the client tells about an import, making its record when no row was sent yet.
func DescribeImport(app core.App, b *Base, actor, batch string, info ImportInfo) error {
	added := ""
	if len(info.Added) > 0 && !isNull(info.Added) {
		if len(info.Added) > MaxImportAdded || !json.Valid(info.Added) {
			return opError("added must be JSON of at most 256 KB")
		}
		added = string(info.Added)
	}
	name := info.Name
	if len(name) > 255 {
		name = name[:255]
	}
	created := 0
	if info.CreatedBase {
		created = 1
	}
	_, err := app.DB().NewQuery(`INSERT INTO base_imports (base, batch, actor, created, name, added, createdBase) VALUES ({:b}, {:batch}, {:actor}, {:now}, {:name}, {:added}, {:cb})
		ON CONFLICT(base, batch) DO UPDATE SET name = excluded.name, added = excluded.added, createdBase = excluded.createdBase`).
		Bind(dbx.Params{"b": b.ID, "batch": batch, "actor": actor, "now": dbTime(clock()), "name": name, "added": added, "cb": created}).Execute()
	if err != nil {
		return fmt.Errorf("describe import %s: %w", batch, err)
	}
	return nil
}

// RecentImports lists the last imports of a base, newest first, with the rows each added that are still live.
func RecentImports(app core.App, baseID string) ([]ImportRecord, error) {
	var recs []struct {
		Batch       string `db:"batch"`
		Actor       string `db:"actor"`
		Created     string `db:"created"`
		Name        string `db:"name"`
		Mode        string `db:"mode"`
		Key         string `db:"keyField"`
		Updated     int64  `db:"updatedRows"`
		Unchanged   int64  `db:"unchangedRows"`
		Added       string `db:"added"`
		CreatedBase int64  `db:"createdBase"`
		Undone      string `db:"undone"`
	}
	if err := app.DB().NewQuery("SELECT batch, actor, created, name, mode, keyField, updatedRows, unchangedRows, added, createdBase, undone FROM base_imports WHERE base = {:b} ORDER BY created DESC LIMIT {:n}").
		Bind(dbx.Params{"b": baseID, "n": ImportsListed}).All(&recs); err != nil {
		return nil, fmt.Errorf("list the imports of %s: %w", baseID, err)
	}
	var batches []struct {
		Batch   string `db:"batch"`
		Live    int64  `db:"live"`
		Created string `db:"created"`
		Actor   string `db:"actor"`
	}
	if err := app.DB().NewQuery("SELECT batch, SUM(deleted = '') AS live, MIN(created) AS created, MIN(createdBy) AS actor FROM base_rows WHERE base = {:b} AND batch != '' GROUP BY batch").
		Bind(dbx.Params{"b": baseID}).All(&batches); err != nil {
		return nil, fmt.Errorf("count the imported rows of %s: %w", baseID, err)
	}
	live := map[string]int64{}
	out := make([]ImportRecord, 0, len(recs))
	known := map[string]bool{}
	for _, b := range batches {
		live[b.Batch] = b.Live
	}
	for _, r := range recs {
		known[r.Batch] = true
		added := json.RawMessage("null")
		if r.Added != "" {
			added = json.RawMessage(r.Added)
		}
		out = append(out, ImportRecord{Batch: r.Batch, Actor: r.Actor, Created: r.Created, Name: r.Name, Mode: r.Mode, Key: r.Key, Rows: live[r.Batch], Updated: r.Updated, Unchanged: r.Unchanged, Added: added, CreatedBase: r.CreatedBase == 1, Undone: r.Undone})
	}
	// Imports from before the record: what their rows say.
	for _, b := range batches {
		if known[b.Batch] || b.Live == 0 {
			continue
		}
		out = append(out, ImportRecord{Batch: b.Batch, Actor: b.Actor, Created: b.Created, Mode: "add", Rows: b.Live, Added: json.RawMessage("null")})
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].Created > out[j].Created })
	if len(out) > ImportsListed {
		out = out[:ImportsListed]
	}
	return out, nil
}

// UndoResult is what an undo did, and what the client still removes from the schema.
type UndoResult struct {
	Undone      int             `json:"undone"`
	Restored    int             `json:"restored"`
	Added       json.RawMessage `json:"added"`
	CreatedBase bool            `json:"createdBase"`
}

// restorePrevious puts back the values an upsert replaced, in cells nobody has changed since (a later edit wins).
func restorePrevious(app core.App, b *Base, actor, batch string) (int, error) {
	var prev []struct {
		Row    string `db:"row"`
		Before string `db:"before"`
		After  string `db:"after"`
	}
	if err := app.DB().NewQuery("SELECT row, before, after FROM base_import_prev WHERE base = {:b} AND batch = {:batch}").
		Bind(dbx.Params{"b": b.ID, "batch": batch}).All(&prev); err != nil {
		return 0, fmt.Errorf("read what import %s replaced: %w", batch, err)
	}
	restored := 0
	for start := 0; start < len(prev); start += MaxBatchOps {
		part := prev[start:min(start+MaxBatchOps, len(prev))]
		ids := make([]string, len(part))
		for i, p := range part {
			ids[i] = p.Row
		}
		rows, err := loadRows(app.DB(), b.Workspace, b.ID, ids)
		if err != nil {
			return restored, err
		}
		clock := serverHLC()
		ops := []Op{}
		for _, p := range part {
			row := rows[p.Row]
			if row == nil || !row.live() {
				continue
			}
			var before, after map[string]json.RawMessage
			_ = json.Unmarshal([]byte(p.Before), &before)
			_ = json.Unmarshal([]byte(p.After), &after)
			cells := map[string]CellIn{}
			for fid, v := range after {
				if sameCell(row.Data[fid], v) {
					cells[fid] = CellIn{V: before[fid], HLC: clock}
				}
			}
			if len(cells) > 0 {
				ops = append(ops, Op{Op: "set", ID: p.Row, Cells: cells})
			}
		}
		if len(ops) == 0 {
			continue
		}
		res, err := applyBatch(app, b, actor, ops, true)
		if err != nil {
			return restored, err
		}
		restored += len(ops) - len(res.Rejected)
	}
	return restored, nil
}

// UndoImportAll takes an import back: its rows go to the trash, the values it replaced come back, and the record is
// marked undone. The result carries what the import added to the schema, for the client to remove.
func UndoImportAll(app core.App, b *Base, actor, batch string) (*UndoResult, error) {
	n, err := UndoImport(app, b, actor, batch)
	if err != nil {
		return nil, err
	}
	b, err = LoadBase(app.DB(), b.ID)
	if err != nil {
		return nil, err
	}
	restored, err := restorePrevious(app, b, actor, batch)
	if err != nil {
		return nil, err
	}
	res := &UndoResult{Undone: n, Restored: restored, Added: json.RawMessage("null")}
	var rec struct {
		Added       string `db:"added"`
		CreatedBase int64  `db:"createdBase"`
	}
	if err := app.DB().NewQuery("SELECT added, createdBase FROM base_imports WHERE base = {:b} AND batch = {:batch}").Bind(dbx.Params{"b": b.ID, "batch": batch}).One(&rec); err == nil {
		if rec.Added != "" {
			res.Added = json.RawMessage(rec.Added)
		}
		res.CreatedBase = rec.CreatedBase == 1
	}
	if _, err := app.DB().NewQuery("UPDATE base_imports SET undone = {:now} WHERE base = {:b} AND batch = {:batch}").
		Bind(dbx.Params{"now": dbTime(clock()), "b": b.ID, "batch": batch}).Execute(); err != nil {
		return nil, fmt.Errorf("mark import %s undone: %w", batch, err)
	}
	return res, nil
}

func handleImports(e *core.RequestEvent) error {
	b, err := loadFor(e)
	if err != nil {
		return err
	}
	list, err := RecentImports(e.App, b.ID)
	if err != nil {
		return err
	}
	return e.JSON(http.StatusOK, map[string]any{"imports": list})
}

func handleDescribeImport(e *core.RequestEvent) error {
	b, err := loadFor(e)
	if err != nil {
		return err
	}
	batch := e.Request.PathValue("batch")
	if !batchPattern.MatchString(batch) {
		return router.NewBadRequestError("batch must be 8 to 15 lowercase letters or digits", nil)
	}
	var info ImportInfo
	if err := e.BindBody(&info); err != nil {
		return router.NewBadRequestError("Invalid request body", nil)
	}
	if err := DescribeImport(e.App, b, userID(e), batch, info); err != nil {
		return asHTTP(err)
	}
	return e.NoContent(http.StatusNoContent)
}
