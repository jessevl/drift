// @file importrows.go
// @description Bulk row writer for package uploads, the seeder and imports: streams rows in chunks of 1,000, each chunk one short transaction, with the same derived columns and counters as the batch API.
// Used by: package (upload), internal/seed (--bases), the import endpoint (transfer.go), benchmarks.
//
// Memory stays flat: rows come from a pull function and are written as they arrive. Counters change by one delta per
// chunk, links and attachments are derived once at the end (`items.RefreshBaseDerived`), and ids from a package are
// kept when free (an id that already belongs to another row, in this base or another, gets a new one).
package bases

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"strings"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/items"
	"drift/internal/realtime"
)

// ImportChunk is how many rows share one transaction.
const ImportChunk = 1000

// ImportRow is a row to write. Empty Order places it after the previous row; empty ID gets a new id.
type ImportRow struct {
	ID        string                     `json:"id"`
	Order     string                     `json:"order"`
	ParentRow string                     `json:"parentRow"`
	Data      map[string]json.RawMessage `json:"data"`
	Created   string                     `json:"created"`
	Updated   string                     `json:"updated"`
}

// ImportReport counts what an import did.
type ImportReport struct {
	Rows       int64    `json:"rows"`      // rows added
	Updated    int64    `json:"updated"`   // rows an upsert changed
	Unchanged  int64    `json:"unchanged"` // rows an upsert matched that already held the same values
	Duplicates int64    `json:"duplicates"`
	Dropped    int64    `json:"dropped"` // cells whose value did not fit their field
	Errors     []string `json:"errors"`  // the first few reasons, for the report
	IDs        []string `json:"ids,omitempty"`
}

func (rep *ImportReport) drop(reason string) {
	rep.Dropped++
	if len(rep.Errors) < 20 {
		rep.Errors = append(rep.Errors, reason)
	}
}

// ImportOptions tunes an import. Batch tags every written row with the id of the import, which is what "Undo import"
// finds them by. KeepDerived defers the rebuild of links and attachments: an import sent in several requests rebuilds
// them once, with the last one.
//
// ReadOnly applies the schema's read-only rule: a cell for a read-only field is dropped and counted, as a row write
// would be refused. The import endpoint sets it; a package restore and the seeder do not, because they put back what an
// export wrote.
//
// Mode "upsert" with Key (a field id) updates the live row whose key cell equals the row's own instead of adding one
// (importupsert.go); DryRun counts what would happen and writes nothing; WantIDs lists the row each input row became.
// Strict refuses cells under field ids the schema does not know and takes a field's kept text under "~<field id>"
// (the import endpoint sets it; a package restore keeps whatever its rows hold).
type ImportOptions struct {
	Batch       string
	KeepDerived bool
	ReadOnly    bool
	Strict      bool
	Mode        string
	Key         string
	DryRun      bool
	WantIDs     bool
}

// ModeUpsert is the import mode that updates the rows whose key matches.
const ModeUpsert = "upsert"

// ImportRows reads rows from next until it returns io.EOF and writes them. progress, when set, gets the running count
// after each chunk.
func ImportRows(app core.App, b *Base, actor string, next func() (*ImportRow, error), progress func(done int64)) (*ImportReport, error) {
	return ImportRowsWith(app, b, actor, ImportOptions{}, next, progress)
}

