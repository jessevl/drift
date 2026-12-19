// @file aggengine_test.go
// @description Tests of the aggregate engine across its paths: the same groups, counts and measures with and without a covering chart index (seek, one pass, grouping plus scan), medians against a reference in Go, covering-index plans for every measure, a chart index made when a chart is saved, and the result cache.
package bases_test

import (
	"encoding/json"
	"fmt"
	"math"
	"math/rand"
	"sort"
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/bases"
	"drift/internal/jobs"
	"drift/internal/testutil"
)

// seedRandom writes n rows with numbers (some fractional, some text, some blank), a status, a date, tags and a
// checkbox, from a fixed seed.
func (w *world) seedRandom(n int) {
	w.t.Helper()
	rng := rand.New(rand.NewSource(11))
	var ops []bases.Op
	for i := 0; i < n; i++ {
		cells := map[string]bases.CellIn{"f_name": cell(fmt.Sprintf("row %d", i), hlc(1, "aa")), "f_done": cell(rng.Intn(2) == 0, hlc(1, "aa"))}
		switch rng.Intn(6) {
		case 0: // blank
		case 1:
			cells["f_qty"] = cell(float64(rng.Intn(1000))/8, hlc(1, "aa"))
		default:
			cells["f_qty"] = cell(rng.Intn(50), hlc(1, "aa"))
		}
		if s := rng.Intn(4); s > 0 {
			cells["f_stat"] = cell([]string{"", "o_todo", "o_doing", "o_done"}[s], hlc(1, "aa"))
		}
		if rng.Intn(5) > 0 {
			cells["f_due"] = cell(fmt.Sprintf("2026-%02d-%02d", 1+rng.Intn(6), 1+rng.Intn(28)), hlc(1, "aa"))
		}
		if rng.Intn(3) > 0 {
			cells["f_tags"] = cell([]string{"t_a", "t_b", "t_c"}[:1+rng.Intn(3)], hlc(1, "aa"))
		}
		ops = append(ops, bases.Op{Op: "create", ID: fmt.Sprintf("r%014d", i), Cells: cells})
	}
	for start := 0; start < len(ops); start += 200 {
		if res := w.apply(ops[start:min(start+200, len(ops))]...); len(res.Rejected) > 0 {
			w.t.Fatalf("rejected: %+v", res.Rejected)
		}
	}
	// A number field holding text (an import that kept it) is skipped by the median.
	if _, err := w.s.App.DB().NewQuery(`UPDATE base_rows SET data = json_set(data, '$."f_qty"', 'n/a') WHERE id IN ('r00000000000003', 'r00000000000004')`).Execute(); err != nil {
		w.t.Fatal(err)
	}
}

// groupsByKey keys the groups of an answer by their key, rounding measures so sums in another order compare equal.
func groupsByKey(res *bases.AggregateResult) map[string]string {
	out := map[string]string{}
	for _, g := range res.Groups {
		vals := make([]string, len(g.Values))
		for i, v := range g.Values {
			vals[i] = fmt.Sprintf("%.6f", math.Round(v*1e6)/1e6)
		}
		out[fmt.Sprint(g.Key...)] = fmt.Sprintf("n=%d %s", g.Count, strings.Join(vals, " "))
	}
	return out
}

