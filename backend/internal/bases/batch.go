// @file batch.go
// @description The row write API: a batch of create, set, move, delete and restore operations applied in one transaction with per-cell last-writer-wins by hybrid logical clock.
// Used by: routes (POST /api/bases/{id}/rows/batch), package import, tests.
//
// A cell has a value and an HLC string (`ts:counter:node`, zero-padded, so plain string comparison is the clock
// comparison). The higher clock wins per cell, so two devices editing different cells of one row both survive and
// the same cell resolves identically everywhere. A row is deleted with a clock too: an edit newer than the delete
// restores the row ("the edit wins"), a delete newer than every edit trashes it. The response lists the rows as
// stored, so a client whose write lost converges on the winner. Operations are idempotent by construction (replaying
// a batch changes nothing), so the client's `opId` is only echoed.
//
// The counters (`rowCount`, `rowBytes`, `nextSeq` in `items.meta`, and `size` up the tree) change by the deltas this
// batch caused, never by counting rows.
package bases

import (
	"encoding/json"
	"fmt"
	"regexp"
	"sort"
	"strings"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/items"
	"drift/internal/realtime"
)

// CellIn is one written cell: its value and the clock of the write.
type CellIn struct {
	V   json.RawMessage `json:"v"`
	HLC string          `json:"hlc"`
}

// Op is one operation of a batch.
type Op struct {
	Op        string            `json:"op"` // create, set, move, delete, restore
	OpID      string            `json:"opId,omitempty"`
	ID        string            `json:"id,omitempty"`
	Order     string            `json:"order,omitempty"`
	ParentRow *string           `json:"parentRow,omitempty"`
	Cells     map[string]CellIn `json:"cells,omitempty"`
	HLC       string            `json:"hlc,omitempty"`
}

// Rejection says why one operation was not applied; the others were.
type Rejection struct {
	Index int    `json:"index"`
	OpID  string `json:"opId,omitempty"`
	Error string `json:"error"`
}

// BatchResult is the answer to a batch: the rows as stored after it, and what was rejected.
type BatchResult struct {
	Rows      []Row       `json:"rows"`
	Rejected  []Rejection `json:"rejected"`
	RowsEpoch string      `json:"rowsEpoch"`
	RowCount  int64       `json:"rowCount"`
	Warning   string      `json:"warning,omitempty"`
}

// opError is a rejection of one operation (bad id, wrong value type); anything else aborts the batch.
type opError string

func (e opError) Error() string { return string(e) }

var (
	hlcPattern   = regexp.MustCompile(`^[0-9]{15}:[0-9]{6}:[a-z0-9]{1,16}$`)
	orderPattern = regexp.MustCompile(`^[0-9A-Za-z]{1,64}$`)
)

const (
	delKey   = "_del"   // the clock of the newest delete, in a row's hlc map
	orderKey = "_order" // the clock of the newest move

	// RawPrefix starts the data key under which a field conversion keeps the text of a cell that did not fit the new type.
	RawPrefix = "~"
	// ErrReadOnlyField starts the rejection of a write to a field the schema marks read-only.
	ErrReadOnlyField = "field is read-only"
)

// lastOrderSQL reads the highest order key of a base's live rows (the plan test checks that it is an index seek).
const lastOrderSQL = "SELECT COALESCE(MAX(`order`), '') FROM base_rows WHERE base = {:b} AND deleted = ''"

// serverHLC stamps writes that carry no clock (imports, package uploads).
func serverHLC() string {
	return fmt.Sprintf("%015d:%06d:srv", clock().UnixMilli(), 0)
}

type batchState struct {
	tx      core.App
	base    *Base
	actor   string
	stamp   string
	rows    map[string]*rowRec
	touched []string
	events  []rowEvent
	tail    string // the last order handed out to an appended row
	trusted bool   // an internal rewrite, see applyBatch
	nextSeq int64
	// members caches which user ids belong to the base's workspace, for member cells.
	members map[string]bool
	// deletedNow lists rows this batch trashed, so relation cells pointing at them can be cleaned.
	deletedNow []string
	// restoredNow lists trashed rows this batch brought back, so the relation cells cleaned when they were trashed can return.
	restoredNow []string
	// affected lists other bases whose rows the batch changed through relations, for their clients.
	affected map[string]bool
	// written lists the data fields the batch changed; structural says rows were created, trashed, restored or moved,
	// which every lookup and rollup over them may see (calcdeps.go).
	written    map[string]bool
	structural bool
	// retree lists the rows whose tree key changes: created under a parent, or moved (tree.go).
	retree []string
}

