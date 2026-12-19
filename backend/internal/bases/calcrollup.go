// @file calcrollup.go
// @description Lookups and rollups: the values of a field across the related rows, and their aggregate. A rollup can carry a condition (`config.where`, a formula over the related rows' fields) so it counts or sums only the rows where it holds. Rollups convert values the way formula functions do: sum, average, min, max, median and range read numbers as sum() does (a numeric text counts, other text is an error) and earliest and latest read dates as min() and max() do.
// Used by: calc (the recompute engine). Mirrored for offline bases by frontend/src/items/bases/formula/related.ts; shared/formula-vectors.json holds the rollup cases both sides pass.
package bases

import (
	"math"
	"sort"
	"strings"
	"time"

	"drift/internal/bases/formula"
)

// evalRelated computes a lookup (the related rows' values) or a rollup (an aggregate of them).
func (e *engine) evalRelated(b *Base, f FieldDef, r *Row, vals map[string]formula.Value) (formula.Value, error) {
	c := e.info(b, f).cfg
	rel, ok := b.Doc.field(c.Relation)
	if !ok || rel.Type != TypeRelation {
		return formula.Errf("#REF: the relation field is missing"), nil
	}
	relInfo := e.info(b, rel)
	targetID := relInfo.relatedBase(b.ID)
	var ids []string
	if v, ok := vals[rel.ID]; ok && relInfo.reverse {
		for _, item := range v.L {
			ids = append(ids, item.S)
		}
	} else {
		ids = relationIDs(rel, r)
	}
	tb := b
	if targetID != b.ID {
		var err error
		tb, err = e.base(targetID)
		if err != nil {
			return formula.Null, err
		}
		if tb == nil {
			return formula.Errf("#REF: the related base is not available"), nil
		}
	}
	tf, ok := tb.Doc.field(c.Field)
	if !ok && !(f.Type == TypeRollup && (c.Agg == "count" || c.Agg == "")) {
		return formula.Errf("#REF: the related field is missing"), nil
	}
	var where *program
	if f.Type == TypeRollup && strings.TrimSpace(c.Where) != "" {
		where = e.compile(tb, c.Where)
	}
	related, err := e.load(tb, ids)
	if err != nil {
		return formula.Null, err
	}
	var tinfo *fieldInfo
	if ok {
		tinfo = e.info(tb, tf)
	}
	var values []formula.Value
	liveRows := 0
	for _, id := range ids {
		tr := related[id]
		if tr == nil || !tr.live() {
			continue
		}
		if where != nil {
			hold := e.run(tb, where, &tr.Row, nil)
			if hold.IsErr() {
				return hold, nil
			}
			if !hold.Truthy() {
				continue
			}
		}
		liveRows++
		if tinfo == nil {
			continue
		}
		v := tinfo.valueIn(&tr.Row, nil, tb.ID)
		if v.K == formula.KList {
			values = append(values, v.L...)
		} else {
			values = append(values, v)
		}
	}
	if f.Type == TypeLookup {
		return formula.List(values), nil
	}
	return rollup(c.Agg, values, liveRows), nil
}

// rollup aggregates the related values. `rows` is the number of live related rows (what "count" reports).
func rollup(agg string, values []formula.Value, rows int) formula.Value {
	var filled []formula.Value
	for _, v := range values {
		if !v.IsEmpty() {
			filled = append(filled, v)
		}
	}
	switch agg {
	case "", "count":
		return formula.Num(float64(rows))
	case "countValues":
		return formula.Num(float64(len(filled)))
	case "countUnique":
		seen := make(map[string]bool, len(filled))
		for _, v := range filled {
			seen[formula.ValueKey(v)] = true
		}
		return formula.Num(float64(len(seen)))
	case "sum", "average", "min", "max", "range", "median":
		nums := make([]float64, 0, len(filled))
		for _, v := range filled {
			n, e := v.ToNum()
			if e.IsErr() {
				return e
			}
			nums = append(nums, n)
		}
		return numericRollup(agg, nums)
	case "percentChecked":
		if len(values) == 0 {
			return formula.Null
		}
		checked := 0
		for _, v := range values {
			if v.K == formula.KBool && v.B {
				checked++
			}
		}
		return formula.Num(100 * float64(checked) / float64(len(values)))
	case "percentEmpty":
		if len(values) == 0 {
			return formula.Null
		}
		return formula.Num(100 * float64(len(values)-len(filled)) / float64(len(values)))
	case "earliest", "latest":
		var best formula.Value
		var bestT time.Time
		found := false
		for _, v := range filled {
			t, ok := formula.DateTime(v)
			if !ok {
				continue // a value that is not a date has no place in time
			}
			if !found || (agg == "earliest" && t.Before(bestT)) || (agg == "latest" && t.After(bestT)) {
				best, bestT, found = formula.Date(v.S), t, true
			}
		}
		if !found {
			return formula.Null
		}
		return best
	case "join":
		parts := make([]string, 0, len(filled))
		for _, v := range filled {
			s, _ := v.ToStr()
			parts = append(parts, s)
		}
		return formula.Str(strings.Join(parts, ", "))
	}
	return formula.Errf("#REF: unknown rollup " + agg)
}

func numericRollup(agg string, nums []float64) formula.Value {
	if agg == "sum" {
		t := 0.0
		for _, n := range nums {
			t += n
		}
		return formula.Num(t)
	}
	if len(nums) == 0 {
		return formula.Null
	}
	switch agg {
	case "average":
		t := 0.0
		for _, n := range nums {
			t += n
		}
		return formula.Num(t / float64(len(nums)))
	case "median":
		s := append([]float64(nil), nums...)
		sort.Float64s(s)
		mid := len(s) / 2
		if len(s)%2 == 1 {
			return formula.Num(s[mid])
		}
		return formula.Num((s[mid-1] + s[mid]) / 2)
	}
	lo, hi := nums[0], nums[0]
	for _, n := range nums {
		lo, hi = math.Min(lo, n), math.Max(hi, n)
	}
	switch agg {
	case "min":
		return formula.Num(lo)
	case "max":
		return formula.Num(hi)
	}
	return formula.Num(hi - lo)
}