func TestAggregatePathsAgree(t *testing.T) {
	w := newWorld(t)
	w.seedRandom(400)
	stat, month := bases.GroupSpec{Field: "f_stat"}, bases.GroupSpec{Field: "f_due", Bucket: "month"}
	median, sum, avg := bases.Measure{Agg: "median", Field: "f_qty"}, bases.Measure{Agg: "sum", Field: "f_qty"}, bases.Measure{Agg: "average", Field: "f_qty"}
	requests := map[string]bases.AggregateRequest{
		"median, no groups":           {Measure: []bases.Measure{median}},
		"median by status":            {GroupBy: []bases.GroupSpec{stat}, Measure: []bases.Measure{median}},
		"count and median by two":     {GroupBy: []bases.GroupSpec{month, stat}, Measure: []bases.Measure{{Agg: "count"}, median}},
		"median and sum by status":    {GroupBy: []bases.GroupSpec{stat}, Measure: []bases.Measure{median, sum}},
		"average by two":              {GroupBy: []bases.GroupSpec{month, stat}, Measure: []bases.Measure{avg}},
		"median by value, descending": {GroupBy: []bases.GroupSpec{month}, Measure: []bases.Measure{median}, Sort: "value", Dir: "desc"},
		"median by tag":               {GroupBy: []bases.GroupSpec{{Field: "f_tags"}}, Measure: []bases.Measure{median}},
		"filtered median":             {GroupBy: []bases.GroupSpec{stat}, Measure: []bases.Measure{median}, Filter: &bases.Filter{Field: "f_qty", Op: ">", Value: json.RawMessage("10")}},
	}
	run := func(req bases.AggregateRequest) *bases.AggregateResult {
		t.Helper()
		res, err := bases.AggregateUncachedForTest(w.s.App, w.base0(), w.user.Id, req)
		if err != nil {
			t.Fatal(err)
		}
		return res
	}
	before := map[string]*bases.AggregateResult{}
	for name, req := range requests {
		before[name] = run(req)
	}

	// The reference: the median of each status's numbers, computed here.
	var rows []struct {
		Stat *string  `db:"stat"`
		Qty  *float64 `db:"qty"`
	}
	if err := w.s.App.DB().NewQuery(`SELECT json_extract(data, '$."f_stat"') AS stat, json_extract(data, '$."f_qty"') AS qty FROM base_rows WHERE base = {:b} AND deleted = '' AND typeof(json_extract(data, '$."f_qty"')) IN ('integer', 'real')`).
		Bind(dbx.Params{"b": w.base.Id}).All(&rows); err != nil {
		t.Fatal(err)
	}
	byStat := map[string][]float64{}
	for _, r := range rows {
		k := "<nil>"
		if r.Stat != nil {
			k = *r.Stat
		}
		byStat[k] = append(byStat[k], *r.Qty)
	}
	for _, g := range before["median by status"].Groups {
		vs := byStat[fmt.Sprint(g.Key...)]
		sort.Float64s(vs)
		want := 0.0
		if len(vs) > 0 {
			want = (vs[(len(vs)-1)/2] + vs[len(vs)/2]) / 2
		}
		if g.Values[0] != want {
			t.Errorf("median of %v = %v, want %v", g.Key, g.Values[0], want)
		}
	}
	months := before["median by value, descending"].Groups
	for i := 1; i < len(months); i++ {
		if months[i].Values[0] > months[i-1].Values[0] {
			t.Errorf("groups not in descending median order: %v", months)
		}
	}

	for name, req := range requests {
		if err := bases.EnsureChartIndexFor(w.s.App, w.base.Id, req.GroupBy, req.Measure); err != nil {
			t.Fatal(err)
		}
		after := run(req)
		if fmt.Sprint(groupsByKey(after)) != fmt.Sprint(groupsByKey(before[name])) || after.Truncated != before[name].Truncated {
			t.Errorf("%s: with the chart index\n%v\nwithout\n%v", name, groupsByKey(after), groupsByKey(before[name]))
		}
	}

	// A limit keeps the first groups in key order, and says that more exist.
	limited := run(bases.AggregateRequest{GroupBy: []bases.GroupSpec{{Field: "f_due", Bucket: "day"}}, Measure: []bases.Measure{median}, Limit: 3})
	if len(limited.Groups) != 3 || !limited.Truncated || compareKeys(limited.Groups[0].Key[0], limited.Groups[1].Key[0]) > 0 {
		t.Errorf("limited groups = %+v", limited)
	}
}

func compareKeys(a, b any) int {
	if a == nil {
		return -1
	}
	if b == nil {
		return 1
	}
	return strings.Compare(fmt.Sprint(a), fmt.Sprint(b))
}

