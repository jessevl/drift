// @file pivot_test.go
// @description Tests of the pivot endpoint: cells, totals and subtotals measured exactly (against the aggregate of the same rows), the top keys with "Other" (a multi-select row counted once there), the cell cap, labels, the covering-index plan, the index queued when a pivot view is saved, the cache, and access over HTTP.
package bases_test

import (
	"encoding/json"
	"fmt"
	"math"
	"net/http"
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/bases"
	"drift/internal/jobs"
	"drift/internal/testutil"
)

func (w *world) pivot(req bases.PivotRequest) *bases.PivotResult {
	w.t.Helper()
	res, err := bases.PivotUncachedForTest(w.s.App, w.base0(), w.user.Id, req)
	if err != nil {
		w.t.Fatalf("pivot: %v", err)
	}
	return res
}

func (w *world) agg(groups []bases.GroupSpec, measures []bases.Measure) map[string]bases.Group {
	w.t.Helper()
	res, err := bases.AggregateUncachedForTest(w.s.App, w.base0(), w.user.Id, bases.AggregateRequest{GroupBy: groups, Measure: measures, Limit: 200})
	if err != nil {
		w.t.Fatal(err)
	}
	out := map[string]bases.Group{}
	for _, g := range res.Groups {
		parts := make([]string, len(g.Key))
		for i, k := range g.Key {
			parts[i] = fmt.Sprint(k)
		}
		out[strings.Join(parts, "|")] = g
	}
	return out
}

func near(a, b float64) bool { return math.Abs(a-b) < 1e-9*math.Max(1, math.Abs(b)) }

func value(p *float64) float64 {
	if p == nil {
		return math.NaN()
	}
	return *p
}

func keyOf(d bases.PivotDimResult, i int) string { return fmt.Sprint(d.Keys[i].Value) }

func TestPivotCellsAndTotalsAreExact(t *testing.T) {
	w := newWorld(t)
	w.seedRandom(400)
	stat, month := bases.GroupSpec{Field: "f_stat"}, bases.GroupSpec{Field: "f_due", Bucket: "month"}
	measures := []bases.Measure{{Agg: "count"}, {Agg: "sum", Field: "f_qty"}, {Agg: "average", Field: "f_qty"}, {Agg: "median", Field: "f_qty"}}
	res := w.pivot(bases.PivotRequest{
		Rows:     []bases.PivotDim{{Field: "f_stat"}},
		Cols:     []bases.PivotDim{{Field: "f_due", Bucket: "month"}},
		Measures: measures,
		Totals:   &bases.PivotTotals{Rows: true, Cols: true, Grand: true},
	})
	leaf := w.agg([]bases.GroupSpec{stat, month}, measures)
	if len(res.Rows) != 4 || len(res.Cols) != 7 { // three statuses and none; six months and none
		t.Fatalf("rows %v cols %v", res.Rows, res.Cols)
	}
	cells := 0
	for r, rk := range res.Rows {
		for c, ck := range res.Cols {
			want, ok := leaf[keyOf(res.RowDims[0], rk[0])+"|"+keyOf(res.ColDims[0], ck[0])]
			if !ok {
				if res.Counts[r][c] != 0 || res.Values[0][r][c] != nil {
					t.Errorf("cell %v,%v has %d rows, the aggregate none", rk, ck, res.Counts[r][c])
				}
				continue
			}
			cells++
			if res.Counts[r][c] != want.Count {
				t.Errorf("count of %v,%v = %d, want %d", rk, ck, res.Counts[r][c], want.Count)
			}
			for m := range measures {
				if !near(value(res.Values[m][r][c]), want.Values[m]) {
					t.Errorf("measure %d of %v,%v = %v, want %v", m, rk, ck, value(res.Values[m][r][c]), want.Values[m])
				}
			}
		}
	}
	if cells != len(leaf) {
		t.Errorf("%d cells, the aggregate has %d groups", cells, len(leaf))
	}
	// Totals are measured over their rows: an average or a median of a row is not one of its cells added up.
	byRow, byCol, grand := w.agg([]bases.GroupSpec{stat}, measures), w.agg([]bases.GroupSpec{month}, measures), w.agg(nil, measures)
	seen := map[string]int{}
	for _, tot := range res.Totals {
		var want bases.Group
		switch {
		case len(tot.Row) == 1 && len(tot.Col) == 0:
			want, seen["row"] = byRow[keyOf(res.RowDims[0], tot.Row[0])], seen["row"]+1
		case len(tot.Row) == 0 && len(tot.Col) == 1:
			want, seen["col"] = byCol[keyOf(res.ColDims[0], tot.Col[0])], seen["col"]+1
		case len(tot.Row) == 0 && len(tot.Col) == 0:
			want, seen["grand"] = grand[""], seen["grand"]+1
		default:
			t.Fatalf("unexpected total %+v", tot)
		}
		if tot.Count != want.Count {
			t.Errorf("total %v/%v counts %d, want %d", tot.Row, tot.Col, tot.Count, want.Count)
		}
		for m := range measures {
			if !near(value(tot.Values[m]), want.Values[m]) {
				t.Errorf("total %v/%v measure %d = %v, want %v", tot.Row, tot.Col, m, value(tot.Values[m]), want.Values[m])
			}
		}
	}
	if seen["row"] != 4 || seen["col"] != 7 || seen["grand"] != 1 {
		t.Errorf("totals seen %v", seen)
	}
	// Select keys carry their option names; the status order is the options' order, "no value" last.
	if res.RowDims[0].Keys[0].Label != "To do" || res.RowDims[0].Keys[3].Value != nil {
		t.Errorf("status keys %+v", res.RowDims[0].Keys)
	}
}

