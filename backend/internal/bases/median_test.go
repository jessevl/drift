// @file median_test.go
// @description Tests of the median aggregate: odd and even counts, empty groups, exploded multi-select groups, no grouping, and the shape of its query plan.
package bases_test

import (
	"strings"
	"testing"

	"drift/internal/bases"
	"drift/internal/testutil"
)

func TestAggregateMedian(t *testing.T) {
	w := newWorld(t)
	w.seed() // f_qty: Apple 5 (todo), banana 3 (doing), Cherry none (done), date 3 (no status), Elder 9 (todo)
	med := []bases.Measure{{Agg: "median", Field: "f_qty"}, {Agg: "sum", Field: "f_qty"}}

	res, err := bases.Aggregate(w.s.App, w.base0(), w.user.Id, bases.AggregateRequest{GroupBy: []bases.GroupSpec{{Field: "f_stat"}}, Measure: med})
	if err != nil {
		t.Fatal(err)
	}
	got := map[string][]float64{}
	for _, g := range res.Groups {
		key := "<empty>"
		if s, ok := g.Key[0].(string); ok {
			key = s
		}
		got[key] = g.Values
	}
	want := map[string][]float64{"o_todo": {7, 14}, "o_doing": {3, 3}, "o_done": {0, 0}, "<empty>": {3, 3}}
	for k, v := range want {
		if len(got[k]) != 2 || got[k][0] != v[0] || got[k][1] != v[1] {
			t.Errorf("group %s = %v, want %v", k, got[k], v)
		}
	}

	// Two medians and a sum take the join path; a median with a count takes the one-pass path. Both agree.
	paths := []struct {
		ms     []bases.Measure
		median []int // indexes of the median values
	}{
		{[]bases.Measure{{Agg: "median", Field: "f_qty"}, {Agg: "median", Field: "f_qty"}, {Agg: "sum", Field: "f_qty"}}, []int{0, 1}},
		{[]bases.Measure{{Agg: "count"}, {Agg: "median", Field: "f_qty"}}, []int{1}},
	}
	for _, p := range paths {
		res, err = bases.Aggregate(w.s.App, w.base0(), w.user.Id, bases.AggregateRequest{GroupBy: []bases.GroupSpec{{Field: "f_stat"}}, Measure: p.ms})
		if err != nil {
			t.Fatal(err)
		}
		for _, g := range res.Groups {
			if s, ok := g.Key[0].(string); ok && s == "o_todo" {
				if g.Count != 2 {
					t.Errorf("count = %d", g.Count)
				}
				for _, i := range p.median {
					if g.Values[i] != 7 {
						t.Errorf("median %d = %v", i, g.Values[i])
					}
				}
			}
		}
	}

	// A list field explodes into one group per element; the median follows the exploded rows.
	res, err = bases.Aggregate(w.s.App, w.base0(), w.user.Id, bases.AggregateRequest{GroupBy: []bases.GroupSpec{{Field: "f_tags"}}, Measure: med[:1]})
	if err != nil {
		t.Fatal(err)
	}
	tags := map[string]float64{}
	for _, g := range res.Groups {
		if k, ok := g.Key[0].(string); ok {
			tags[k] = g.Values[0]
		}
	}
	if tags["t_a"] != 4 || tags["t_b"] != 6 || tags["t_c"] != 6 {
		t.Errorf("tag medians = %v", tags)
	}

	// No grouping: the values 3, 3, 5, 9 have a median of 4. A filter narrows the rows first.
	res, err = bases.Aggregate(w.s.App, w.base0(), w.user.Id, bases.AggregateRequest{Measure: med[:1]})
	if err != nil || len(res.Groups) != 1 || res.Groups[0].Values[0] != 4 {
		t.Fatalf("total median = %+v, %v", res, err)
	}
	res, _ = bases.Aggregate(w.s.App, w.base0(), w.user.Id, bases.AggregateRequest{Filter: &bases.Filter{Field: "f_done", Op: "checked"}, Measure: med[:1]})
	if len(res.Groups) != 1 || res.Groups[0].Values[0] != 3 {
		t.Errorf("filtered median = %+v", res.Groups)
	}
	if _, err := bases.Aggregate(w.s.App, w.base0(), w.user.Id, bases.AggregateRequest{Measure: []bases.Measure{{Agg: "median", Field: "f_name"}}}); err == nil {
		t.Error("median of a text field was accepted")
	}
}

// The median's grouping statement only counts each group's numbers: no window over a sort of every row, no subquery
// per group, one read of the rows. The middle values come from a seek per group (with a chart index) or one pass.
func TestAggregateMedianPlan(t *testing.T) {
	w := newWorld(t)
	w.seed()
	req := bases.AggregateRequest{GroupBy: []bases.GroupSpec{{Field: "f_stat"}}, Measure: []bases.Measure{{Agg: "median", Field: "f_qty"}}}
	sql, params, err := bases.AggregateSQL(w.s.App, w.base0(), w.user.Id, req)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(sql, "OVER") {
		t.Errorf("the median still numbers every row with a window: %s", sql)
	}
	plan := testutil.ExplainPlan(t, w.s.App, sql, params)
	if strings.Contains(plan, "CORRELATED") {
		t.Errorf("the median runs a correlated subquery per group:\n%s", plan)
	}
	if n := strings.Count(plan, "base_rows"); n != 1 {
		t.Errorf("the rows should be read once, got %d:\n%s", n, plan)
	}
}

// With a chart index that orders the field inside each group, a group's median is one seek into its index range.
func TestMedianSeekPlan(t *testing.T) {
	w := newWorld(t)
	w.seed()
	for _, groups := range [][]bases.GroupSpec{{{Field: "f_stat"}}, {{Field: "f_due", Bucket: "month"}, {Field: "f_stat"}}} {
		req := bases.AggregateRequest{GroupBy: groups, Measure: []bases.Measure{{Agg: "median", Field: "f_qty"}, {Agg: "sum", Field: "f_qty"}}}
		if err := bases.EnsureChartIndexFor(w.s.App, w.base.Id, req.GroupBy, req.Measure); err != nil {
			t.Fatal(err)
		}
		key := []any{"o_todo"}
		if len(groups) == 2 {
			key = []any{"2026-03", "o_todo"}
		}
		sql, params, seeks := bases.MedianSeekSQLForTest(w.s.App, w.base0(), req, key)
		if !seeks {
			t.Fatalf("%v: no chart index serves the median", groups)
		}
		plan := testutil.ExplainPlan(t, w.s.App, sql, params)
		if !strings.Contains(plan, "SEARCH r USING") || !strings.Contains(plan, "idx_br_"+w.base.Id+"_c") {
			t.Errorf("%v: the seek does not search the chart index:\n%s", groups, plan)
		}
		if strings.Contains(plan, "TEMP B-TREE") {
			t.Errorf("%v: the seek sorts:\n%s", groups, plan)
		}
	}
}
