// @file indexlife_test.go
// @description Tests of hot indexes for dates, text without case and typed computed fields, and of the index lifecycle: use counts that survive a restart, a failed job tried again, the least recently used index evicted at the cap (hot and chart caps apart), and the indexes of a deleted field dropped.
package bases_test

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/bases"
	"drift/internal/jobs"
	"drift/internal/testutil"
)

func indexNames(t *testing.T, w *world, base string) string {
	t.Helper()
	var names []string
	if err := w.s.App.DB().NewQuery("SELECT name FROM sqlite_master WHERE type = 'index' AND name LIKE {:p} ORDER BY name").Bind(dbx.Params{"p": "idx_br_" + base + "_%"}).Column(&names); err != nil {
		t.Fatal(err)
	}
	for i, n := range names {
		names[i] = strings.TrimPrefix(n, "idx_br_"+base+"_")
	}
	return strings.Join(names, ",")
}

func TestHotIndexServesDatesTextAndTypedFormulas(t *testing.T) {
	w := newWorld(t)
	w.seed()
	checks := []struct {
		field string
		req   bases.QueryRequest
		want  string
	}{
		{"f_due", bases.QueryRequest{Filter: &bases.Filter{Field: "f_due", Op: "between", Value: json.RawMessage(`["2026-03-01","2026-03-31"]`)}, Sorts: &[]bases.Sort{{Field: "f_due", Dir: "asc"}}}, "Apple,banana"},
		{"f_due", bases.QueryRequest{Filter: &bases.Filter{Field: "f_due", Op: "after", Value: json.RawMessage(`"2026-03-01"`)}}, "banana,date"},
		{"f_due", bases.QueryRequest{Filter: &bases.Filter{Field: "f_due", Op: "onOrBefore", Value: json.RawMessage(`"2026-03-10"`)}}, "Apple,banana,Elder"},
		{"f_name", bases.QueryRequest{Filter: &bases.Filter{Field: "f_name", Op: "is", Value: json.RawMessage(`"CHERRY"`)}}, "Cherry"},
		{"f_name", bases.QueryRequest{Sorts: &[]bases.Sort{{Field: "f_name", Dir: "asc"}}}, "Apple,banana,Cherry,date,Elder"},
	}
	before := make([]string, len(checks))
	for i, c := range checks {
		before[i] = names(w.query(c.req).Rows)
		if before[i] != c.want {
			t.Errorf("%s without an index: %q, want %q", c.field, before[i], c.want)
		}
	}
	for _, f := range []string{"f_due", "f_name"} {
		if err := bases.EnsureHotIndex(w.s.App, w.base.Id, f); err != nil {
			t.Fatal(err)
		}
	}
	if got := indexNames(t, w, w.base.Id); got != "f_due,f_name" {
		t.Fatalf("hot indexes = %s", got)
	}
	for i, c := range checks {
		if got := names(w.query(c.req).Rows); got != before[i] {
			t.Errorf("%s with the index: %q, without %q", c.field, got, before[i])
		}
		if c.req.Sorts == nil && c.field == "f_due" {
			continue // a range without a sort is the planner's choice: the order index stops early when the range is wide
		}
		sql, params := bases.PageSQLForTest(w.s.App, w.base0(), c.req)
		plan := testutil.ExplainPlan(t, w.s.App, sql, params)
		if !strings.Contains(plan, "idx_br_"+w.base.Id+"_"+c.field) {
			t.Errorf("%s: the page ignores the hot index:\n%s", c.field, plan)
		}
		if c.req.Sorts != nil && strings.Contains(plan, "TEMP B-TREE FOR ORDER BY") {
			t.Errorf("%s: the sort does not follow the index:\n%s", c.field, plan)
		}
	}
	// A date "is" filter is the day's range: a time of day still matches.
	is := w.query(bases.QueryRequest{Filter: &bases.Filter{Field: "f_due", Op: "is", Value: json.RawMessage(`"2026-03-10"`)}})
	if names(is.Rows) != "banana" {
		t.Errorf("a date with a time is not on its day: %q", names(is.Rows))
	}
}

const lifeDoc = `{"version":1,"primaryField":"f_t","fieldOrder":[],"fields":{
 "f_t":{"id":"f_t","name":"T","type":"text"},
 "f_s":{"id":"f_s","name":"S","type":"select","config":{"options":[{"id":"o_a","name":"A"},{"id":"o_b","name":"B"}]}},
 "f_n1":{"id":"f_n1","name":"N1","type":"number"},"f_n2":{"id":"f_n2","name":"N2","type":"number"},"f_n3":{"id":"f_n3","name":"N3","type":"number"},
 "f_n4":{"id":"f_n4","name":"N4","type":"number"},"f_n5":{"id":"f_n5","name":"N5","type":"number"},"f_n6":{"id":"f_n6","name":"N6","type":"number"},
 "f_n7":{"id":"f_n7","name":"N7","type":"number"},"f_n8":{"id":"f_n8","name":"N8","type":"number"},"f_n9":{"id":"f_n9","name":"N9","type":"number"},
 "f_n10":{"id":"f_n10","name":"N10","type":"number"},
 "f_c":{"id":"f_c","name":"Twice","type":"formula","config":{"expression":"{f_n1} * 2","resultType":"number"}},
 "f_u":{"id":"f_u","name":"List","type":"formula","config":{"expression":"split(\"a,b\", \",\")"}},
 "f_x":{"id":"f_x","name":"Label","type":"formula","config":{"expression":"concat(\"Row \", {f_n1})"}},
 "f_dd":{"id":"f_dd","name":"Due","type":"formula","config":{"expression":"dateAdd(date(2026, 1, 1), {f_n1}, \"days\")"}}
},"views":{},"viewOrder":[],"autoSeq":1}`