func TestPivotSubtotals(t *testing.T) {
	w := newWorld(t)
	w.seedRandom(300)
	measures := []bases.Measure{{Agg: "average", Field: "f_qty"}}
	res := w.pivot(bases.PivotRequest{
		Rows:     []bases.PivotDim{{Field: "f_stat"}, {Field: "f_done"}},
		Cols:     []bases.PivotDim{{Field: "f_due", Bucket: "quarter"}},
		Measures: measures,
		Totals:   &bases.PivotTotals{Rows: true, Subtotals: true},
	})
	want := w.agg([]bases.GroupSpec{{Field: "f_stat"}, {Field: "f_due", Bucket: "quarter"}}, measures)
	subtotals := 0
	for _, tot := range res.Totals {
		if len(tot.Row) != 1 || len(tot.Col) != 1 {
			continue
		}
		subtotals++
		g := want[keyOf(res.RowDims[0], tot.Row[0])+"|"+keyOf(res.ColDims[0], tot.Col[0])]
		if tot.Count != g.Count || !near(value(tot.Values[0]), g.Values[0]) {
			t.Errorf("subtotal %v/%v = %d %v, want %d %v", tot.Row, tot.Col, tot.Count, value(tot.Values[0]), g.Count, g.Values[0])
		}
	}
	if subtotals != len(want) {
		t.Errorf("%d subtotals, want %d", subtotals, len(want))
	}
}

func TestPivotFoldsKeysIntoOther(t *testing.T) {
	w := newWorld(t)
	w.seedRandom(400)
	// The two biggest statuses stay; the rest is one "Other" row with the rows of all of them.
	res := w.pivot(bases.PivotRequest{
		Rows:     []bases.PivotDim{{Field: "f_stat", Limit: 2, Sort: "total", Dir: "desc"}},
		Cols:     []bases.PivotDim{{Field: "f_done"}},
		Measures: []bases.Measure{{Agg: "count"}, {Agg: "average", Field: "f_qty"}},
		Totals:   &bases.PivotTotals{Rows: true, Grand: true},
	})
	keys := res.RowDims[0].Keys
	if !res.Truncated.Rows || len(keys) != 3 || !keys[2].Other {
		t.Fatalf("keys %+v truncated %+v", keys, res.Truncated)
	}
	all := w.agg([]bases.GroupSpec{{Field: "f_stat"}}, []bases.Measure{{Agg: "count"}})
	var grand, kept int64
	for _, g := range all {
		grand += g.Count
	}
	for _, k := range keys[:2] {
		kept += all[fmt.Sprint(k.Value)].Count
		for _, g := range all {
			if g.Count > all[fmt.Sprint(k.Value)].Count && fmt.Sprint(g.Key[0]) != fmt.Sprint(keys[0].Value) && fmt.Sprint(g.Key[0]) != fmt.Sprint(keys[1].Value) {
				t.Errorf("kept %v while a bigger key %v folded", k.Value, g.Key)
			}
		}
	}
	for _, tot := range res.Totals {
		if len(tot.Row) == 1 && tot.Row[0] == 2 && tot.Count != grand-kept {
			t.Errorf("Other holds %d rows, want %d", tot.Count, grand-kept)
		}
		if len(tot.Row) == 0 && tot.Count != grand {
			t.Errorf("grand total %d, want %d", tot.Count, grand)
		}
	}
}

