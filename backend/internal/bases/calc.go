// @file calc.go
// @description The recompute engine of computed cells: formulas, lookups, rollups and reverse relations are evaluated into a row's `calc`, in dependency order, whenever a row changes, a related row changes, or the schema changes.
// Used by: batch (after a write), the doc hook, the recompute job, import.
//
// After a write the touched rows are recomputed, then the rows that link to them through a relation (found with the
// reverse index on base_links) and read a field that changed, and so on to a depth of six (calcdeps.go). Up to 500
// dependents are recomputed in the same transaction; more are left to the `basecalc` job, which recomputes whole bases
// in chunks. Computed values are server-written only: sync never merges them.
package bases

import (
	"bytes"
	"encoding/json"
	"fmt"
	"sort"
	"strings"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/bases/formula"
)

const (
	// InlineDependents is how many dependent rows a write recomputes in its own transaction.
	InlineDependents = 500
	maxCalcDepth     = 6
)

type rowKey struct{ base, id string }

// engine is one recompute pass: caches of base documents and rows read, so a row is loaded once.
type engine struct {
	tx     core.App
	stamp  string
	now    time.Time
	bases  map[string]*Base
	rows   map[rowKey]*rowRec
	orders map[string][]string // computed fields of a base in dependency order
	cycles map[string]map[string]bool
	// jobs lists bases that need a full recompute because a write had too many dependents.
	jobs map[string]bool
	// touched lists every base a pass wrote to, so the caller can notify its clients.
	touched map[string]bool

	// What a pass prepares once (calcprog.go): field configurations, compiled expressions, fields found by name,
	// time zones and reverse links by base/field and row.
	infos   map[string]*fieldInfo
	progs   map[string]*program
	named   map[string]*fieldInfo
	locs    map[string]*time.Location
	reverse map[string]map[string][]string
	// written says which data fields changed in the starting rows of a base (calcdeps.go); a base not listed changed in
	// any way (rows created, deleted, moved, links rewritten).
	written map[string]map[string]bool
}

func newEngine(tx core.App, stamp string) *engine {
	return &engine{tx: tx, stamp: stamp, now: clock().UTC(), bases: map[string]*Base{}, rows: map[rowKey]*rowRec{}, orders: map[string][]string{}, cycles: map[string]map[string]bool{}, jobs: map[string]bool{}, touched: map[string]bool{},
		infos: map[string]*fieldInfo{}, progs: map[string]*program{}, named: map[string]*fieldInfo{}, locs: map[string]*time.Location{}, reverse: map[string]map[string][]string{}, written: map[string]map[string]bool{}}
}

func (e *engine) base(id string) (*Base, error) {
	if b, ok := e.bases[id]; ok {
		return b, nil
	}
	b, err := LoadBase(e.tx.DB(), id)
	if err != nil {
		e.bases[id] = nil
		return nil, nil // a base that is gone or trashed has nothing to compute
	}
	e.bases[id] = b
	return b, nil
}

// load reads rows of a base by id (once), skipping what is cached.
func (e *engine) load(b *Base, ids []string) (map[string]*rowRec, error) {
	out := map[string]*rowRec{}
	var missing []string
	for _, id := range ids {
		if r, ok := e.rows[rowKey{b.ID, id}]; ok {
			if r != nil {
				out[id] = r
			}
			continue
		}
		missing = append(missing, id)
	}
	if len(missing) > 0 {
		loaded, err := loadRows(e.tx.DB(), b.Workspace, b.ID, missing)
		if err != nil {
			return nil, err
		}
		for _, id := range missing {
			r := loaded[id]
			e.rows[rowKey{b.ID, id}] = r
			if r != nil {
				out[id] = r
			}
		}
	}
	return out, nil
}

// order returns the base's computed fields so each comes after the fields it reads; members of a cycle come last
// and evaluate to an error.
func (e *engine) order(b *Base) []string {
	if o, ok := e.orders[b.ID]; ok {
		return o
	}
	o, cyclic := computedOrder(b.Doc)
	e.orders[b.ID] = o
	cyc := map[string]bool{}
	for _, id := range cyclic {
		cyc[id] = true
	}
	e.cycles[b.ID] = cyc
	return o
}

// computedOrder sorts the computed fields by dependency. cyclic lists the fields that depend on themselves.
func computedOrder(d *Doc) (order []string, cyclic []string) {
	deps := map[string][]string{}
	var computed []string
	for _, id := range d.fieldIDs() {
		f, ok := d.field(id)
		if !ok || !f.derived() {
			continue
		}
		computed = append(computed, id)
		deps[id] = fieldDeps(d, f)
	}
	state := map[string]int{} // 0 new, 1 visiting, 2 done
	var cyc = map[string]bool{}
	var visit func(id string)
	visit = func(id string) {
		if state[id] == 2 {
			return
		}
		if state[id] == 1 {
			cyc[id] = true
			return
		}
		state[id] = 1
		for _, dep := range deps[id] {
			if _, isComputed := deps[dep]; isComputed {
				if state[dep] == 1 {
					cyc[dep], cyc[id] = true, true
				}
				visit(dep)
			}
		}
		state[id] = 2
		order = append(order, id)
	}
	for _, id := range computed {
		visit(id)
	}
	for id := range cyc {
		cyclic = append(cyclic, id)
	}
	sort.Strings(cyclic)
	return order, cyclic
}