// A formula's result type (written by the document hook) decides its index: a number or a date as it is, a text without
// case (its "is" filter; a text formula sorts with case, as on the device), a list none. A typed filter (with its error
// guard) and a sort on a number use the index.
func TestTypedFormulaGetsAHotIndex(t *testing.T) {
	w := newWorld(t)
	w.base = w.newBase("Life.dbase", lifeDoc)
	for i := 1; i <= 6; i++ {
		w.apply(bases.Op{Op: "create", ID: fmt.Sprintf("r%014d", i), Cells: map[string]bases.CellIn{"f_n1": cell(i, hlc(1, "aa"))}})
	}
	for _, f := range []string{"f_c", "f_u", "f_x", "f_dd"} {
		if err := bases.EnsureHotIndex(w.s.App, w.base.Id, f); err != nil {
			t.Fatal(err)
		}
	}
	if got := indexNames(t, w, w.base.Id); got != "f_c,f_dd,f_x" {
		t.Fatalf("indexes = %s (a list formula has none)", got)
	}
	cases := []struct {
		field string
		req   bases.QueryRequest
		want  []string
	}{
		{"f_c", bases.QueryRequest{Sorts: &[]bases.Sort{{Field: "f_c", Dir: "desc"}}, Limit: 2}, []string{"12", "10"}},
		{"f_c", bases.QueryRequest{Filter: &bases.Filter{Field: "f_c", Op: ">", Value: json.RawMessage("8")}, Sorts: &[]bases.Sort{{Field: "f_c", Dir: "asc"}}}, []string{"10", "12"}},
		{"f_c", bases.QueryRequest{Filter: &bases.Filter{Field: "f_c", Op: "=", Value: json.RawMessage("6")}}, []string{"6"}},
		{"f_dd", bases.QueryRequest{Filter: &bases.Filter{Field: "f_dd", Op: "between", Value: json.RawMessage(`["2026-01-03","2026-01-04"]`)}, Sorts: &[]bases.Sort{{Field: "f_dd", Dir: "asc"}}}, []string{"4", "6"}},
		{"f_x", bases.QueryRequest{Filter: &bases.Filter{Field: "f_x", Op: "is", Value: json.RawMessage(`"ROW 3"`)}}, []string{"6"}},
	}
	for _, c := range cases {
		res := w.query(c.req)
		got := make([]string, len(res.Rows))
		for i, r := range res.Rows {
			got[i] = string(r.Calc["f_c"])
		}
		if fmt.Sprint(got) != fmt.Sprint(c.want) {
			t.Errorf("%s %+v: rows %v, want %v", c.field, c.req.Filter, got, c.want)
		}
		sql, params := bases.PageSQLForTest(w.s.App, w.base0(), c.req)
		plan := testutil.ExplainPlan(t, w.s.App, sql, params)
		if !strings.Contains(plan, "idx_br_"+w.base.Id+"_"+c.field) {
			t.Errorf("%s %+v: the typed formula ignores its index:\n%s", c.field, c.req.Filter, plan)
		}
		if c.req.Sorts != nil && strings.Contains(plan, "TEMP B-TREE FOR ORDER BY") {
			t.Errorf("%s: the sort does not follow the index:\n%s", c.field, plan)
		}
	}
}