func TestPivotFoldedMultiSelectCountsARowOnceInOther(t *testing.T) {
	w := newWorld(t)
	w.seedRandom(300)
	res := w.pivot(bases.PivotRequest{
		Cols:     []bases.PivotDim{{Field: "f_tags", Limit: 1}},
		Measures: []bases.Measure{{Agg: "count"}},
	})
	keys := res.ColDims[0].Keys
	if len(keys) != 2 || keys[0].Value != "t_a" || !keys[1].Other {
		t.Fatalf("keys %+v", keys)
	}
	var withA, other int64
	err := w.s.App.DB().NewQuery(`SELECT
		SUM(CASE WHEN EXISTS (SELECT 1 FROM json_each(data, '$."f_tags"') WHERE value = 't_a') THEN 1 ELSE 0 END),
		SUM(CASE WHEN EXISTS (SELECT 1 FROM json_each(data, '$."f_tags"') WHERE value != 't_a') OR COALESCE(json_array_length(data, '$."f_tags"'), 0) = 0 THEN 1 ELSE 0 END)
		FROM base_rows WHERE base = {:b} AND deleted = ''`).Bind(dbx.Params{"b": w.base.Id}).Row(&withA, &other)
	if err != nil {
		t.Fatal(err)
	}
	if res.Counts[0][0] != withA || res.Counts[0][1] != other {
		t.Errorf("counts %v, want [%d %d]", res.Counts[0], withA, other)
	}
}

func TestPivotCapsTheCells(t *testing.T) {
	w := newWorld(t)
	w.seedRandom(400)
	res := w.pivot(bases.PivotRequest{
		Rows: []bases.PivotDim{{Field: "f_name", Limit: 500}},
		Cols: []bases.PivotDim{{Field: "f_due", Bucket: "day", Limit: 200}},
	})
	if len(res.RowDims[0].Keys) != bases.MaxPivotKeys+1 || !res.Truncated.Rows {
		t.Errorf("%d row keys (limit %d and Other)", len(res.RowDims[0].Keys), bases.MaxPivotKeys)
	}
	if !res.Truncated.Cells || len(res.Rows)*len(res.Cols) > bases.MaxPivotCells || len(res.Values[0]) != len(res.Rows) {
		t.Errorf("%d × %d cells, truncated %+v", len(res.Rows), len(res.Cols), res.Truncated)
	}
}

func TestPivotReadsItsCoveringIndex(t *testing.T) {
	w := newWorld(t)
	w.seedRandom(200)
	req := bases.PivotRequest{
		Rows:     []bases.PivotDim{{Field: "f_stat", Limit: 2}},
		Cols:     []bases.PivotDim{{Field: "f_due", Bucket: "month"}},
		Measures: []bases.Measure{{Agg: "sum", Field: "f_qty"}},
		Totals:   &bases.PivotTotals{Rows: true, Cols: true, Grand: true},
	}
	if err := bases.EnsureChartIndexFor(w.s.App, w.base.Id, []bases.GroupSpec{{Field: "f_stat"}, {Field: "f_due", Bucket: "month"}}, req.Measures); err != nil {
		t.Fatal(err)
	}
	sql, params, err := bases.PivotSQLForTest(w.s.App, w.base0(), w.user.Id, req)
	if err != nil {
		t.Fatal(err)
	}
	plan := testutil.ExplainPlan(t, w.s.App, sql, params)
	if !strings.Contains(plan, "SCAN r USING INDEX idx_br_"+w.base.Id+"_c") || strings.Count(plan, "SCAN r") != 1 {
		t.Errorf("the row scan does not read the chart index, or runs more than once:\n%s", plan)
	}
	// The same answer with the index as without.
	with := w.pivot(req)
	var names []string
	if err := w.s.App.DB().NewQuery("SELECT name FROM sqlite_master WHERE type = 'index' AND name LIKE 'idx_br_%'").Column(&names); err != nil {
		t.Fatal(err)
	}
	for _, n := range names {
		if _, err := w.s.App.DB().NewQuery("DROP INDEX " + n).Execute(); err != nil {
			t.Fatal(err)
		}
	}
	bases.ForgetIndexUsageForTest()
	without := w.pivot(req)
	a, _ := json.Marshal([]any{with.Values, with.Totals})
	b, _ := json.Marshal([]any{without.Values, without.Totals})
	if string(a) != string(b) {
		t.Errorf("with the index %s, without %s", a, b)
	}
}

func TestSavingAPivotViewQueuesItsIndex(t *testing.T) {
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
	view := `"v_pivot":{"id":"v_pivot","name":"Pivot","type":"pivot","config":{"pivot":{"rows":[{"field":"f_stat"}],"cols":[{"field":"f_due"}],"measures":[{"agg":"sum","field":"f_qty"}]}}},`
	rec.Set("doc", strings.Replace(rec.GetString("doc"), `"views":{`, `"views":{`+view, 1))
	if err := w.s.App.Save(rec); err != nil {
		t.Fatal(err)
	}
	if got, want := strings.Join(pendingChartJobs(t, w), " "), w.base.Id+":~f_stat,f_due.month>f_qty"; !strings.Contains(got, want) {
		t.Errorf("saving the pivot queued %q, want %s", got, want)
	}
}

