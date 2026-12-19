// @file calchooks.go
// @description What keeps computed cells current beyond a single row write: the hook that recomputes a base when its computed fields change (inline for small bases, a `basecalc` job for large ones), rejects a schema whose formulas depend on each other in a circle and stores the computed fields' result types, the cleanup that removes a deleted row from the relation cells that pointed at it, and the full-base recompute the job and imports use.
// Used by: RegisterHooks, RegisterJobs, batch (after a write), import.
package bases

import (
	"context"
	"encoding/json"
	"fmt"
	"sort"
	"strings"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"

	"drift/internal/items"
	"drift/internal/jobs"
	"drift/internal/realtime"
	"drift/internal/types"
)

// CalcJob is the job type that recomputes every computed cell of a base; the target is the base id.
const CalcJob = "basecalc"

func registerCalcHooks(app core.App) {
	app.OnRecordUpdate("items").BindFunc(func(e *core.RecordEvent) error {
		if e.Record.GetString("type") != types.TypeBase {
			return e.Next()
		}
		doc, err := ParseDoc(strings.TrimSpace(e.Record.GetString("doc")))
		if err != nil {
			return e.Next() // an unreadable document is the doc validation's to report
		}
		if cycle := FindCycle(doc); cycle != "" {
			return router.NewBadRequestError("These fields depend on each other in a circle: "+cycle, nil)
		}
		annotate(e.App, e.Record)
		return e.Next()
	})
	app.OnRecordCreate("items").BindFunc(func(e *core.RecordEvent) error {
		if e.Record.GetString("type") == types.TypeBase {
			annotate(e.App, e.Record)
		}
		return e.Next()
	})
	app.OnRecordAfterUpdateSuccess("items").BindFunc(func(e *core.RecordEvent) error {
		if e.Record.GetString("type") != types.TypeBase {
			return e.Next()
		}
		before := computedSignature(strings.TrimSpace(e.Record.Original().GetString("doc")))
		after := computedSignature(strings.TrimSpace(e.Record.GetString("doc")))
		if before != after {
			scheduleRecalc(e.App, e.Record.Id)
		}
		return e.Next()
	})
}

// annotate writes the result types and volatility of the computed fields into the document being saved (see
// calctypes.go). A lookup reads the type of a field in another base from that base's stored document.
func annotate(app core.App, rec *core.Record) {
	raw := strings.TrimSpace(rec.GetString("doc"))
	other := func(id string) *Doc {
		b, err := LoadBase(app.DB(), id)
		if err != nil {
			return nil
		}
		return b.Doc
	}
	if next, changed := annotateDoc(raw, rec.Id, other); changed {
		rec.Set("doc", next)
	}
}

// computedSignature fingerprints the computed fields of a document (id, type, config, tombstone), so a change to
// them is told apart from an edit of a view or a plain field.
func computedSignature(raw string) string {
	d, err := ParseDoc(raw)
	if err != nil {
		return ""
	}
	var parts []string
	for _, id := range d.fieldIDs() {
		f := d.Fields[id]
		if f.derived() || f.Type == TypeRelation {
			parts = append(parts, fmt.Sprintf("%s|%s|%s|%t", id, f.Type, string(f.Config), f.Deleted))
		}
	}
	// Option names matter to formulas that compare against them.
	for _, id := range d.fieldIDs() {
		f := d.Fields[id]
		if f.Type == TypeSelect || f.Type == TypeStatus || f.Type == TypeMultiSelect {
			parts = append(parts, fmt.Sprintf("%s|opts|%s", id, string(f.Config)))
		}
	}
	return strings.Join(parts, "\n")
}