// ImportRowsWith is ImportRows with options.
func ImportRowsWith(app core.App, b *Base, actor string, opts ImportOptions, next func() (*ImportRow, error), progress func(done int64)) (*ImportReport, error) {
	rep := &ImportReport{}
	var tail string
	if err := app.DB().NewQuery(lastOrderSQL).Bind(dbx.Params{"b": b.ID}).Row(&tail); err != nil {
		return nil, fmt.Errorf("find the end of %s: %w", b.ID, err)
	}
	done := false
	for !done {
		chunk := make([]*ImportRow, 0, ImportChunk)
		for len(chunk) < ImportChunk {
			row, err := next()
			if errors.Is(err, io.EOF) {
				done = true
				break
			}
			if err != nil {
				return rep, err
			}
			chunk = append(chunk, row)
		}
		if len(chunk) == 0 {
			break
		}
		if err := app.RunInTransaction(func(tx core.App) error { return importChunk(tx, b, actor, opts, chunk, &tail, rep) }); err != nil {
			return rep, err
		}
		if progress != nil {
			progress(rep.Rows)
		}
	}
	if opts.DryRun {
		return rep, nil
	}
	if !opts.KeepDerived {
		if err := app.RunInTransaction(func(tx core.App) error { return items.RefreshBaseDerived(tx, b.ID) }); err != nil {
			return rep, err
		}
	}
	// Imported rows have no computed cells yet: schedule the recompute (a job for a large base).
	if (rep.Rows > 0 || rep.Updated > 0) && !opts.KeepDerived {
		scheduleRecalc(app, b.ID)
	}
	bumpEpoch(b.ID)
	realtime.NotifyFolders(app, b.Workspace, realtime.BaseKey(b.ID))
	return rep, nil
}

