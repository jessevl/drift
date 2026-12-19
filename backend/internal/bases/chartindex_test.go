// @file chartindex_test.go
// @description Tests of the chart index of a median chart: the same answers with and without it, a plan that reads the index in order without a sort, the job after the third use, and a hostile target.
package bases_test

import (
	"fmt"
	"strings"
	"testing"

	"drift/internal/bases"
	"drift/internal/jobs"
	"drift/internal/testutil"
)

func medianByGroup(t *testing.T, w *world, req bases.AggregateRequest) map[string][2]float64 {
	t.Helper()
	res, err := bases.Aggregate(w.s.App, w.base0(), w.user.Id, req)
	if err != nil {
		t.Fatal(err)
	}
	out := map[string][2]float64{}
	for _, g := range res.Groups {
		out[fmt.Sprint(g.Key...)] = [2]float64{float64(g.Count), g.Values[0]}
	}
	return out
}

func TestChartIndexGivesTheSameMediansAndReadsInOrder(t *testing.T) {
	w := newWorld(t)
	w.seed() // f_qty: Apple 5 (todo), banana 3 (doing), Cherry none (done), date 3 (no status), Elder 9 (todo)
	requests := map[string]bases.AggregateRequest{
		"one key":                 {GroupBy: []bases.GroupSpec{{Field: "f_stat"}}, Measure: []bases.Measure{{Agg: "median", Field: "f_qty"}}},
		"two keys, a date bucket": {GroupBy: []bases.GroupSpec{{Field: "f_due", Bucket: "month"}, {Field: "f_stat"}}, Measure: []bases.Measure{{Agg: "median", Field: "f_qty"}, {Agg: "count"}}},
	}
	before := map[string]map[string][2]float64{}
	for name, req := range requests {
		before[name] = medianByGroup(t, w, req)
	}
	if before["one key"]["o_todo"][1] != 7 || before["one key"]["o_done"][1] != 0 {
		t.Fatalf("medians without the index: %v", before["one key"])
	}

	for _, req := range requests {
		var field string
		for _, m := range req.Measure {
			if m.Agg == "median" {
				field = m.Field
			}
		}
		if err := bases.EnsureChartIndex(w.s.App, w.base.Id, req.GroupBy, field); err != nil {
			t.Fatal(err)
		}
	}
	for name, req := range requests {
		after := medianByGroup(t, w, req)
		if fmt.Sprint(after) != fmt.Sprint(before[name]) {
			t.Errorf("%s: with the chart index %v, without %v", name, after, before[name])
		}
		sql, params, err := bases.AggregateSQL(w.s.App, w.base0(), w.user.Id, req)
		if err != nil {
			t.Fatal(err)
		}
		plan := testutil.ExplainPlan(t, w.s.App, sql, params)
		if !strings.Contains(plan, "USING INDEX idx_br_"+w.base.Id+"_c") && !strings.Contains(plan, "USING COVERING INDEX idx_br_"+w.base.Id+"_c") {
			t.Errorf("%s: the median ignores the chart index:\n%s", name, plan)
		}
		if name == "one key" && strings.Contains(plan, "TEMP B-TREE FOR ORDER BY") {
			t.Errorf("the one-key median still sorts the rows:\n%s", plan)
		}
	}
	var n int
	_ = w.s.App.DB().NewQuery("SELECT COUNT(*) FROM sqlite_master WHERE name LIKE 'idx_br_%'").Row(&n)
	if n != 2 {
		t.Errorf("chart indexes = %d", n)
	}
}

// pendingChartJobs are the queued jobs whose target is a chart index (the group field's own index is queued too).
func pendingChartJobs(t *testing.T, w *world) []string {
	t.Helper()
	var out []string
	for _, target := range pendingIndexJobs(t, w) {
		if strings.Contains(target, ":~") {
			out = append(out, target)
		}
	}
	return out
}

func TestChartIndexIsQueuedOnTheThirdMedianAndRefusesHostileTargets(t *testing.T) {
	w := newWorld(t)
	w.seed()
	jobs.New(w.s.App, 1)
	big := w.base0()
	big.RowCount = 10_000
	req := bases.AggregateRequest{GroupBy: []bases.GroupSpec{{Field: "f_stat"}}, Measure: []bases.Measure{{Agg: "median", Field: "f_qty"}}}
	for i := 0; i < 2; i++ {
		if _, err := bases.Aggregate(w.s.App, big, w.user.Id, req); err != nil {
			t.Fatal(err)
		}
	}
	if got := pendingChartJobs(t, w); len(got) != 0 {
		t.Fatalf("queued after two charts: %v", got)
	}
	if _, err := bases.Aggregate(w.s.App, big, w.user.Id, req); err != nil {
		t.Fatal(err)
	}
	if got := pendingChartJobs(t, w); len(got) != 1 || got[0] != w.base.Id+":~f_stat>f_qty" {
		t.Fatalf("queued after three charts: %v", got)
	}
	if err := bases.CreateHotIndexForTest(w.s.App, w.base.Id+":~f_stat>f_qty"); err != nil {
		t.Fatal(err)
	}
	for _, bad := range []string{"f_stat>f_qty'); DROP TABLE items; --", "f_stat.fortnight>f_qty", ">f_qty", "f_stat", "f_stat,f_stat,f_stat,f_stat>f_qty"} {
		if err := bases.CreateHotIndexForTest(w.s.App, w.base.Id+":~"+bad); err == nil {
			t.Errorf("hostile chart target %q accepted", bad)
		}
	}
	// A field a chart index cannot hold (a list) is skipped quietly.
	if err := bases.CreateHotIndexForTest(w.s.App, w.base.Id+":~f_tags>f_qty"); err != nil {
		t.Errorf("a list field: %v", err)
	}
	var n int
	_ = w.s.App.DB().NewQuery("SELECT COUNT(*) FROM sqlite_master WHERE name LIKE 'idx_br_%'").Row(&n)
	if n != 1 {
		t.Errorf("indexes = %d", n)
	}
}