type rowEvent struct {
	row, field    string
	before, after json.RawMessage
}

// ApplyBatch applies the operations of one batch and returns the rows as stored.
func ApplyBatch(app core.App, base *Base, actor string, ops []Op) (*BatchResult, error) {
	return applyBatch(app, base, actor, ops, false)
}

// applyBatch is ApplyBatch with an internal switch for the server's own rewrites (a field conversion): trusted writes
// skip the read-only rule and may write a field's kept raw text under "~<field id>" (see convert.go).
func applyBatch(app core.App, base *Base, actor string, ops []Op, trusted bool) (*BatchResult, error) {
	if len(ops) > MaxBatchOps {
		return nil, fmt.Errorf("a batch holds at most %d operations", MaxBatchOps)
	}
	res := &BatchResult{Rows: []Row{}, Rejected: []Rejection{}}
	var changed []string
	var affected map[string]bool
	err := app.RunInTransaction(func(tx core.App) error {
		st := &batchState{tx: tx, base: base, actor: actor, stamp: dbTime(clock()), rows: map[string]*rowRec{}, trusted: trusted}
		ids := make([]string, 0, len(ops))
		for _, op := range ops {
			if op.ID != "" && itemIDPattern.MatchString(op.ID) {
				ids = append(ids, op.ID)
			}
		}
		loaded, err := loadRows(tx.DB(), base.Workspace, base.ID, ids)
		if err != nil {
			return err
		}
		st.rows = loaded
		if err := st.loadCounters(); err != nil {
			return err
		}
		for i, op := range ops {
			if err := st.apply(op); err != nil {
				if oe, ok := err.(opError); ok {
					res.Rejected = append(res.Rejected, Rejection{Index: i, OpID: op.OpID, Error: string(oe)})
					continue
				}
				return err
			}
		}
		out, err := st.flush(res)
		changed = out
		affected = st.affected
		return err
	})
	if err != nil {
		return nil, err
	}
	if len(changed) > 0 {
		bumpEpoch(base.ID)
		realtime.NotifyFolders(app, base.Workspace, realtime.BaseKey(base.ID))
	}
	for other := range affected {
		if other != base.ID {
			announce(app, other)
		}
	}
	res.RowsEpoch = epochOf(base.ID)
	return res, nil
}

func (s *batchState) loadCounters() error {
	var next int64
	err := s.tx.DB().NewQuery("SELECT COALESCE(json_extract(meta, '$.nextSeq'), 1) FROM items WHERE id = {:id}").Bind(dbx.Params{"id": s.base.ID}).Row(&next)
	if err != nil {
		return fmt.Errorf("read the sequence of %s: %w", s.base.ID, err)
	}
	s.nextSeq = max(next, 1)
	return nil
}

func (s *batchState) touch(r *rowRec) {
	for _, id := range s.touched {
		if id == r.ID {
			return
		}
	}
	s.touched = append(s.touched, r.ID)
}

func (s *batchState) apply(op Op) error {
	if op.HLC != "" && !hlcPattern.MatchString(op.HLC) {
		return opError("invalid clock")
	}
	switch op.Op {
	case "create":
		return s.create(op)
	case "set":
		return s.set(op)
	case "move":
		return s.move(op)
	case "delete":
		return s.del(op)
	case "restore":
		return s.restore(op)
	}
	return opError(fmt.Sprintf("unknown operation %q", op.Op))
}

func (s *batchState) get(id string) (*rowRec, error) {
	if !itemIDPattern.MatchString(id) {
		return nil, opError("invalid row id")
	}
	r := s.rows[id]
	if r == nil {
		return nil, opError("row not found")
	}
	return r, nil
}

