// @file calcprog.go
// @description What a recompute pass prepares once instead of per row: formula expressions parsed once per pass with their `{Field}` references resolved to fields, field configurations read once, the base's time zone, and, for each chunk of rows, the reverse links and the related rows the computed fields read (one query per chunk and relation instead of one per row). Also how a formula reads the fields of related rows (`{Orders}.Amount`).
// Used by: calc (the recompute engine), calcrollup.
package bases

import (
	"fmt"
	"strings"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/bases/formula"
)

// program is an expression compiled for one base in one pass: its syntax tree and its references resolved to fields.
type program struct {
	node formula.Node
	err  error
	refs map[string]*fieldInfo
}

// info returns a field of a base with its configuration read once per pass.
func (e *engine) info(b *Base, f FieldDef) *fieldInfo {
	key := b.ID + "/" + f.ID
	if i, ok := e.infos[key]; ok {
		return i
	}
	i := infoOf(f)
	e.infos[key] = i
	return i
}

// compile parses an expression of a base once per pass and resolves its references (ids or names) to fields.
func (e *engine) compile(b *Base, expr string) *program {
	key := b.ID + "\x00" + expr
	if p, ok := e.progs[key]; ok {
		return p
	}
	n, err := formula.ParseCached(expr)
	p := &program{node: n, err: err, refs: map[string]*fieldInfo{}}
	if err == nil {
		for _, ref := range formula.Refs(n) {
			if t, ok := b.Doc.refTarget(ref); ok {
				p.refs[ref] = e.info(b, t)
			}
		}
	}
	e.progs[key] = p
	return p
}

// run evaluates a compiled expression on a row of its base. vals holds the values computed for the row so far.
func (e *engine) run(b *Base, p *program, r *Row, vals map[string]formula.Value) formula.Value {
	if p.err != nil {
		return formula.Errf("#SYNTAX: " + p.err.Error())
	}
	env := &formula.Env{Now: e.now, Loc: e.loc(b), Member: e.member, Ref: func(ref string) (formula.Value, bool) {
		t, ok := p.refs[ref]
		if !ok {
			return formula.Null, false
		}
		return t.valueIn(r, vals, b.ID), true
	}}
	return formula.Eval(p.node, env)
}

// loc is the base's time zone (doc.timeZone), the day today() returns; UTC when unset or unknown.
func (e *engine) loc(b *Base) *time.Location {
	if l, ok := e.locs[b.ID]; ok {
		return l
	}
	l := time.UTC
	if b.Doc.TimeZone != "" {
		if z, err := time.LoadLocation(b.Doc.TimeZone); err == nil {
			l = z
		}
	}
	e.locs[b.ID] = l
	return l
}

// fieldNamed finds a live field of a base by id or name (ignoring case), cached per pass.
func (e *engine) fieldNamed(b *Base, name string) (*fieldInfo, bool) {
	key := b.ID + "\x00" + name
	if i, ok := e.named[key]; ok {
		return i, i != nil
	}
	var out *fieldInfo
	if f, ok := b.Doc.refTarget(name); ok {
		out = e.info(b, f)
	}
	e.named[key] = out
	return out, out != nil
}

// member reads a field of a related row for a formula (`o.Amount`). The rows were loaded for the chunk; a row of a
// further hop is loaded on demand and cached.
func (e *engine) member(row formula.Value, name string) (formula.Value, bool) {
	tb, err := e.base(row.Base)
	if err != nil || tb == nil {
		return formula.Errf("#REF: the related base is not available"), true
	}
	f, ok := e.fieldNamed(tb, name)
	if !ok {
		return formula.Null, false
	}
	rows, err := e.load(tb, []string{row.S})
	if err != nil {
		return formula.Errf(fmt.Sprintf("#ERROR: %v", err)), true
	}
	tr := rows[row.S]
	if tr == nil || !tr.live() {
		return formula.Null, true
	}
	return f.valueIn(&tr.Row, nil, tb.ID), true
}