// Every measure of a shape reads its chart index in group order (the index holds every expression; SQLite still fetches
// the row to check the partial index's base and deleted columns): no JSON is parsed and no group sort runs.
func TestCoveringChartIndexPlans(t *testing.T) {
	w := newWorld(t)
	w.seed()
	shapes := []bases.AggregateRequest{
		{GroupBy: []bases.GroupSpec{{Field: "f_stat"}, {Field: "f_done"}}, Measure: []bases.Measure{{Agg: "average", Field: "f_qty"}}},
		{GroupBy: []bases.GroupSpec{{Field: "f_due", Bucket: "month"}, {Field: "f_stat"}}, Measure: []bases.Measure{{Agg: "count"}, {Agg: "sum", Field: "f_qty"}, {Agg: "countUnique", Field: "f_name"}}},
		{GroupBy: []bases.GroupSpec{{Field: "f_stat"}}, Measure: []bases.Measure{{Agg: "percentChecked", Field: "f_done"}, {Agg: "max", Field: "f_qty"}}},
		{Measure: []bases.Measure{{Agg: "sum", Field: "f_qty"}}},
	}
	for _, req := range shapes {
		if err := bases.EnsureChartIndexFor(w.s.App, w.base.Id, req.GroupBy, req.Measure); err != nil {
			t.Fatal(err)
		}
		sql, params, err := bases.AggregateSQL(w.s.App, w.base0(), w.user.Id, req)
		if err != nil {
			t.Fatal(err)
		}
		plan := testutil.ExplainPlan(t, w.s.App, sql, params)
		if !strings.Contains(plan, "USING INDEX idx_br_"+w.base.Id+"_c") && !strings.Contains(plan, "USING COVERING INDEX idx_br_"+w.base.Id+"_c") {
			t.Errorf("%+v does not read its chart index:\n%s", req, plan)
		}
		if strings.Contains(plan, "TEMP B-TREE FOR GROUP BY") {
			t.Errorf("%+v sorts the rows to group them:\n%s", req, plan)
		}
	}
	// A filter on a field the index does not hold needs the rows: the planner chooses, the index is not forced.
	sql, _, err := bases.AggregateSQL(w.s.App, w.base0(), w.user.Id, bases.AggregateRequest{GroupBy: shapes[0].GroupBy, Measure: shapes[0].Measure, Filter: &bases.Filter{Field: "f_name", Op: "contains", Value: json.RawMessage(`"a"`)}})
	if err != nil || strings.Contains(sql, "INDEXED BY") {
		t.Errorf("a filter outside the index still forces it: %s %v", sql, err)
	}
}

func TestSavingAChartQueuesItsIndex(t *testing.T) {
	w := newWorld(t)
	w.seed()
	jobs.New(w.s.App, 1)
	if _, err := w.s.App.DB().NewQuery(`UPDATE items SET meta = json_set(COALESCE(NULLIF(meta, ''), '{}'), '$.rowCount', 20000) WHERE id = {:id}`).Bind(dbx.Params{"id": w.base.Id}).Execute(); err != nil {
		t.Fatal(err)
	}
	rec, err := w.s.App.FindRecordById("items", w.base.Id)
	if err != nil {
		t.Fatal(err)
	}
	doc := rec.GetString("doc")
	chart := `"v_chart":{"id":"v_chart","name":"Chart","type":"chart","config":{"chart":{"type":"bar","x":{"field":"f_due","bucket":"month"},"y":{"agg":"median","field":"f_qty"},"groupBy":{"field":"f_stat"}}}},` +
		`"v_dash":{"id":"v_dash","name":"Dash","type":"dashboard","config":{"blocks":[{"id":"a","kind":"chart","spec":{"type":"bar","x":{"field":"f_stat","bucket":"month"},"y":{"agg":"sum","field":"f_qty"}}}]}},`
	doc = strings.Replace(doc, `"views":{`, `"views":{`+chart, 1)
	rec.Set("doc", doc)
	if err := w.s.App.Save(rec); err != nil {
		t.Fatal(err)
	}
	got := strings.Join(pendingChartJobs(t, w), " ")
	for _, want := range []string{w.base.Id + ":~f_due.month,f_stat>f_qty", w.base.Id + ":~f_stat>f_qty"} {
		if !strings.Contains(got, want) {
			t.Errorf("saving the charts queued %q, want %s among them", got, want)
		}
	}
}

func TestAggregateCacheFollowsTheRows(t *testing.T) {
	w := newWorld(t)
	w.seed()
	req := bases.AggregateRequest{GroupBy: []bases.GroupSpec{{Field: "f_stat"}}, Measure: []bases.Measure{{Agg: "sum", Field: "f_qty"}}}
	first, err := bases.Aggregate(w.s.App, w.base0(), w.user.Id, req)
	if err != nil {
		t.Fatal(err)
	}
	again, _ := bases.Aggregate(w.s.App, w.base0(), w.user.Id, req)
	if again != first {
		t.Error("the same question with unchanged rows was computed again")
	}
	other, _ := bases.Aggregate(w.s.App, w.base0(), w.member, req) // another viewer ("me" can differ)
	if other == first {
		t.Error("the cache answered another viewer with the first one's entry")
	}
	w.apply(bases.Op{Op: "set", ID: "aaaaaaaaaaaaaa1", Cells: map[string]bases.CellIn{"f_qty": cell(100, hlc(5, "aa"))}})
	after, _ := bases.Aggregate(w.s.App, w.base0(), w.user.Id, req)
	if after == first || after.RowsEpoch == first.RowsEpoch {
		t.Fatal("a write did not invalidate the cached answer")
	}
	for _, g := range after.Groups {
		if fmt.Sprint(g.Key...) == "o_todo" && g.Values[0] != 109 {
			t.Errorf("sum after the write = %v", g.Values[0])
		}
	}
}