func (s *batchState) create(op Op) error {
	id := op.ID
	if id == "" {
		id = core.GenerateDefaultRandomId()
	}
	if !itemIDPattern.MatchString(id) {
		return opError("invalid row id")
	}
	if existing := s.rows[id]; existing != nil { // a replayed create: its cells merge like a set
		op.ID = id
		return s.set(op)
	}
	if op.Order != "" && !orderPattern.MatchString(op.Order) {
		return opError("invalid order key")
	}
	parent := ""
	if op.ParentRow != nil {
		parent = *op.ParentRow
		if err := s.checkParent(id, parent); err != nil {
			return err
		}
	}
	order := op.Order
	if order == "" {
		if s.tail == "" {
			// The last live row's key is the end of idx_base_rows_order: one seek, not a scan of the base. A trashed row
			// with a higher key would tie with the new row if it came back; ties sort by id.
			if err := s.tx.DB().NewQuery(lastOrderSQL).Bind(dbx.Params{"b": s.base.ID}).Row(&s.tail); err != nil {
				return err
			}
		}
		s.tail = orderAfter(s.tail)
		order = s.tail
	}
	r := &rowRec{
		Row: Row{
			ID: id, Order: order, ParentRow: parent, Data: map[string]json.RawMessage{}, Calc: map[string]json.RawMessage{},
			HLC: map[string]string{orderKey: opClock(op.HLC)}, Created: s.stamp, CreatedBy: s.actor, UpdatedBy: s.actor,
		},
		Workspace: s.base.Workspace, Base: s.base.ID, isNew: true,
	}
	if err := s.mergeCells(r, op.Cells, true); err != nil {
		return err // nothing was registered yet, so a rejected create leaves no trace
	}
	r.Seq = s.nextSeq
	s.nextSeq++
	for fid, f := range s.base.Doc.Fields {
		if !f.Deleted && f.Type == TypeAutoNumber {
			r.Calc[fid] = json.RawMessage(fmt.Sprint(r.Seq))
		}
	}
	s.rows[id] = r
	s.touch(r)
	if parent != "" {
		s.retree = append(s.retree, id)
	}
	return nil
}

func opClock(h string) string {
	if h != "" {
		return h
	}
	return serverHLC()
}

// checkParent allows ” or a live row of this base that is not the row itself or one of its descendants.
func (s *batchState) checkParent(id, parent string) error {
	if parent == "" {
		return nil
	}
	if parent == id {
		return opError("a row cannot be its own parent")
	}
	cur := parent
	for depth := 0; depth < 8; depth++ {
		p := s.rows[cur]
		if p == nil {
			loaded, err := loadRows(s.tx.DB(), s.base.Workspace, s.base.ID, []string{cur})
			if err != nil {
				return err
			}
			p = loaded[cur]
			if p == nil {
				return opError("parent row not found")
			}
			s.rows[cur] = p
		}
		if depth == 0 && !p.live() {
			return opError("parent row is in the trash")
		}
		if p.ID == id {
			return opError("a row cannot be moved below its own descendant")
		}
		if p.ParentRow == "" {
			return nil
		}
		cur = p.ParentRow
	}
	return opError("rows are nested too deeply")
}

func (s *batchState) set(op Op) error {
	r, err := s.get(op.ID)
	if err != nil {
		return err
	}
	return s.mergeCells(r, op.Cells, false)
}