func TestIndexLifecycle(t *testing.T) {
	w := newWorld(t)
	w.base = w.newBase("Life.dbase", lifeDoc)
	w.apply(bases.Op{Op: "create", ID: "r00000000000001", Cells: map[string]bases.CellIn{"f_n1": cell(1, hlc(1, "aa")), "f_s": cell("o_a", hlc(1, "aa"))}})
	jobs.New(w.s.App, 1)
	now := time.Date(2026, 11, 13, 9, 0, 0, 0, time.UTC)
	defer bases.SetClockForTest(func() time.Time { return now })()
	big := func() *bases.Base {
		b := w.base0()
		b.RowCount = 10_000
		return b
	}
	sortBy := func(f string) {
		t.Helper()
		if _, err := bases.Query(w.s.App, big(), w.user.Id, bases.QueryRequest{Sorts: &[]bases.Sort{{Field: f, Dir: "asc"}}}); err != nil {
			t.Fatal(err)
		}
	}
	clearJobs := func() {
		if _, err := w.s.App.DB().NewQuery("DELETE FROM jobs").Execute(); err != nil {
			t.Fatal(err)
		}
	}

	// Two uses, a restart, a third use: the count survived and the job is queued.
	sortBy("f_n1")
	sortBy("f_n1")
	bases.ForgetIndexUsageForTest()
	if got := pendingIndexJobs(t, w); len(got) != 0 {
		t.Fatalf("queued before the third use: %v", got)
	}
	sortBy("f_n1")
	if got := pendingIndexJobs(t, w); len(got) != 1 || got[0] != w.base.Id+":f_n1" {
		t.Fatalf("after the third use across a restart: %v", got)
	}
	if uses, state := bases.IndexStateForTest(w.s.App, w.base.Id, "f_n1"); uses != 3 || state != "queued" {
		t.Errorf("registry = %d %q", uses, state)
	}

	// The job fails (a table holds the name); a use soon after waits, a use an hour later queues it again.
	clearJobs()
	blocker := "idx_br_" + w.base.Id + "_f_n1"
	if _, err := w.s.App.DB().NewQuery("CREATE TABLE " + blocker + " (x)").Execute(); err != nil {
		t.Fatal(err)
	}
	if err := bases.RunIndexJobForTest(w.s.App, w.base.Id+":f_n1"); err == nil {
		t.Fatal("the job should fail")
	}
	sortBy("f_n1")
	if got := pendingIndexJobs(t, w); len(got) != 0 {
		t.Fatalf("a failed index was retried at once: %v", got)
	}
	now = now.Add(2 * time.Hour)
	sortBy("f_n1")
	if got := pendingIndexJobs(t, w); len(got) != 1 {
		t.Fatalf("a failed index was not retried an hour later: %v", got)
	}
	if _, err := w.s.App.DB().NewQuery("DROP TABLE " + blocker).Execute(); err != nil {
		t.Fatal(err)
	}
	if err := bases.RunIndexJobForTest(w.s.App, w.base.Id+":f_n1"); err != nil {
		t.Fatal(err)
	}
	if _, state := bases.IndexStateForTest(w.s.App, w.base.Id, "f_n1"); state != "built" {
		t.Errorf("after the retry the state is %q", state)
	}

	// At the cap of eight, the least recently used hot index makes room once it has been idle; chart indexes have
	// their own cap.
	for i := 2; i <= 8; i++ {
		if err := bases.EnsureHotIndex(w.s.App, w.base.Id, fmt.Sprintf("f_n%d", i)); err != nil {
			t.Fatal(err)
		}
	}
	if err := bases.EnsureHotIndex(w.s.App, w.base.Id, "f_n9"); err != nil {
		t.Fatal(err)
	}
	if strings.Contains(indexNames(t, w, w.base.Id), "f_n9") {
		t.Fatal("a ninth index was made while all eight were just used")
	}
	now = now.Add(20 * time.Minute)
	for _, f := range []string{"f_n1", "f_n3", "f_n4", "f_n5", "f_n6", "f_n7", "f_n8"} {
		sortBy(f)
	}
	if err := bases.EnsureHotIndex(w.s.App, w.base.Id, "f_n9"); err != nil {
		t.Fatal(err)
	}
	got := indexNames(t, w, w.base.Id)
	if strings.Contains(got, "f_n2,") || !strings.Contains(got, "f_n9") {
		t.Errorf("after eviction: %s (f_n2 was the idle one)", got)
	}
	if err := bases.EnsureChartIndexFor(w.s.App, w.base.Id, []bases.GroupSpec{{Field: "f_s"}}, []bases.Measure{{Agg: "sum", Field: "f_n3"}}); err != nil {
		t.Fatal(err)
	}
	if got := indexNames(t, w, w.base.Id); !strings.Contains(got, "_c") && !strings.HasPrefix(got, "c") {
		t.Errorf("the chart index was refused by the hot cap: %s", got)
	}

	// Deleting a field drops its hot index and the chart indexes that read it.
	rec, err := w.s.App.FindRecordById("items", w.base.Id)
	if err != nil {
		t.Fatal(err)
	}
	rec.Set("doc", strings.Replace(rec.GetString("doc"), `"name":"N3","type":"number"`, `"name":"N3","type":"number","deleted":true`, 1))
	if err := w.s.App.Save(rec); err != nil {
		t.Fatal(err)
	}
	got = indexNames(t, w, w.base.Id)
	if strings.Contains(got, "f_n3") || strings.Contains(got, ",c") || strings.HasPrefix(got, "c") {
		t.Errorf("after deleting f_n3 the indexes are %s", got)
	}
	if _, state := bases.IndexStateForTest(w.s.App, w.base.Id, "f_n3"); state != "" {
		t.Errorf("the deleted field's registry row stays: %q", state)
	}
}

// Optimize runs the statistics refresh the nightly job runs.
func TestOptimizeRuns(t *testing.T) {
	w := newWorld(t)
	w.seed()
	if err := bases.Optimize(w.s.App); err != nil {
		t.Fatal(err)
	}
}