// FindCycle reports a circle among the computed fields of a document ("A -> B -> A"), or "" when there is none.
func FindCycle(d *Doc) string {
	deps := map[string][]string{}
	for _, id := range d.fieldIDs() {
		if f, ok := d.field(id); ok && f.derived() {
			deps[id] = fieldDeps(d, f)
		}
	}
	state := map[string]int{}
	var path []string
	var found string
	var visit func(id string) bool
	visit = func(id string) bool {
		state[id] = 1
		path = append(path, id)
		for _, dep := range deps[id] {
			if _, computed := deps[dep]; !computed {
				continue
			}
			if state[dep] == 1 {
				start := 0
				for i, p := range path {
					if p == dep {
						start = i
					}
				}
				names := []string{}
				for _, p := range path[start:] {
					names = append(names, d.Fields[p].Name)
				}
				found = strings.Join(append(names, d.Fields[dep].Name), " -> ")
				return true
			}
			if state[dep] == 0 && visit(dep) {
				return true
			}
		}
		path = path[:len(path)-1]
		state[id] = 2
		return false
	}
	ids := make([]string, 0, len(deps))
	for id := range deps {
		ids = append(ids, id)
	}
	sort.Strings(ids)
	for _, id := range ids {
		if state[id] == 0 && visit(id) {
			return found
		}
	}
	return ""
}

// scheduleRecalc recomputes a base after a schema change: at once for a small base, as a job for a large one.
func scheduleRecalc(app core.App, baseID string) {
	var count int64
	_ = app.DB().NewQuery("SELECT COALESCE(json_extract(meta, '$.rowCount'), 0) FROM items WHERE id = {:id}").Bind(dbx.Params{"id": baseID}).Row(&count)
	if m := jobs.Get(app); m != nil && count > InlineDependents {
		if _, err := m.Enqueue(context.Background(), CalcJob, baseID, clock()); err != nil {
			app.Logger().Error("enqueue base recompute", "base", baseID, "error", err)
		}
		return
	}
	if err := RecalcAll(app, baseID); err != nil {
		app.Logger().Error("recompute base", "base", baseID, "error", err)
	}
}

// RecalcAll recomputes the computed cells of every live row of a base, in chunks of 500 rows each in its own short
// transaction, and the rows in other bases that read them.
func RecalcAll(app core.App, baseID string) error {
	after := ""
	notify := map[string]bool{}
	for {
		var ids []string
		err := app.DB().NewQuery("SELECT id FROM base_rows WHERE base = {:b} AND deleted = '' AND id > {:after} ORDER BY id LIMIT 500").
			Bind(dbx.Params{"b": baseID, "after": after}).Column(&ids)
		if err != nil {
			return fmt.Errorf("list rows of %s to recompute: %w", baseID, err)
		}
		if len(ids) == 0 {
			break
		}
		after = ids[len(ids)-1]
		var eng *engine
		err = app.RunInTransaction(func(tx core.App) error {
			eng = newEngine(tx, dbTime(clock()))
			eng.written[baseID] = map[string]bool{} // no cell changed: only computed values that move reach other rows
			if err := eng.propagate(map[string][]string{baseID: ids}); err != nil {
				return err
			}
			return eng.enqueueJobs(baseID)
		})
		if err != nil {
			return err
		}
		for b := range eng.touched {
			notify[b] = true
		}
	}
	for b := range notify {
		announce(app, b)
	}
	return nil
}

// enqueueJobs queues full recomputes for bases a pass found too many dependents in (never the base being recomputed).
func (e *engine) enqueueJobs(self string) error {
	for baseID := range e.jobs {
		if baseID == self {
			continue
		}
		if _, err := jobs.Enqueue(context.Background(), e.tx, clock(), jobs.Spec{Type: CalcJob, Target: baseID}, nil); err != nil {
			return fmt.Errorf("queue the recompute of %s: %w", baseID, err)
		}
	}
	return nil
}

// announce tells clients of a base that rows changed on the server.
func announce(app core.App, baseID string) {
	bumpEpoch(baseID)
	var workspace string
	if err := app.DB().NewQuery("SELECT workspace FROM items WHERE id = {:id}").Bind(dbx.Params{"id": baseID}).Row(&workspace); err == nil {
		realtime.NotifyFolders(app, workspace, realtime.BaseKey(baseID))
	}
}