// mergeCells writes the cells whose clock beats the stored one. A winning cell on a trashed row restores it when it
// is newer than the delete.
func (s *batchState) mergeCells(r *rowRec, cells map[string]CellIn, creating bool) error {
	fids := make([]string, 0, len(cells))
	for fid := range cells {
		fids = append(fids, fid)
	}
	sort.Strings(fids)

	next := make(map[string]json.RawMessage, len(r.Data))
	for k, v := range r.Data {
		next[k] = v
	}
	hlc := make(map[string]string, len(r.HLC))
	for k, v := range r.HLC {
		hlc[k] = v
	}
	var events []rowEvent
	restore := false
	for _, fid := range fids {
		c := cells[fid]
		raw := s.trusted && strings.HasPrefix(fid, RawPrefix)
		name := fid
		if raw {
			name = strings.TrimPrefix(fid, RawPrefix)
		}
		if !fieldIDPattern.MatchString(name) {
			return opError("invalid field id")
		}
		if c.HLC != "" && !hlcPattern.MatchString(c.HLC) {
			return opError("invalid clock")
		}
		ck := opClock(c.HLC)
		f, known := s.base.Doc.Fields[name]
		known = known && !raw
		if known && (f.Type.computed() || f.Type.virtual()) {
			continue // computed cells are the server's: accepted and ignored
		}
		if known && f.ReadOnly && !s.trusted {
			return opError(ErrReadOnlyField + ": " + f.Name)
		}
		if known && !f.Deleted {
			if err := checkCell(f, c.V); err != nil {
				return opError(err.Error())
			}
			if f.Type == TypeMember && !s.trusted {
				if err := s.checkMembers(f, c.V, r.Data[fid]); err != nil {
					return err
				}
			}
		}
		if known && f.Deleted {
			continue // a tombstoned field takes no more writes
		}
		if cur, ok := hlc[fid]; ok && cur >= ck {
			continue // the stored write is newer, or the same
		}
		before := next[fid]
		if isNull(c.V) {
			delete(next, fid)
		} else {
			next[fid] = c.V
		}
		hlc[fid] = ck
		if s.written == nil {
			s.written = map[string]bool{}
		}
		s.written[name] = true
		if !creating {
			events = append(events, rowEvent{row: r.ID, field: fid, before: before, after: c.V})
		}
		if touchesLinks(s.base.Doc, fid) {
			r.linksDirty = true
		}
		if r.Deleted != "" && ck > hlc[delKey] && !s.trusted { // a conversion rewrites trashed rows without restoring them
			restore = true
		}
	}
	if len(next) > 0 || len(r.Data) > 0 {
		size := 0
		for _, v := range next {
			size += len(v)
		}
		if size > MaxRowBytes {
			return opError(fmt.Sprintf("a row holds at most %d bytes", MaxRowBytes))
		}
	}
	r.Data, r.HLC = next, hlc
	if restore {
		r.Deleted = ""
		s.restoredNow = append(s.restoredNow, r.ID)
		r.linksDirty = true
		events = append(events, rowEvent{row: r.ID, field: "_restored"})
	}
	if len(events) > 0 || creating || restore {
		s.events = append(s.events, events...)
		s.touch(r)
	}
	return nil
}

func (s *batchState) move(op Op) error {
	r, err := s.get(op.ID)
	if err != nil {
		return err
	}
	if op.Order != "" && !orderPattern.MatchString(op.Order) {
		return opError("invalid order key")
	}
	clock := opClock(op.HLC)
	if cur, ok := r.HLC[orderKey]; ok && cur >= clock {
		return nil
	}
	if op.ParentRow != nil {
		if err := s.checkParent(r.ID, *op.ParentRow); err != nil {
			return err
		}
		r.ParentRow = *op.ParentRow
	}
	if op.Order != "" {
		r.Order = op.Order
	}
	s.structural = true
	r.HLC[orderKey] = clock
	s.touch(r)
	s.retree = append(s.retree, r.ID)
	return nil
}

func (s *batchState) del(op Op) error {
	r, err := s.get(op.ID)
	if err != nil {
		return nil // deleting what is already gone is fine
	}
	clock := opClock(op.HLC)
	if !r.live() {
		return nil
	}
	for k, h := range r.HLC {
		if k != delKey && k != orderKey && h > clock {
			return nil // an edit newer than the delete: the edit wins
		}
	}
	s.structural = true
	r.Deleted = s.stamp
	r.HLC[delKey] = clock
	s.deletedNow = append(s.deletedNow, r.ID)
	r.linksDirty = true
	s.touch(r)
	return nil
}

func (s *batchState) restore(op Op) error {
	r, err := s.get(op.ID)
	if err != nil {
		return err
	}
	if r.live() {
		return nil
	}
	s.structural = true
	r.Deleted = ""
	s.restoredNow = append(s.restoredNow, r.ID)
	r.linksDirty = true
	s.touch(r)
	return nil
}