// prepare loads, for the rows of a chunk, what their computed fields read: the reverse links of every reverse
// relation (one query per field) and the rows the relations point at (one load per related base).
func (e *engine) prepare(b *Base, rows map[string]*rowRec) error {
	ids := make([]string, 0, len(rows))
	for id, r := range rows {
		if r != nil && r.live() {
			ids = append(ids, id)
		}
	}
	if len(ids) == 0 {
		return nil
	}
	read := map[string]bool{} // relation fields a computed field reads
	for _, id := range e.order(b) {
		f, _ := b.Doc.field(id)
		c := e.info(b, f).cfg
		switch f.Type {
		case TypeLookup, TypeRollup:
			read[c.Relation] = true
		case TypeFormula:
			for _, t := range e.compile(b, c.Expression).refs {
				if t.Type == TypeRelation {
					read[t.ID] = true
				}
			}
		}
		if f.isReverse() {
			if err := e.loadReverse(b, f, ids); err != nil {
				return err
			}
		}
	}
	byBase := map[string][]string{}
	for relID := range read {
		rel, ok := b.Doc.field(relID)
		if !ok || rel.Type != TypeRelation {
			continue
		}
		info := e.info(b, rel)
		target := info.relatedBase(b.ID)
		for _, id := range ids {
			r := &rows[id].Row
			if info.reverse {
				byBase[target] = append(byBase[target], e.reverse[b.ID+"/"+rel.ID][id]...)
			} else {
				byBase[target] = append(byBase[target], relationIDs(rel, r)...)
			}
		}
	}
	for target, list := range byBase {
		tb, err := e.base(target)
		if err != nil {
			return err
		}
		if tb == nil {
			continue
		}
		if _, err := e.load(tb, dedupe(list)); err != nil {
			return err
		}
	}
	return nil
}

// loadReverse reads the rows that link to each of the rows through the forward field a reverse field mirrors, in the
// forward base's row order, at most 5,000 per row.
func (e *engine) loadReverse(b *Base, f FieldDef, ids []string) error {
	c := e.info(b, f).cfg
	key := b.ID + "/" + f.ID
	got := e.reverse[key]
	if got == nil {
		got = map[string][]string{}
		e.reverse[key] = got
	}
	var todo []string
	for _, id := range ids {
		if _, ok := got[id]; !ok {
			todo = append(todo, id)
			got[id] = nil
		}
	}
	for start := 0; start < len(todo); start += maxLoadIDsChunk {
		end := min(start+maxLoadIDsChunk, len(todo))
		params := dbx.Params{"b": c.Target, "f": c.ReverseOf}
		marks := make([]string, 0, end-start)
		for i, id := range todo[start:end] {
			k := fmt.Sprintf("t%d", i)
			params[k] = id
			marks = append(marks, "{:"+k+"}")
		}
		var links []struct {
			Target string `db:"target"`
			Source string `db:"source"`
		}
		err := e.tx.DB().NewQuery(reverseLinksSQL(strings.Join(marks, ","))).Bind(params).All(&links)
		if err != nil {
			return fmt.Errorf("read the reverse links of %s: %w", f.ID, err)
		}
		for _, l := range links {
			if len(got[l.Target]) < 5000 {
				got[l.Target] = append(got[l.Target], l.Source)
			}
		}
	}
	return nil
}

// reverseLinksSQL reads the live rows linking to a chunk of rows through one forward field ({:b}, {:f}, and the
// bound target marks); idx_base_links_target finds the links of each target.
func reverseLinksSQL(marks string) string {
	return "SELECT l.target AS target, l.source AS source FROM base_links l JOIN base_rows r ON r.id = l.source AND r.base = l.base " +
		"WHERE l.base = {:b} AND l.field = {:f} AND l.kind = 'r' AND r.deleted = '' AND l.target IN (" + marks + ") ORDER BY l.target, r.`order`, r.id"
}

// reverseIDs lists the live rows that link to this row through the forward field the reverse field mirrors.
func (e *engine) reverseIDs(b *Base, f FieldDef, rowID string) (formula.Value, error) {
	if err := e.loadReverse(b, f, []string{rowID}); err != nil {
		return formula.Null, err
	}
	ids := e.reverse[b.ID+"/"+f.ID][rowID]
	target := e.info(b, f).relatedBase(b.ID)
	items := make([]formula.Value, len(ids))
	for i, id := range ids {
		items[i] = formula.Row(target, id)
	}
	return formula.List(items), nil
}
