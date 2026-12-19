// @file calcdeps.go
// @description Which rows a change reaches: propagation of a write through relations, level by level, following only the fields that changed into the lookups and rollups that read them.
// Used by: calc (the engine), batch (recalc after a write), RecalcAll.
//
// A row of base B depends on a row of base A when one of B's relation fields links to it. It needs recomputing only
// when a lookup or rollup of B over that relation reads a field of A that changed: a cell the write set, a computed
// cell of A whose value moved, or anything when rows were created, deleted, restored, moved or relinked (a count over
// the relation changes then). A formula that reads A's rows through the relation, or a rollup with a condition, reads
// any field of them. Bases with nothing to compute are dropped before the inline limit is counted, so a big
// base of plain rows that links to the changed row never sends the write to a background job.
package bases

import (
	"fmt"
	"sort"
	"strings"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/bases/formula"
)

// changeSet is what changed in one base at one level: the rows, and the fields (all of them when all is set).
type changeSet struct {
	ids    []string
	fields map[string]bool
	all    bool
}

// propagate recomputes the starting rows and then, level by level, the rows that read rows that changed.
// `start` maps base ids to row ids that changed (their own calc is recomputed too); e.written says which data fields.
func (e *engine) propagate(start map[string][]string) error {
	frontier := start
	seen := map[rowKey]int{}
	for depth := 0; depth < maxCalcDepth && len(frontier) > 0; depth++ {
		changes := map[string]*changeSet{}
		for _, baseID := range e.frontierOrder(frontier) {
			ids := frontier[baseID]
			b, err := e.base(baseID)
			if err != nil {
				return err
			}
			if b == nil {
				continue
			}
			var todo []string
			for _, id := range ids {
				k := rowKey{baseID, id}
				if seen[k] >= 2 {
					continue
				}
				seen[k]++
				todo = append(todo, id)
			}
			changed, fields, err := e.recompute(b, todo)
			if err != nil {
				return err
			}
			cs := &changeSet{ids: changed, fields: fields}
			if depth == 0 {
				written, known := e.written[baseID]
				switch {
				case !known:
					cs.ids, cs.all = ids, true // the rows themselves changed in any way
				case len(written) > 0:
					cs.ids = ids
					for f := range written {
						cs.fields[f] = true
					}
					for id, f := range b.Doc.Fields { // every write moves the "last edited" columns
						if f.Type == TypeLastEditedTime || f.Type == TypeLastEditedBy {
							cs.fields[id] = true
						}
					}
				}
			}
			if len(cs.ids) > 0 {
				changes[baseID] = cs
			}
		}
		if len(changes) == 0 {
			return nil
		}
		deps, err := e.dependents(changes)
		if err != nil {
			return err
		}
		total := 0
		for _, list := range deps {
			total += len(list)
		}
		if total > InlineDependents {
			for baseID := range deps {
				e.jobs[baseID] = true
			}
			return nil
		}
		frontier = map[string][]string{}
		for baseID, list := range deps {
			frontier[baseID] = dedupe(list)
		}
	}
	// Rows still waiting at the depth limit are not dropped: their bases get a full recompute job.
	for baseID := range frontier {
		e.jobs[baseID] = true
	}
	return nil
}

// relationReaders lists, for one relation field of a base, the fields of the related rows its lookups and rollups
// read, and whether a count over it reads only which rows are linked and live. A formula that reads the relation
// (`{Orders}.Amount` names a field at run time) or a rollup with a condition reads any field: the key anyField says so.
func relationReaders(b *Base, relation string) (fields map[string]bool, count bool) {
	fields = map[string]bool{}
	for _, id := range b.Doc.fieldIDs() {
		f, ok := b.Doc.field(id)
		if !ok {
			continue
		}
		c := f.calc()
		switch {
		case f.Type == TypeFormula:
			if n, err := formula.ParseCached(c.Expression); err == nil {
				for _, ref := range formula.Refs(n) {
					if t, ok := b.Doc.refTarget(ref); ok && t.ID == relation {
						fields[anyField] = true
					}
				}
			}
			continue
		case f.Type != TypeLookup && f.Type != TypeRollup:
			continue
		}
		if c.Relation != relation {
			continue
		}
		switch {
		case f.Type == TypeRollup && strings.TrimSpace(c.Where) != "":
			fields[anyField] = true
		case f.Type == TypeRollup && (c.Agg == "" || c.Agg == "count"):
			count = true
		default:
			fields[c.Field] = true
		}
	}
	return fields, count
}