// flush writes every touched row once and updates the counters. It returns the ids of the rows it wrote.
func (s *batchState) flush(res *BatchResult) ([]string, error) {
	if len(s.touched) == 0 {
		return nil, nil
	}
	var dCount, dBytes int64
	linksDirty := false
	for _, id := range s.touched {
		r := s.rows[id]
		dc, db, err := r.flush(s.tx, s.base.Doc, s.actor, s.stamp)
		if err != nil {
			return nil, err
		}
		dCount += dc
		dBytes += db
		linksDirty = linksDirty || r.linksDirty
	}
	for _, id := range s.retree {
		if err := fixTreeKey(s.tx.DB(), s.base.ID, id); err != nil {
			return nil, err
		}
	}
	for _, ev := range s.events {
		if _, err := s.tx.DB().NewQuery("INSERT INTO base_row_events (created, base, row, actor, field, before, after) VALUES ({:t}, {:b}, {:r}, {:a}, {:f}, {:before}, {:after})").
			Bind(dbx.Params{"t": s.stamp, "b": s.base.ID, "r": ev.row, "a": s.actor, "f": ev.field, "before": nullJSON(ev.before), "after": nullJSON(ev.after)}).Execute(); err != nil {
			return nil, fmt.Errorf("write row history: %w", err)
		}
	}
	if err := updateCounters(s.tx, s.base.ID, s.actor, dCount, dBytes, s.nextSeq, s.stamp); err != nil {
		return nil, err
	}
	if dBytes != 0 {
		if err := items.AdjustAncestorsSize(s.tx, s.base.ID, dBytes); err != nil {
			return nil, err
		}
	}
	if linksDirty {
		// Only the references these rows dropped or wrote are checked, not every link of the base.
		var added, removed []items.BaseRef
		for _, id := range s.touched {
			r := s.rows[id]
			for _, l := range r.refsNew {
				added = append(added, items.BaseRef{Kind: l.kind, Target: l.target})
			}
			for _, l := range r.refsGone {
				removed = append(removed, items.BaseRef{Kind: l.kind, Target: l.target})
			}
		}
		if err := items.ApplyBaseRefs(s.tx, s.base.ID, added, removed); err != nil {
			return nil, err
		}
	}
	if err := s.recalc(); err != nil {
		return nil, err
	}
	for _, id := range s.touched {
		res.Rows = append(res.Rows, s.rows[id].export(true))
	}
	var count int64
	if err := s.tx.DB().NewQuery("SELECT COALESCE(json_extract(meta, '$.rowCount'), 0) FROM items WHERE id = {:id}").Bind(dbx.Params{"id": s.base.ID}).Row(&count); err != nil {
		return nil, err
	}
	res.RowCount = count
	if count > SoftRowCap {
		res.Warning = fmt.Sprintf("This base has more than %d rows; it may feel slow.", SoftRowCap)
	}
	return append([]string(nil), s.touched...), nil
}

func nullJSON(v json.RawMessage) any {
	if isNull(v) {
		return nil
	}
	return string(v)
}

// updateCounters applies the deltas of a write to the base's meta and size. Never a recount.
func updateCounters(tx core.App, base, actor string, dCount, dBytes, nextSeq int64, stamp string) error {
	_, err := tx.DB().NewQuery(`UPDATE items SET
			meta = json_set(COALESCE(NULLIF(meta, ''), '{}'), '$.rowCount', COALESCE(json_extract(meta, '$.rowCount'), 0) + {:dc}, '$.rowBytes', COALESCE(json_extract(meta, '$.rowBytes'), 0) + {:db}, '$.nextSeq', {:seq}),
			size = size + {:db}, updated = {:stamp}, lastEditedBy = COALESCE(NULLIF({:actor}, ''), lastEditedBy)
		WHERE id = {:id}`).
		Bind(dbx.Params{"dc": dCount, "db": dBytes, "seq": nextSeq, "stamp": stamp, "actor": actor, "id": base}).Execute()
	if err != nil {
		return fmt.Errorf("update the counters of %s: %w", base, err)
	}
	return nil
}