// fieldDeps lists the fields of the same base a computed field reads.
func fieldDeps(d *Doc, f FieldDef) []string {
	var out []string
	c := f.calc()
	switch f.Type {
	case TypeFormula:
		n, err := formula.ParseCached(c.Expression)
		if err != nil {
			return nil
		}
		for _, ref := range formula.Refs(n) {
			if t, ok := d.refTarget(ref); ok {
				out = append(out, t.ID)
			}
		}
	case TypeLookup, TypeRollup:
		out = append(out, c.Relation)
		if rel, ok := d.field(c.Relation); ok && rel.calc().Target == d.selfID && d.selfID != "" {
			out = append(out, c.Field) // related rows of this same base: reading one of its own computed fields
		}
	}
	return out
}

// computeRow evaluates the derived fields of one row and returns the new calc map (autoNumber and other stored calc
// entries are kept).
func (e *engine) computeRow(b *Base, r *rowRec) (map[string]json.RawMessage, error) {
	next := map[string]json.RawMessage{}
	for k, v := range r.Calc {
		if f, ok := b.Doc.Fields[k]; ok && f.derived() && !f.Deleted {
			continue // recomputed below
		}
		if f, ok := b.Doc.Fields[k]; ok && f.Deleted {
			continue // a tombstoned field keeps no computed cell
		}
		next[k] = v
	}
	order := e.order(b)
	cyc := e.cycles[b.ID]
	vals := map[string]formula.Value{}
	for _, id := range order {
		f, _ := b.Doc.field(id)
		var v formula.Value
		switch {
		case cyc[id]:
			v = formula.Errf("#CYCLE: this field depends on itself")
		case f.Type == TypeFormula:
			if expr := e.info(b, f).cfg.Expression; strings.TrimSpace(expr) == "" {
				v = formula.Null
			} else {
				v = e.run(b, e.compile(b, expr), &r.Row, vals)
			}
		case f.Type == TypeLookup || f.Type == TypeRollup:
			var err error
			v, err = e.evalRelated(b, f, &r.Row, vals)
			if err != nil {
				return nil, err
			}
		case f.isReverse():
			var err error
			v, err = e.reverseIDs(b, f, r.ID)
			if err != nil {
				return nil, err
			}
		}
		vals[id] = v
		raw, err := json.Marshal(v.JSON())
		if err != nil {
			return nil, fmt.Errorf("encode %s of row %s: %w", id, r.ID, err)
		}
		if !(v.K == formula.KNull) {
			next[id] = raw
		}
	}
	return next, nil
}

// recompute recomputes the calc of the given rows of a base and returns the ids whose calc changed and the computed
// fields that changed in any of them. Rows that do not exist or are trashed are skipped.
func (e *engine) recompute(b *Base, ids []string) ([]string, map[string]bool, error) {
	fields := map[string]bool{}
	if len(e.order(b)) == 0 {
		return nil, fields, nil
	}
	rows, err := e.load(b, ids)
	if err != nil {
		return nil, nil, err
	}
	if err := e.prepare(b, rows); err != nil {
		return nil, nil, err
	}
	var changed []string
	for _, id := range ids {
		r := rows[id]
		if r == nil || !r.live() {
			continue
		}
		next, err := e.computeRow(b, r)
		if err != nil {
			return nil, nil, err
		}
		if sameCalc(r.Calc, next) {
			continue
		}
		diffCalc(r.Calc, next, fields)
		encoded, err := json.Marshal(next)
		if err != nil {
			return nil, nil, err
		}
		if _, err := e.tx.DB().NewQuery("UPDATE base_rows SET calc = {:calc}, updated = {:stamp} WHERE id = {:id} AND base = {:base}").
			Bind(dbx.Params{"calc": string(encoded), "stamp": e.stamp, "id": id, "base": b.ID}).Execute(); err != nil {
			return nil, nil, fmt.Errorf("write the computed cells of row %s: %w", id, err)
		}
		r.Calc = next
		r.Updated = e.stamp
		e.touched[b.ID] = true
		changed = append(changed, id)
	}
	return changed, fields, nil
}

// diffCalc adds the keys whose value differs between two calc maps.
func diffCalc(a, b map[string]json.RawMessage, into map[string]bool) {
	for k, v := range a {
		if w, ok := b[k]; !ok || !bytes.Equal(bytes.TrimSpace(v), bytes.TrimSpace(w)) {
			into[k] = true
		}
	}
	for k := range b {
		if _, ok := a[k]; !ok {
			into[k] = true
		}
	}
}

func sameCalc(a, b map[string]json.RawMessage) bool {
	if len(a) != len(b) {
		return false
	}
	for k, v := range a {
		w, ok := b[k]
		if !ok || !bytes.Equal(bytes.TrimSpace(v), bytes.TrimSpace(w)) {
			return false
		}
	}
	return true
}

func dedupe(ids []string) []string {
	seen := map[string]bool{}
	out := ids[:0:0]
	for _, id := range ids {
		if !seen[id] {
			seen[id] = true
			out = append(out, id)
		}
	}
	return out
}
