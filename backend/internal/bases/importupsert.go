// @file importupsert.go
// @description The parts of an import that check its cells and update existing records: unknown fields and read-only cells are refused, a field's kept text ("~<field id>", for a value that did not fit) is accepted, and in "upsert" mode a row whose key cell equals a live row's becomes `set` operations on that row through the batch write path, with the values it replaced saved for "Undo import".
// Used by: importrows.go (importChunk), the import endpoint.
//
// Within one request a key that repeats keeps its last row (counted as a duplicate); across requests the later row
// finds the one the earlier request made and updates it, so the last row of the file wins either way.
package bases

import (
	"encoding/json"
	"fmt"
	"reflect"
	"strconv"
	"strings"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

// MaxKeptText bounds the text an import keeps beside a cell that did not fit.
const MaxKeptText = 10_000

// keyTypes are the field types an upsert can match on: one plain value per cell.
var keyTypes = map[FieldType]bool{TypeText: true, TypeNumber: true, TypeURL: true, TypeEmail: true, TypePhone: true, TypeSelect: true, TypeStatus: true, TypeDate: true}

// CheckImportKey validates the key field of an upsert.
func CheckImportKey(b *Base, key string) error {
	f, ok := b.Doc.field(key)
	if !ok || f.Deleted {
		return opError("key must be a field of the base")
	}
	if !keyTypes[f.Type] {
		return opError(fmt.Sprintf("%s cannot be a key: use a text, number, date or select field", f.Name))
	}
	return nil
}

// cleanCells keeps the cells an import may write: fields of the schema that take values, minus read-only ones (with
// opts.ReadOnly), with values that fit; and the kept text of such a field. Everything else is dropped and reported.
func cleanCells(b *Base, opts ImportOptions, data map[string]json.RawMessage, rep *ImportReport) map[string]json.RawMessage {
	out := make(map[string]json.RawMessage, len(data))
	for fid, v := range data {
		if isNull(v) {
			continue
		}
		name, kept := strings.CutPrefix(fid, RawPrefix)
		f, known := b.Doc.Fields[name]
		if opts.DryRun && !known && fieldIDPattern.MatchString(name) {
			// A dry run comes before the import's new fields are saved: their cells count as changes.
			out[fid] = v
			continue
		}
		if !fieldIDPattern.MatchString(name) || !known || f.Deleted {
			rep.drop("unknown field " + name)
			continue
		}
		if f.Type.computed() || f.Type.virtual() {
			continue // computed cells are the server's: accepted and ignored
		}
		if opts.ReadOnly && f.ReadOnly {
			rep.drop(ErrReadOnlyField + ": " + f.Name)
			continue
		}
		if kept {
			var s string
			if json.Unmarshal(v, &s) != nil || len(s) > MaxKeptText {
				rep.drop(f.Name + ": kept text must be text of at most 10,000 bytes")
				continue
			}
		} else if err := checkCell(f, v); err != nil {
			rep.drop(err.Error())
			continue
		}
		out[fid] = v
	}
	return out
}

// keyText is the comparable form of a key cell: the string, or the number written the shortest way.
func keyText(v json.RawMessage) (string, any, bool) {
	var x any
	if isNull(v) || json.Unmarshal(v, &x) != nil {
		return "", nil, false
	}
	switch t := x.(type) {
	case string:
		if t == "" {
			return "", nil, false
		}
		return "s:" + t, t, true
	case float64:
		return "n:" + strconv.FormatFloat(t, 'g', -1, 64), t, true
	}
	return "", nil, false
}

// dedupeByKey keeps the last row of each key within the chunk; rows without a key all stay.
func dedupeByKey(chunk []*ImportRow, key string, rep *ImportReport) ([]*ImportRow, error) {
	last := map[string]int{}
	for i, r := range chunk {
		if k, _, ok := keyText(r.Data[key]); ok {
			if _, seen := last[k]; seen {
				rep.Duplicates++
			}
			last[k] = i
		}
	}
	out := make([]*ImportRow, 0, len(chunk))
	for i, r := range chunk {
		if k, _, ok := keyText(r.Data[key]); ok && last[k] != i {
			continue
		}
		out = append(out, r)
	}
	return out, nil
}

// match is the live row an imported row's key found.
type match struct {
	row   *rowRec
	batch string // the import that made the row, if any
}

// matchRows finds, for each row of the chunk, the first live row (by order) whose key cell is equal. The key is a
// field id checked against the schema, so it can stand in the JSON path (as the hot indexes do).
func matchRows(tx core.App, b *Base, key string, chunk []*ImportRow) ([]*match, error) {
	if !fieldIDPattern.MatchString(key) {
		return nil, opError("invalid key field")
	}
	params := dbx.Params{"b": b.ID}
	marks := []string{}
	for i, r := range chunk {
		if _, v, ok := keyText(r.Data[key]); ok {
			name := fmt.Sprintf("k%d", i)
			params[name] = v
			marks = append(marks, "{:"+name+"}")
		}
	}
	out := make([]*match, len(chunk))
	if len(marks) == 0 {
		return out, nil
	}
	var found []struct {
		ID    string `db:"id"`
		Batch string `db:"batch"`
		Key   string `db:"k"`
	}
	path := `json_extract(data, '$."` + key + `"')`
	err := tx.DB().NewQuery("SELECT id, COALESCE(batch, '') AS batch, json_quote(" + path + ") AS k FROM base_rows WHERE base = {:b} AND deleted = '' AND " + path + " IN (" + joinComma(marks) + ") ORDER BY `order`, id").
		Bind(params).All(&found)
	if err != nil {
		return nil, fmt.Errorf("match import keys in %s: %w", b.ID, err)
	}
	byKey := map[string]int{}
	ids := make([]string, 0, len(found))
	for i, f := range found {
		k, _, ok := keyText(json.RawMessage(f.Key))
		if _, seen := byKey[k]; ok && !seen {
			byKey[k] = i
			ids = append(ids, f.ID)
		}
	}
	rows, err := loadRows(tx.DB(), b.Workspace, b.ID, ids)
	if err != nil {
		return nil, err
	}
	for i, r := range chunk {
		k, _, ok := keyText(r.Data[key])
		if !ok {
			continue
		}
		if at, hit := byKey[k]; hit && rows[found[at].ID] != nil {
			out[i] = &match{row: rows[found[at].ID], batch: found[at].Batch}
		}
	}
	return out, nil
}

// update is what an upsert changes on one row: the cells to set, and what they held before.
type update struct {
	id       string
	cells    map[string]json.RawMessage
	before   map[string]json.RawMessage
	ownBatch bool // the row was made by this same import: its undo trashes it, no values to restore
}

// sameCell compares two cells by value (12.50 equals 12.5); absent and null are the same.
func sameCell(a, b json.RawMessage) bool {
	if isNull(a) || isNull(b) {
		return isNull(a) == isNull(b)
	}
	var x, y any
	if json.Unmarshal(a, &x) != nil || json.Unmarshal(b, &y) != nil {
		return string(a) == string(b)
	}
	return reflect.DeepEqual(x, y)
}

// planUpdate works out the cells an imported row changes on its match, or nil when it changes none. A value clears
// the field's kept text; kept text clears the field's value.
func planUpdate(b *Base, opts ImportOptions, m *match, data map[string]json.RawMessage, rep *ImportReport) (*update, error) {
	want := map[string]json.RawMessage{}
	for fid, v := range data {
		want[fid] = v
		if name, kept := strings.CutPrefix(fid, RawPrefix); kept {
			if _, has := data[name]; !has {
				want[name] = json.RawMessage("null")
			}
		} else if _, has := m.row.Data[RawPrefix+fid]; has {
			want[RawPrefix+fid] = json.RawMessage("null")
		}
	}
	u := &update{id: m.row.ID, cells: map[string]json.RawMessage{}, before: map[string]json.RawMessage{}, ownBatch: m.batch != "" && m.batch == opts.Batch}
	for fid, v := range want {
		cur := m.row.Data[fid]
		if sameCell(cur, v) {
			continue
		}
		u.cells[fid] = v
		if isNull(cur) {
			u.before[fid] = json.RawMessage("null")
		} else {
			u.before[fid] = cur
		}
	}
	if len(u.cells) == 0 {
		rep.Unchanged++
		return nil, nil
	}
	rep.Updated++
	if opts.DryRun {
		return nil, nil
	}
	return u, nil
}

// applyUpdates writes the updates as one trusted batch of `set` operations (the cells were checked; kept text needs
// the trusted path) stamped now, and saves the replaced values under the import's batch for its undo.
func applyUpdates(tx core.App, b *Base, actor, batch string, updates []update) error {
	if len(updates) == 0 {
		return nil
	}
	clock := serverHLC()
	ops := make([]Op, 0, len(updates))
	for _, u := range updates {
		cells := make(map[string]CellIn, len(u.cells))
		for fid, v := range u.cells {
			cells[fid] = CellIn{V: v, HLC: clock}
		}
		ops = append(ops, Op{Op: "set", ID: u.id, Cells: cells})
		if batch != "" && !u.ownBatch {
			if err := savePrevious(tx, b.ID, batch, u); err != nil {
				return err
			}
		}
	}
	res, err := applyBatch(tx, b, actor, ops, true)
	if err != nil {
		return err
	}
	if len(res.Rejected) > 0 {
		return fmt.Errorf("update imported rows: %s", res.Rejected[0].Error)
	}
	return nil
}

// savePrevious records what an update replaced. A row updated twice by one import keeps its first "before" per cell
// and its last "after".
func savePrevious(tx core.App, base, batch string, u update) error {
	var row struct {
		Before string `db:"before"`
		After  string `db:"after"`
	}
	before := map[string]json.RawMessage{}
	after := map[string]json.RawMessage{}
	if err := tx.DB().NewQuery("SELECT before, after FROM base_import_prev WHERE base = {:b} AND batch = {:batch} AND row = {:r}").
		Bind(dbx.Params{"b": base, "batch": batch, "r": u.id}).One(&row); err == nil {
		_ = json.Unmarshal([]byte(row.Before), &before)
		_ = json.Unmarshal([]byte(row.After), &after)
	}
	for fid, v := range u.before {
		if _, has := before[fid]; !has {
			before[fid] = v
		}
	}
	for fid, v := range u.cells {
		after[fid] = v
	}
	b1, _ := json.Marshal(before)
	a1, _ := json.Marshal(after)
	_, err := tx.DB().NewQuery("INSERT INTO base_import_prev (base, batch, row, before, after) VALUES ({:b}, {:batch}, {:r}, {:before}, {:after}) ON CONFLICT(base, batch, row) DO UPDATE SET before = excluded.before, after = excluded.after").
		Bind(dbx.Params{"b": base, "batch": batch, "r": u.id, "before": string(b1), "after": string(a1)}).Execute()
	if err != nil {
		return fmt.Errorf("save the values import %s replaced: %w", batch, err)
	}
	return nil
}
