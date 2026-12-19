// @file rows.go
// @description The stored row of a base: loading it by id, the JSON shape clients receive, and writing one row with its derived columns (bytes, search text) and its links.
// Used by: batch, query, package, copy.
//
// Rows are read and written with SQL (`app.DB()` with bound parameters), not as PocketBase records: an import writes
// 100,000 of them and the hooks of a generic record save would cost more than the write itself. Everything a record
// hook would derive is derived in `flush` below, in the transaction of the write.
package bases

import (
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

// Limits.
const (
	MaxRowBytes     = 200_000 // data of one row
	MaxBatchOps     = 1000
	MaxPageRows     = 500
	SoftRowCap      = 100_000
	maxSearchBytes  = 20_000
	maxLoadIDsChunk = 500
)

// Row is a row as the endpoints return it. `hlc` is sent only when the client asks (sync) and `calc` only carries
// computed cells.
type Row struct {
	ID        string                     `json:"id"`
	Order     string                     `json:"order"`
	ParentRow string                     `json:"parentRow"`
	Data      map[string]json.RawMessage `json:"data"`
	Calc      map[string]json.RawMessage `json:"calc"`
	HLC       map[string]string          `json:"hlc,omitempty"`
	Seq       int64                      `json:"seq"`
	Created   string                     `json:"created"`
	Updated   string                     `json:"updated"`
	CreatedBy string                     `json:"createdBy"`
	UpdatedBy string                     `json:"updatedBy"`
	Deleted   string                     `json:"deleted"`
}

// rowRec is a row in memory during a batch, with the columns that never leave the server.
type rowRec struct {
	Row
	Workspace string
	Base      string
	Bytes     int64
	Search    string

	isNew      bool
	wasLive    bool   // state when loaded, for the counters
	wasBytes   int64  // bytes when loaded
	linksDirty bool   // a relation, page, item or attachment cell changed
	relLinks   []link // relation links before and after the last write: their targets' computed cells may change
	// refsGone and refsNew are the page, item and attachment links the last write removed and wrote, for item_links and
	// item_assets (items.ApplyBaseRefs).
	refsGone, refsNew []link
}

func (r *rowRec) live() bool { return r.Deleted == "" }

// dbRow is the scan target of a row SELECT.
type dbRow struct {
	ID        string `db:"id"`
	Order     string `db:"order"`
	ParentRow string `db:"parentRow"`
	Data      string `db:"data"`
	Calc      string `db:"calc"`
	HLC       string `db:"hlc"`
	Seq       int64  `db:"seq"`
	Bytes     int64  `db:"bytes"`
	Search    string `db:"search"`
	Created   string `db:"created"`
	Updated   string `db:"updated"`
	CreatedBy string `db:"createdBy"`
	UpdatedBy string `db:"updatedBy"`
	Deleted   string `db:"deleted"`
}

// rowColumns are the columns of dbRow. `order` is a keyword, so it is quoted.
const rowColumns = "id, `order`, parentRow, COALESCE(data, '') AS data, COALESCE(calc, '') AS calc, COALESCE(hlc, '') AS hlc, COALESCE(seq, 0) AS seq, COALESCE(bytes, 0) AS bytes, COALESCE(search, '') AS search, created, updated, COALESCE(createdBy, '') AS createdBy, COALESCE(updatedBy, '') AS updatedBy, COALESCE(deleted, '') AS deleted"

func decodeMap[T any](s string) map[string]T {
	m := map[string]T{}
	if s != "" && s != "null" {
		_ = json.Unmarshal([]byte(s), &m)
		if m == nil {
			m = map[string]T{}
		}
	}
	return m
}

func (d dbRow) rec(workspace, base string) *rowRec {
	r := &rowRec{
		Row: Row{
			ID: d.ID, Order: d.Order, ParentRow: d.ParentRow, Seq: d.Seq, Created: d.Created, Updated: d.Updated,
			CreatedBy: d.CreatedBy, UpdatedBy: d.UpdatedBy, Deleted: d.Deleted,
			Data: decodeMap[json.RawMessage](d.Data), Calc: decodeMap[json.RawMessage](d.Calc), HLC: decodeMap[string](d.HLC),
		},
		Workspace: workspace, Base: base, Bytes: d.Bytes, Search: d.Search,
	}
	r.wasLive, r.wasBytes = r.live(), r.Bytes
	return r
}

// loadRows reads rows of one base by id, in chunks that stay under SQLite's variable limit.
func loadRows(db dbx.Builder, workspace, base string, ids []string) (map[string]*rowRec, error) {
	out := make(map[string]*rowRec, len(ids))
	for start := 0; start < len(ids); start += maxLoadIDsChunk {
		end := min(start+maxLoadIDsChunk, len(ids))
		params := dbx.Params{"base": base}
		marks := make([]string, 0, end-start)
		for i, id := range ids[start:end] {
			key := fmt.Sprintf("id%d", i)
			params[key] = id
			marks = append(marks, "{:"+key+"}")
		}
		var rows []dbRow
		if err := db.NewQuery("SELECT " + rowColumns + " FROM base_rows WHERE base = {:base} AND id IN (" + strings.Join(marks, ",") + ")").Bind(params).All(&rows); err != nil {
			return nil, fmt.Errorf("load rows of %s: %w", base, err)
		}
		for _, d := range rows {
			out[d.ID] = d.rec(workspace, base)
		}
	}
	return out, nil
}

// export is the row without its server-only columns; withHLC adds the cell clocks.
func (r *rowRec) export(withHLC bool) Row {
	out := r.Row
	if !withHLC {
		out.HLC = nil
	}
	return out
}

func dbTime(t time.Time) string { return t.UTC().Format("2006-01-02 15:04:05.000Z") }

var clock = time.Now

// flush writes the row (insert or update) and its derived links. It returns the byte and row deltas it caused for
// the base's counters.
func (r *rowRec) flush(tx core.App, doc *Doc, actor, stamp string) (dCount, dBytes int64, err error) {
	data, err := json.Marshal(r.Data)
	if err != nil {
		return 0, 0, err
	}
	calc, err := json.Marshal(r.Calc)
	if err != nil {
		return 0, 0, err
	}
	hlc, err := json.Marshal(r.HLC)
	if err != nil {
		return 0, 0, err
	}
	r.Bytes = int64(len(data))
	r.Search = searchText(doc, r.Data)
	r.Updated = stamp
	if actor != "" {
		r.UpdatedBy = actor
	}

	params := dbx.Params{
		"id": r.ID, "ws": r.Workspace, "base": r.Base, "order": r.Order, "data": string(data), "calc": string(calc), "hlc": string(hlc),
		"parent": r.ParentRow, "seq": r.Seq, "bytes": r.Bytes, "search": r.Search, "deleted": r.Deleted,
		"stamp": stamp, "createdBy": r.CreatedBy, "updatedBy": r.UpdatedBy,
	}
	if r.isNew {
		if r.Created == "" {
			r.Created = stamp
		}
		params["created"] = r.Created
		// A top-level row's tree key is its own segment; a row under a parent gets its full key from the batch (tree.go).
		params["treeKey"] = treeSeg(r.Order, r.ID)
		_, err = tx.DB().NewQuery("INSERT INTO base_rows (id, created, updated, workspace, base, `order`, data, calc, hlc, parentRow, seq, bytes, search, deleted, createdBy, updatedBy, treeKey) " +
			"VALUES ({:id}, {:created}, {:stamp}, {:ws}, {:base}, {:order}, {:data}, {:calc}, {:hlc}, {:parent}, {:seq}, {:bytes}, {:search}, {:deleted}, {:createdBy}, {:updatedBy}, {:treeKey})").Bind(params).Execute()
	} else {
		_, err = tx.DB().NewQuery("UPDATE base_rows SET updated = {:stamp}, `order` = {:order}, data = {:data}, calc = {:calc}, hlc = {:hlc}, parentRow = {:parent}, bytes = {:bytes}, search = {:search}, deleted = {:deleted}, updatedBy = {:updatedBy} " +
			"WHERE id = {:id} AND base = {:base}").Bind(params).Execute()
	}
	if err != nil {
		return 0, 0, fmt.Errorf("write row %s: %w", r.ID, err)
	}
	if r.linksDirty {
		if err := r.writeLinks(tx, doc); err != nil {
			return 0, 0, err
		}
	}

	var before, after int64
	if r.wasLive {
		dCount--
		before = r.wasBytes
	}
	if r.live() {
		dCount++
		after = r.Bytes
	}
	return dCount, after - before, nil
}

// writeLinks replaces the row's base_links with the ones its cells imply.
func (r *rowRec) writeLinks(tx core.App, doc *Doc) error {
	r.relLinks, r.refsGone, r.refsNew = r.relLinks[:0], r.refsGone[:0], r.refsNew[:0]
	var old []struct {
		Field  string `db:"field"`
		Target string `db:"target"`
		Kind   string `db:"kind"`
	}
	if err := tx.DB().NewQuery("SELECT field, target, kind FROM base_links WHERE base = {:base} AND source = {:id} AND kind != '" + tombKind + "'").Bind(dbx.Params{"base": r.Base, "id": r.ID}).All(&old); err != nil {
		return fmt.Errorf("read links of row %s: %w", r.ID, err)
	}
	for _, o := range old {
		l := link{field: o.Field, target: o.Target, kind: o.Kind}
		if o.Kind == "r" {
			r.relLinks = append(r.relLinks, l)
		} else {
			r.refsGone = append(r.refsGone, l)
		}
	}
	if _, err := tx.DB().NewQuery("DELETE FROM base_links WHERE base = {:base} AND source = {:id} AND kind != '" + tombKind + "'").Bind(dbx.Params{"base": r.Base, "id": r.ID}).Execute(); err != nil {
		return fmt.Errorf("clear links of row %s: %w", r.ID, err)
	}
	if !r.live() {
		return nil // a trashed row links to nothing; restoring it rewrites them
	}
	for _, l := range rowLinks(doc, r.Data) {
		if l.kind == "r" {
			r.relLinks = append(r.relLinks, l)
		} else {
			r.refsNew = append(r.refsNew, l)
		}
		if _, err := tx.DB().NewQuery("INSERT OR IGNORE INTO base_links (base, field, source, target, kind) VALUES ({:base}, {:field}, {:id}, {:target}, {:kind})").
			Bind(dbx.Params{"base": r.Base, "field": l.field, "id": r.ID, "target": l.target, "kind": l.kind}).Execute(); err != nil {
			return fmt.Errorf("write link of row %s: %w", r.ID, err)
		}
	}
	return nil
}