func TestPivotEndpoint(t *testing.T) {
	w := newWorld(t)
	w.seed()
	url := "/api/bases/" + w.base.Id + "/pivot"
	body := `{"rows":[{"field":"f_stat"}],"cols":[{"field":"f_done"}],"measures":[{"agg":"sum","field":"f_qty"}],"totals":{"rows":true,"cols":true,"grand":true}}`
	if code, _ := w.post(url, "", body); code != http.StatusUnauthorized {
		t.Errorf("anonymous: %d", code)
	}
	if code, _ := w.post(url, w.other, body); code != http.StatusForbidden {
		t.Errorf("outsider: %d", code)
	}
	for _, bad := range []string{
		`{"measures":[{"agg":"count"}]}`,
		`{"rows":[{"field":"f_nope"}]}`,
		`{"rows":[{"field":"f_stat"}],"cols":[{"field":"f_stat"}]}`,
		`{"rows":[{"field":"f_stat"},{"field":"f_done"},{"field":"f_url"}],"cols":[{"field":"f_due"}]}`,
		`{"rows":[{"field":"f_stat"}],"measures":[{"agg":"count"},{"agg":"count"},{"agg":"count"},{"agg":"count"},{"agg":"count"}]}`,
		`{"rows":[{"field":"f_stat"}],"measures":[{"agg":"sum","field":"f_name"}]}`,
	} {
		if code, _ := w.post(url, w.member, bad); code != http.StatusBadRequest {
			t.Errorf("%s: %d, want 400", bad, code)
		}
	}
	code, out := w.post(url, w.member, body)
	if code != http.StatusOK {
		t.Fatalf("member: %d %s", code, out)
	}
	var res bases.PivotResult
	raw, _ := json.Marshal(out)
	if err := json.Unmarshal(raw, &res); err != nil || len(res.Rows) == 0 || len(res.Values) != 1 || res.RowsEpoch == "" {
		t.Fatalf("answer %s (%v)", raw, err)
	}
	// The same question again is answered from the cache until a row changes.
	b := w.base0()
	req := bases.PivotRequest{Rows: []bases.PivotDim{{Field: "f_stat"}}, Measures: []bases.Measure{{Agg: "count"}}}
	first, _ := bases.Pivot(w.s.App, b, w.user.Id, req)
	again, _ := bases.Pivot(w.s.App, b, w.user.Id, req)
	if first != again {
		t.Error("an unchanged pivot was computed again")
	}
	w.apply(bases.Op{Op: "set", ID: "aaaaaaaaaaaaaa1", Cells: map[string]bases.CellIn{"f_qty": cell(100, hlc(5, "aa"))}})
	if after, _ := bases.Pivot(w.s.App, w.base0(), w.user.Id, req); after == first {
		t.Error("a write did not invalidate the cached pivot")
	}
}

func TestAggregateFoldsTheGroupsPastTheLimitIntoOther(t *testing.T) {
	w := newWorld(t)
	w.seedRandom(300)
	req := bases.AggregateRequest{GroupBy: []bases.GroupSpec{{Field: "f_due", Bucket: "day"}, {Field: "f_stat"}}, Measure: []bases.Measure{{Agg: "average", Field: "f_qty"}}, Limit: 5, Other: true, SeriesLimit: 2}
	res, err := bases.AggregateUncachedForTest(w.s.App, w.base0(), w.user.Id, req)
	if err != nil {
		t.Fatal(err)
	}
	if !res.Truncated {
		t.Fatal("not truncated")
	}
	days, series := map[string]bool{}, map[string]bool{}
	var total int64
	for _, g := range res.Groups {
		total += g.Count
		k0, k1 := fmt.Sprint(g.Key[0]), fmt.Sprint(g.Key[1])
		if g.Other != nil && g.Other[0] {
			k0 = "Other"
		}
		if g.Other != nil && g.Other[1] {
			k1 = "Other"
		}
		days[k0], series[k1] = true, true
	}
	if len(days) != 6 || !days["Other"] || len(series) != 3 || !series["Other"] {
		t.Errorf("days %v series %v", days, series)
	}
	if total != 300 {
		t.Errorf("the groups hold %d rows, want every one of 300", total)
	}
	// Without other the same request drops groups.
	req.Other = false
	plain, _ := bases.AggregateUncachedForTest(w.s.App, w.base0(), w.user.Id, req)
	if len(plain.Groups) != 5 || plain.Groups[0].Other != nil {
		t.Errorf("plain groups %+v", plain.Groups)
	}
}