// cleanReferences removes deleted rows from the relation cells that pointed at them and drops their base_links. It
// returns the rows it changed, by base, so they are recomputed too. The edit carries a server clock, so it wins over
// older cell writes and a stale device cannot bring the link back.
func (e *engine) cleanReferences(deleted []string) (map[string][]string, error) {
	changed := map[string][]string{}
	if len(deleted) == 0 {
		return changed, nil
	}
	type link struct {
		Base, Field, Source, Target string
	}
	var links []link
	for start := 0; start < len(deleted); start += maxLoadIDsChunk {
		end := min(start+maxLoadIDsChunk, len(deleted))
		params := dbx.Params{}
		marks := make([]string, 0, end-start)
		for i, id := range deleted[start:end] {
			k := fmt.Sprintf("d%d", i)
			params[k] = id
			marks = append(marks, "{:"+k+"}")
		}
		var rows []struct {
			Base   string `db:"base"`
			Field  string `db:"field"`
			Source string `db:"source"`
			Target string `db:"target"`
		}
		if err := e.tx.DB().NewQuery("SELECT base, field, source, target FROM base_links WHERE kind = 'r' AND target IN (" + strings.Join(marks, ",") + ")").Bind(params).All(&rows); err != nil {
			return nil, fmt.Errorf("find links to deleted rows: %w", err)
		}
		for _, r := range rows {
			links = append(links, link{r.Base, r.Field, r.Source, r.Target})
		}
	}
	// Group by (base, source) so each row is written once.
	type group struct {
		base, source string
		remove       map[string]map[string]bool // field -> target ids
	}
	groups := map[rowKey]*group{}
	for _, l := range links {
		k := rowKey{l.Base, l.Source}
		g := groups[k]
		if g == nil {
			g = &group{base: l.Base, source: l.Source, remove: map[string]map[string]bool{}}
			groups[k] = g
		}
		if g.remove[l.Field] == nil {
			g.remove[l.Field] = map[string]bool{}
		}
		g.remove[l.Field][l.Target] = true
	}
	for _, g := range groups {
		b, err := e.base(g.base)
		if err != nil {
			return nil, err
		}
		if b == nil {
			continue
		}
		rows, err := e.load(b, []string{g.source})
		if err != nil {
			return nil, err
		}
		r := rows[g.source]
		if r == nil {
			continue
		}
		oldBytes := r.Bytes
		for field, targets := range g.remove {
			var ids []string
			if raw := r.Data[field]; !isNull(raw) {
				_ = json.Unmarshal(raw, &ids)
			}
			kept := ids[:0:0]
			for _, id := range ids {
				if !targets[id] {
					kept = append(kept, id)
				}
			}
			if len(kept) == 0 {
				delete(r.Data, field)
			} else {
				enc, _ := json.Marshal(kept)
				r.Data[field] = enc
			}
			if r.HLC == nil {
				r.HLC = map[string]string{}
			}
			r.HLC[field] = serverHLC()
		}
		data, _ := json.Marshal(r.Data)
		hlc, _ := json.Marshal(r.HLC)
		r.Bytes = int64(len(data))
		if _, err := e.tx.DB().NewQuery("UPDATE base_rows SET data = {:data}, hlc = {:hlc}, bytes = {:bytes}, updated = {:stamp} WHERE id = {:id} AND base = {:base}").
			Bind(dbx.Params{"data": string(data), "hlc": string(hlc), "bytes": r.Bytes, "stamp": e.stamp, "id": r.ID, "base": b.ID}).Execute(); err != nil {
			return nil, fmt.Errorf("remove deleted rows from row %s: %w", r.ID, err)
		}
		for field, targets := range g.remove {
			for t := range targets {
				// The link becomes a tombstone under a prefixed field (its own key, so a cell that links the row again does not clash), which restoreReferences reads when the row comes back from the trash.
				if _, err := e.tx.DB().NewQuery("UPDATE OR REPLACE base_links SET field = {:tomb}, kind = {:kind} WHERE base = {:b} AND field = {:f} AND source = {:s} AND target = {:t} AND kind = 'r'").
					Bind(dbx.Params{"tomb": tombPrefix + field, "kind": tombKind, "b": b.ID, "f": field, "s": r.ID, "t": t}).Execute(); err != nil {
					return nil, fmt.Errorf("drop link of row %s: %w", r.ID, err)
				}
			}
		}
		if delta := r.Bytes - oldBytes; delta != 0 {
			if err := adjustBytes(e.tx, b.ID, delta, e.stamp); err != nil {
				return nil, err
			}
		}
		e.touched[b.ID] = true
		changed[b.ID] = append(changed[b.ID], r.ID)
	}
	capped := map[string]bool{}
	for _, g := range groups {
		if capped[g.base] {
			continue
		}
		capped[g.base] = true
		if err := capTombstones(e.tx, g.base); err != nil {
			return nil, err
		}
	}
	return changed, nil
}