// recalc brings the computed cells up to date after the rows were written: the touched rows, the rows that link to
// them, the targets of relation links that were added or removed (their reverse fields), and the cells that pointed
// at rows this batch deleted.
func (s *batchState) recalc() error {
	eng := newEngine(s.tx, s.stamp)
	start := map[string][]string{s.base.ID: append([]string(nil), s.touched...)}
	structural := s.structural
	for _, id := range s.touched {
		structural = structural || s.rows[id].isNew || s.rows[id].linksDirty
	}
	if !structural { // only cells changed: dependents follow the fields that did
		eng.written[s.base.ID] = s.written
		if eng.written[s.base.ID] == nil {
			eng.written[s.base.ID] = map[string]bool{}
		}
	}
	// A forward relation that another field mirrors (a reverse relation) makes its targets depend on these rows: their
	// reverse links and the rollups over them change with the cells of the rows that point at them.
	mirrored := map[string]string{} // forward field id -> base of the related rows
	for _, id := range s.base.Doc.fieldIDs() {
		f, ok := s.base.Doc.field(id)
		if !ok || f.Type != TypeRelation || f.isReverse() {
			continue
		}
		target := f.calc().Target
		if target == "" {
			target = s.base.ID
		}
		tb, err := eng.base(target)
		if err != nil {
			return err
		}
		if tb == nil {
			continue
		}
		for _, tid := range tb.Doc.fieldIDs() {
			if tf, ok := tb.Doc.field(tid); ok && tf.isReverse() && tf.calc().ReverseOf == id && tf.calc().Target == s.base.ID {
				mirrored[id] = target
			}
		}
	}
	if len(mirrored) > 0 {
		for _, id := range s.touched {
			for _, l := range s.rows[id].relLinks {
				if target, ok := mirrored[l.field]; ok {
					start[target] = append(start[target], l.target)
				}
			}
		}
		var cur []struct {
			Field  string `db:"field"`
			Target string `db:"target"`
		}
		for start0 := 0; start0 < len(s.touched); start0 += maxLoadIDsChunk {
			chunk := s.touched[start0:min(start0+maxLoadIDsChunk, len(s.touched))]
			params := dbx.Params{"b": s.base.ID}
			marks := make([]string, len(chunk))
			for i, id := range chunk {
				k := fmt.Sprintf("s%d", i)
				params[k] = id
				marks[i] = "{:" + k + "}"
			}
			if err := s.tx.DB().NewQuery("SELECT field, target FROM base_links WHERE base = {:b} AND kind = 'r' AND source IN (" + strings.Join(marks, ",") + ")").Bind(params).All(&cur); err != nil {
				return fmt.Errorf("read relation links: %w", err)
			}
			for _, l := range cur {
				if target, ok := mirrored[l.Field]; ok {
					start[target] = append(start[target], l.Target)
				}
			}
		}
	}
	cleaned, err := eng.cleanReferences(s.deletedNow)
	if err != nil {
		return err
	}
	for base, ids := range cleaned {
		start[base] = append(start[base], ids...)
	}
	brought, err := eng.restoreReferences(s.restoredNow)
	if err != nil {
		return err
	}
	for base, ids := range brought {
		start[base] = append(start[base], ids...)
	}
	for base, ids := range start {
		start[base] = dedupe(ids)
	}
	// The rows a mirrored relation reaches changed only in their computed cells (their reverse links and rollups), which
	// recompute compares, unless their cells were cleaned or restored too.
	for _, target := range mirrored {
		if _, own := eng.written[target]; !own && target != s.base.ID && cleaned[target] == nil && brought[target] == nil {
			eng.written[target] = map[string]bool{}
		}
	}
	if err := eng.propagate(start); err != nil {
		return err
	}
	if err := eng.enqueueJobs(""); err != nil {
		return err
	}
	for _, id := range s.touched {
		if cached := eng.rows[rowKey{s.base.ID, id}]; cached != nil {
			s.rows[id].Calc = cached.Calc
		}
	}
	s.affected = eng.touched
	return nil
}