func importChunk(tx core.App, b *Base, actor string, opts ImportOptions, chunk []*ImportRow, tail *string, rep *ImportReport) error {
	var seq int64
	if err := tx.DB().NewQuery("SELECT COALESCE(json_extract(meta, '$.nextSeq'), 1) FROM items WHERE id = {:id}").Bind(dbx.Params{"id": b.ID}).Row(&seq); err != nil {
		return err
	}
	seq = max(seq, 1)

	var wanted []string
	for _, r := range chunk {
		if itemIDPattern.MatchString(r.ID) {
			wanted = append(wanted, r.ID)
		}
	}
	taken, err := takenIDs(tx, wanted)
	if err != nil {
		return err
	}
	stamp := dbTime(clock())
	hlc := serverHLC()
	var dCount, dBytes int64
	var matches []*match
	if opts.Mode == ModeUpsert {
		if chunk, err = dedupeByKey(chunk, opts.Key, rep); err != nil {
			return err
		}
		if matches, err = matchRows(tx, b, opts.Key, chunk); err != nil {
			return err
		}
	}
	var updates []update
	for i, r := range chunk {
		if opts.Strict {
			r.Data = cleanCells(b, opts, r.Data, rep)
		}
		if i < len(matches) && matches[i] != nil {
			u, err := planUpdate(b, opts, matches[i], r.Data, rep)
			if err != nil {
				return err
			}
			if u != nil {
				updates = append(updates, *u)
			}
			if opts.WantIDs {
				rep.IDs = append(rep.IDs, matches[i].row.ID)
			}
			continue
		}
		if opts.DryRun {
			rep.Rows++
			continue
		}
		id := r.ID
		if !itemIDPattern.MatchString(id) || taken[id] {
			id = core.GenerateDefaultRandomId()
		}
		taken[id] = true
		order := r.Order
		if !orderPattern.MatchString(order) || order <= *tail {
			order = orderAfter(*tail)
		}
		*tail = order

		rec := &rowRec{
			Row: Row{ID: id, Order: order, ParentRow: "", Data: map[string]json.RawMessage{}, Calc: map[string]json.RawMessage{},
				HLC: map[string]string{orderKey: hlc}, Seq: seq, Created: orDefault(r.Created, stamp), CreatedBy: actor, UpdatedBy: actor},
			Workspace: b.Workspace, Base: b.ID, isNew: true,
		}
		seq++
		for fid, f := range b.Doc.Fields {
			if !f.Deleted && f.Type == TypeAutoNumber {
				rec.Calc[fid] = json.RawMessage(fmt.Sprint(rec.Seq))
			}
		}
		size := 0
		for fid, v := range r.Data {
			f, known := b.Doc.Fields[fid]
			if opts.Strict && strings.HasPrefix(fid, RawPrefix) && !isNull(v) {
				// Kept text was checked by cleanCells.
				size += len(v)
				rec.Data[fid] = v
				rec.HLC[fid] = hlc
				continue
			}
			if !fieldIDPattern.MatchString(fid) || isNull(v) || (known && (f.Deleted || f.Type.computed() || f.Type.virtual())) {
				continue
			}
			if known {
				if opts.ReadOnly && f.ReadOnly {
					rep.Dropped++
					if len(rep.Errors) < 20 {
						rep.Errors = append(rep.Errors, ErrReadOnlyField+": "+f.Name)
					}
					continue
				}
				if err := checkCell(f, v); err != nil {
					rep.Dropped++
					if len(rep.Errors) < 20 {
						rep.Errors = append(rep.Errors, err.Error())
					}
					continue
				}
			}
			size += len(v)
			rec.Data[fid] = v
			rec.HLC[fid] = hlc
			if touchesLinks(b.Doc, fid) {
				rec.linksDirty = true
			}
		}
		if size > MaxRowBytes {
			rep.Dropped += int64(len(rec.Data))
			rec.Data, rec.HLC = map[string]json.RawMessage{}, map[string]string{orderKey: hlc}
			if len(rep.Errors) < 20 {
				rep.Errors = append(rep.Errors, fmt.Sprintf("row %s is larger than %d bytes; its cells were dropped", id, MaxRowBytes))
			}
		}
		dc, db, err := rec.flush(tx, b.Doc, actor, stamp)
		if err != nil {
			return err
		}
		if batch := opts.Batch; batch != "" {
			if _, err := tx.DB().NewQuery("UPDATE base_rows SET batch = {:b} WHERE id = {:id}").Bind(dbx.Params{"b": batch, "id": id}).Execute(); err != nil {
				return err
			}
		}
		if r.Updated != "" {
			// Keep the package's own times where they were given: the flush stamped "now".
			if _, err := tx.DB().NewQuery("UPDATE base_rows SET updated = {:u} WHERE id = {:id}").Bind(dbx.Params{"u": r.Updated, "id": id}).Execute(); err != nil {
				return err
			}
		}
		dCount += dc
		dBytes += db
		rep.Rows++
		if opts.WantIDs {
			rep.IDs = append(rep.IDs, id)
		}
	}
	if opts.DryRun {
		return nil
	}
	if err := updateCounters(tx, b.ID, actor, dCount, dBytes, seq, stamp); err != nil {
		return err
	}
	if err := applyUpdates(tx, b, actor, opts.Batch, updates); err != nil {
		return err
	}
	if dBytes != 0 {
		return items.AdjustAncestorsSize(tx, b.ID, dBytes)
	}
	return nil
}

func orDefault(s, d string) string {
	if s != "" {
		return s
	}
	return d
}

// takenIDs returns which of the ids already belong to a row of any base.
func takenIDs(tx core.App, ids []string) (map[string]bool, error) {
	out := map[string]bool{}
	for start := 0; start < len(ids); start += maxLoadIDsChunk {
		end := min(start+maxLoadIDsChunk, len(ids))
		params := dbx.Params{}
		marks := make([]string, 0, end-start)
		for i, id := range ids[start:end] {
			key := fmt.Sprintf("id%d", i)
			params[key] = id
			marks = append(marks, "{:"+key+"}")
		}
		var found []string
		if err := tx.DB().NewQuery("SELECT id FROM base_rows WHERE id IN (" + joinComma(marks) + ")").Bind(params).Column(&found); err != nil {
			return nil, err
		}
		for _, id := range found {
			out[id] = true
		}
	}
	return out, nil
}

func joinComma(parts []string) string {
	out := ""
	for i, p := range parts {
		if i > 0 {
			out += ","
		}
		out += p
	}
	return out
}