// MaxTombstones is how many tombstones of cleaned relation cells a base keeps between purges. Beyond it the ones whose
// target was trashed longest ago go (a row restored after that comes back without being linked again from those cells).
const MaxTombstones = 10000

// capTombstones drops the oldest tombstones of a base beyond MaxTombstones (the excess, oldest first). Tombstone fields start with tombPrefix, which
// sorts after every legal field id character, so both statements read a range of the table's key.
func capTombstones(tx core.App, baseID string) error {
	var n int64
	if err := tx.DB().NewQuery("SELECT COUNT(*) FROM base_links WHERE base = {:b} AND field >= {:p} AND kind = '" + tombKind + "'").
		Bind(dbx.Params{"b": baseID, "p": tombPrefix}).Row(&n); err != nil {
		return fmt.Errorf("count link tombstones of %s: %w", baseID, err)
	}
	if n <= MaxTombstones {
		return nil
	}
	if _, err := tx.DB().NewQuery("DELETE FROM base_links WHERE base = {:b} AND field >= {:p} AND kind = '" + tombKind + "' AND (field, source, target) IN (" +
		"SELECT l.field, l.source, l.target FROM base_links l LEFT JOIN base_rows r ON r.id = l.target " +
		"WHERE l.base = {:b} AND l.field >= {:p} AND l.kind = '" + tombKind + "' ORDER BY COALESCE(r.deleted, '') ASC, l.field, l.source, l.target LIMIT {:excess})").
		Bind(dbx.Params{"b": baseID, "p": tombPrefix, "excess": n - MaxTombstones}).Execute(); err != nil {
		return fmt.Errorf("cap link tombstones of %s: %w", baseID, err)
	}
	return nil
}

// tombKind marks a base_links row that remembers a relation cell cleaned out when its target was trashed; its field
// carries tombPrefix so the key never clashes with a live link. Readers of live links filter on kind 'r', 'i' or 'a'.
const (
	tombKind   = "x"
	tombPrefix = "~"
)