// anyField marks readers that may read any field of the related rows.
const anyField = "\x00any"

// dependents lists the rows (of any base with computed fields) whose relation cells point at changed rows and whose
// lookups or rollups over that relation read a field that changed.
func (e *engine) dependents(changes map[string]*changeSet) (map[string][]string, error) {
	out := map[string][]string{}
	type relKey struct{ base, field string }
	readers := map[relKey]map[string]bool{}
	for _, cs := range changes {
		for start := 0; start < len(cs.ids); start += maxLoadIDsChunk {
			end := min(start+maxLoadIDsChunk, len(cs.ids))
			params := dbx.Params{}
			marks := make([]string, 0, end-start)
			for i, id := range cs.ids[start:end] {
				k := fmt.Sprintf("t%d", i)
				params[k] = id
				marks = append(marks, "{:"+k+"}")
			}
			var rows []struct {
				Base   string `db:"base"`
				Field  string `db:"field"`
				Source string `db:"source"`
			}
			q := "SELECT DISTINCT l.base AS base, l.field AS field, l.source AS source FROM base_links l JOIN base_rows r ON r.id = l.source AND r.base = l.base WHERE l.kind = 'r' AND r.deleted = '' AND l.target IN (" + strings.Join(marks, ",") + ")"
			if err := e.tx.DB().NewQuery(q).Bind(params).All(&rows); err != nil {
				return nil, fmt.Errorf("find rows linked to changed rows: %w", err)
			}
			for _, r := range rows {
				b, err := e.base(r.Base)
				if err != nil {
					return nil, err
				}
				if b == nil || len(e.order(b)) == 0 {
					continue // nothing computed there: nothing to refresh
				}
				key := relKey{r.Base, r.Field}
				read, ok := readers[key]
				if !ok {
					fields, count := relationReaders(b, r.Field)
					read = fields
					if count {
						read["\x00count"] = true
					}
					readers[key] = read
				}
				if !reads(read, cs) {
					continue
				}
				out[r.Base] = append(out[r.Base], r.Source)
			}
		}
	}
	for base, list := range out {
		out[base] = dedupe(list)
	}
	return out, nil
}

// reads reports whether lookups and rollups that read these fields see a change.
func reads(read map[string]bool, cs *changeSet) bool {
	if cs.all {
		return len(read) > 0
	}
	if read[anyField] && len(cs.fields) > 0 {
		return true
	}
	for f := range read {
		if cs.fields[f] {
			return true
		}
	}
	return false
}

// frontierOrder is the order a level's bases are recomputed in. The bases whose own cells were written come first and
// the bases a relation only reaches (their reverse links and rollups) after them, so a formula that reads a related
// row's computed cell (`{Orders}.sumIf(o => o.Tax)`) sees it already recomputed in this pass: links are followed from
// the changed rows outward only, so nothing would revisit it. Ties go by id, so a pass is deterministic.
func (e *engine) frontierOrder(frontier map[string][]string) []string {
	ids := make([]string, 0, len(frontier))
	for id := range frontier {
		ids = append(ids, id)
	}
	reachedOnly := func(id string) bool {
		w, known := e.written[id]
		return known && len(w) == 0
	}
	sort.Slice(ids, func(i, j int) bool {
		if a, b := reachedOnly(ids[i]), reachedOnly(ids[j]); a != b {
			return b
		}
		return ids[i] < ids[j]
	})
	return ids
}