// restoreReferences puts a restored row back into the relation cells that pointed at it before it was trashed, and
// brings the links back, in the transaction of the restore. A source row that is trashed, gone or whose field was
// deleted since keeps nothing; a cell the user edited in the meantime keeps its other targets and gains this one.
// It returns the rows it changed, by base, so they are recomputed.
func (e *engine) restoreReferences(restored []string) (map[string][]string, error) {
	changed := map[string][]string{}
	if len(restored) == 0 {
		return changed, nil
	}
	type tomb struct{ base, field, source, target string }
	var tombs []tomb
	for start := 0; start < len(restored); start += maxLoadIDsChunk {
		end := min(start+maxLoadIDsChunk, len(restored))
		params := dbx.Params{}
		marks := make([]string, 0, end-start)
		for i, id := range restored[start:end] {
			k := fmt.Sprintf("d%d", i)
			params[k] = id
			marks = append(marks, "{:"+k+"}")
		}
		var rows []struct {
			Base   string `db:"base"`
			Field  string `db:"field"`
			Source string `db:"source"`
			Target string `db:"target"`
		}
		if err := e.tx.DB().NewQuery("SELECT base, field, source, target FROM base_links WHERE kind = '" + tombKind + "' AND target IN (" + strings.Join(marks, ",") + ")").Bind(params).All(&rows); err != nil {
			return nil, fmt.Errorf("find links to restored rows: %w", err)
		}
		for _, r := range rows {
			tombs = append(tombs, tomb{r.Base, strings.TrimPrefix(r.Field, tombPrefix), r.Source, r.Target})
		}
	}
	type group struct {
		base, source string
		add          map[string][]string // field -> target ids
	}
	groups := map[rowKey]*group{}
	var order []rowKey
	for _, t := range tombs {
		if _, err := e.tx.DB().NewQuery("DELETE FROM base_links WHERE base = {:b} AND field = {:f} AND source = {:s} AND target = {:t} AND kind = '" + tombKind + "'").
			Bind(dbx.Params{"b": t.base, "f": tombPrefix + t.field, "s": t.source, "t": t.target}).Execute(); err != nil {
			return nil, fmt.Errorf("drop link tombstone of row %s: %w", t.source, err)
		}
		k := rowKey{t.base, t.source}
		g := groups[k]
		if g == nil {
			g = &group{base: t.base, source: t.source, add: map[string][]string{}}
			groups[k] = g
			order = append(order, k)
		}
		g.add[t.field] = append(g.add[t.field], t.target)
	}
	for _, k := range order {
		g := groups[k]
		b, err := e.base(g.base)
		if err != nil {
			return nil, err
		}
		if b == nil {
			continue
		}
		rows, err := e.load(b, []string{g.source})
		if err != nil {
			return nil, err
		}
		r := rows[g.source]
		if r == nil || !r.live() {
			continue
		}
		oldBytes := r.Bytes
		wrote := false
		for field, targets := range g.add {
			if fd, ok := b.Doc.field(field); !ok || fd.Deleted || fd.Type != TypeRelation {
				continue
			}
			var ids []string
			if raw := r.Data[field]; !isNull(raw) {
				_ = json.Unmarshal(raw, &ids)
			}
			have := map[string]bool{}
			for _, id := range ids {
				have[id] = true
			}
			for _, t := range targets {
				if !have[t] {
					ids = append(ids, t)
				}
				if _, err := e.tx.DB().NewQuery("INSERT OR IGNORE INTO base_links (base, field, source, target, kind) VALUES ({:b}, {:f}, {:s}, {:t}, 'r')").
					Bind(dbx.Params{"b": b.ID, "f": field, "s": r.ID, "t": t}).Execute(); err != nil {
					return nil, fmt.Errorf("restore link of row %s: %w", r.ID, err)
				}
			}
			enc, _ := json.Marshal(ids)
			r.Data[field] = enc
			if r.HLC == nil {
				r.HLC = map[string]string{}
			}
			r.HLC[field] = serverHLC()
			wrote = true
		}
		if !wrote {
			continue
		}
		data, _ := json.Marshal(r.Data)
		hlc, _ := json.Marshal(r.HLC)
		r.Bytes = int64(len(data))
		if _, err := e.tx.DB().NewQuery("UPDATE base_rows SET data = {:data}, hlc = {:hlc}, bytes = {:bytes}, updated = {:stamp} WHERE id = {:id} AND base = {:base}").
			Bind(dbx.Params{"data": string(data), "hlc": string(hlc), "bytes": r.Bytes, "stamp": e.stamp, "id": r.ID, "base": b.ID}).Execute(); err != nil {
			return nil, fmt.Errorf("restore relation cells of row %s: %w", r.ID, err)
		}
		if delta := r.Bytes - oldBytes; delta != 0 {
			if err := adjustBytes(e.tx, b.ID, delta, e.stamp); err != nil {
				return nil, err
			}
		}
		e.touched[b.ID] = true
		changed[b.ID] = append(changed[b.ID], r.ID)
	}
	return changed, nil
}

// adjustBytes applies a size delta caused by a server-side edit of rows to the base's counters (never a recount).
func adjustBytes(tx core.App, base string, delta int64, stamp string) error {
	_, err := tx.DB().NewQuery(`UPDATE items SET
			meta = json_set(COALESCE(NULLIF(meta, ''), '{}'), '$.rowBytes', COALESCE(json_extract(meta, '$.rowBytes'), 0) + {:d}),
			size = size + {:d}, updated = {:stamp}
		WHERE id = {:id}`).Bind(dbx.Params{"d": delta, "stamp": stamp, "id": base}).Execute()
	if err != nil {
		return fmt.Errorf("adjust the counters of %s: %w", base, err)
	}
	return items.AdjustAncestorsSize(tx, base, delta)
}
