// @file windowgroups_test.go
// @description Tests of grouped windows: rows ordered by the group keys first (options in their order, empty first ascending and last descending, checkboxes, date buckets), leaf group counts in the same order, paging and offset jumps that agree with the counts, list groups read as (group, row) pairs, attachment groups refused, the cap on groups and the endpoint's authorization.
package bases_test

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"

	"drift/internal/bases"
)

func groupText(gs []bases.WindowGroup) string {
	parts := make([]string, len(gs))
	for i, g := range gs {
		keys := make([]string, len(g.Key))
		for k, v := range g.Key {
			keys[k] = fmt.Sprint(v)
		}
		parts[i] = strings.Join(keys, "/") + "=" + fmt.Sprint(g.Count)
	}
	return strings.Join(parts, " ")
}

func TestGroupedWindowOrdersByGroupsThenSorts(t *testing.T) {
	w := newWorld(t)
	w.seed()
	sorts := []bases.Sort{{Field: "f_qty", Dir: "desc"}}
	res := w.query(bases.QueryRequest{Sorts: &sorts, GroupBy: []bases.WindowGroupBy{{Field: "f_stat"}}, GroupCounts: true})
	if got := names(res.Rows); got != "date,Elder,Apple,banana,Cherry" {
		t.Fatalf("rows: %s", got)
	}
	if got := groupText(res.Groups); got != "<nil>=1 o_todo=2 o_doing=1 o_done=1" {
		t.Fatalf("groups: %s", got)
	}

	// Descending groups put the empty group last, as the device's layout does.
	res = w.query(bases.QueryRequest{Sorts: &sorts, GroupBy: []bases.WindowGroupBy{{Field: "f_stat", Dir: "desc"}}, GroupCounts: true})
	if got := names(res.Rows); got != "Cherry,banana,Elder,Apple,date" {
		t.Fatalf("rows desc: %s", got)
	}
	if got := groupText(res.Groups); got != "o_done=1 o_doing=1 o_todo=2 <nil>=1" {
		t.Fatalf("groups desc: %s", got)
	}

	// Without groupCounts the page carries no groups.
	if res := w.query(bases.QueryRequest{GroupBy: []bases.WindowGroupBy{{Field: "f_stat"}}}); res.Groups != nil {
		t.Fatalf("groups without asking: %v", res.Groups)
	}
}

func TestGroupedWindowNestedCheckboxAndDateBuckets(t *testing.T) {
	w := newWorld(t)
	w.seed()
	res := w.query(bases.QueryRequest{GroupBy: []bases.WindowGroupBy{{Field: "f_done"}, {Field: "f_due", Bucket: "month"}}, GroupCounts: true})
	if got := groupText(res.Groups); got != "0/<nil>=1 0/2025-12=1 0/2026-03=1 1/2026-03=1 1/2026-04=1" {
		t.Fatalf("groups: %s", got)
	}
	if got := names(res.Rows); got != "Cherry,Elder,Apple,banana,date" {
		t.Fatalf("rows: %s", got)
	}
}

func TestGroupedWindowPagesAndJumpsAgreeWithCounts(t *testing.T) {
	w := newWorld(t)
	w.seedRandom(300)
	group := []bases.WindowGroupBy{{Field: "f_stat"}, {Field: "f_done", Dir: "desc"}}
	sorts := []bases.Sort{{Field: "f_qty"}}
	whole := w.query(bases.QueryRequest{Sorts: &sorts, GroupBy: group, GroupCounts: true, Limit: 200})
	whole.Rows = append(whole.Rows, w.query(bases.QueryRequest{Sorts: &sorts, GroupBy: group, Limit: 200, After: whole.Next}).Rows...)
	if len(whole.Rows) != 300 {
		t.Fatalf("rows: %d", len(whole.Rows))
	}
	total := int64(0)
	for _, g := range whole.Groups {
		total += g.Count
	}
	if total != 300 || len(whole.Groups) != 8 {
		t.Fatalf("groups: %s", groupText(whole.Groups))
	}
	// The rows of each group are contiguous, in the order of the counts.
	at := 0
	for _, g := range whole.Groups {
		for i := 0; i < int(g.Count); i++ {
			r := whole.Rows[at]
			var stat any
			_ = json.Unmarshal(r.Data["f_stat"], &stat)
			if stat == "" {
				stat = nil
			}
			done := 0
			if string(r.Data["f_done"]) == "true" {
				done = 1
			}
			if fmt.Sprint(stat) != fmt.Sprint(g.Key[0]) || fmt.Sprint(done) != fmt.Sprint(g.Key[1]) {
				t.Fatalf("row %d (%v, %d) is not in group %v", at, stat, done, g.Key)
			}
			at++
		}
	}
	// Paging by cursor walks the same order.
	var walked []bases.Row
	var after []json.RawMessage
	for {
		page := w.query(bases.QueryRequest{Sorts: &sorts, GroupBy: group, Limit: 70, After: after})
		walked = append(walked, page.Rows...)
		if len(page.Next) == 0 {
			break
		}
		after = page.Next
	}
	if names(walked) != names(whole.Rows) {
		t.Fatal("paging by cursor differs from one page")
	}
	// A jump reads the rows at an offset of the same order.
	jump := w.query(bases.QueryRequest{Sorts: &sorts, GroupBy: group, Limit: 20, Offset: 150})
	if names(jump.Rows) != names(whole.Rows[150:170]) {
		t.Fatal("the jump does not land on the same rows")
	}
}

func TestGroupedWindowRefusesAttachmentGroupsAndCapsGroups(t *testing.T) {
	w := newWorld(t)
	w.seed()
	if _, err := bases.Query(w.s.App, w.base0(), w.user.Id, bases.QueryRequest{GroupBy: []bases.WindowGroupBy{{Field: "f_files"}}}); err == nil {
		t.Fatal("an attachment group should be refused")
	}
	code, _ := w.post("/api/bases/"+w.base.Id+"/query", w.member, `{"groupBy":[{"field":"f_files"}]}`)
	if code != 400 {
		t.Fatalf("attachment group: %d", code)
	}
	code, _ = w.post("/api/bases/"+w.base.Id+"/query", w.other, `{"groupBy":[{"field":"f_stat"}],"groupCounts":true}`)
	if code != 403 {
		t.Fatalf("outsider: %d", code)
	}
	code, out := w.post("/api/bases/"+w.base.Id+"/query", w.member, `{"groupBy":[{"field":"f_stat"}],"groupCounts":true}`)
	if code != 200 || !strings.Contains(string(out["groups"]), `"count":2`) {
		t.Fatalf("member: %d %s", code, out["groups"])
	}

	// More leaf groups than the cap: no groups, and the flag.
	var ops []bases.Op
	for i := 0; i < bases.MaxWindowGroups+1; i++ {
		ops = append(ops, bases.Op{Op: "create", ID: fmt.Sprintf("g%014d", i), Cells: map[string]bases.CellIn{"f_name": cell(fmt.Sprintf("n%d", i), hlc(1, "aa"))}})
	}
	for start := 0; start < len(ops); start += 500 {
		w.apply(ops[start:min(start+500, len(ops))]...)
	}
	res := w.query(bases.QueryRequest{GroupBy: []bases.WindowGroupBy{{Field: "f_name"}}, GroupCounts: true, Limit: 5})
	if !res.GroupsTruncated || res.Groups != nil || len(res.Rows) != 5 {
		t.Fatalf("cap: truncated=%v groups=%d rows=%d", res.GroupsTruncated, len(res.Groups), len(res.Rows))
	}
}

func TestWindowGroupsStatementReadsTheRowsOnce(t *testing.T) {
	w := newWorld(t)
	w.seed()
	sql, params, err := bases.WindowGroupsSQL(w.s.App, w.base0(), bases.QueryRequest{GroupBy: []bases.WindowGroupBy{{Field: "f_stat"}}})
	if err != nil {
		t.Fatal(err)
	}
	var plan []struct {
		ID, Parent, Notused int
		Detail              string
	}
	if err := w.s.App.DB().NewQuery("EXPLAIN QUERY PLAN " + sql).Bind(params).All(&plan); err != nil {
		t.Fatal(err)
	}
	var details []string
	for _, p := range plan {
		details = append(details, p.Detail)
	}
	text := strings.Join(details, "; ")
	// One pass over this base's rows (by the base index), grouped in a temp tree: no correlated subquery per group.
	if !strings.Contains(text, "base_rows") || strings.Contains(text, "CORRELATED") {
		t.Fatalf("plan: %s", text)
	}
}

func TestGroupedWindowByAListFieldReadsAPairPerGroup(t *testing.T) {
	w := newWorld(t)
	w.seed()
	sorts := []bases.Sort{{Field: "f_qty", Dir: "desc"}}
	group := []bases.WindowGroupBy{{Field: "f_tags"}}
	whole := w.query(bases.QueryRequest{Sorts: &sorts, GroupBy: group, GroupCounts: true})
	// A row with two tags is in both groups; the empty list is the empty group; options keep their order.
	if got := names(whole.Rows); got != "Cherry,Apple,banana,Elder,banana,Elder,date" {
		t.Fatalf("rows: %s", got)
	}
	if got := groupText(whole.Groups); got != "<nil>=1 t_a=2 t_b=2 t_c=2" {
		t.Fatalf("groups: %s", got)
	}
	if whole.Rows[2].ID != whole.Rows[4].ID {
		t.Fatal("the same row in two groups should be the same row")
	}
	desc := w.query(bases.QueryRequest{Sorts: &sorts, GroupBy: []bases.WindowGroupBy{{Field: "f_tags", Dir: "desc"}, {Field: "f_done"}}, GroupCounts: true})
	if got := groupText(desc.Groups); got != "t_c/0=1 t_c/1=1 t_b/0=1 t_b/1=1 t_a/0=1 t_a/1=1 <nil>/0=1" {
		t.Fatalf("groups desc: %s", got)
	}
	// Paging by cursor and jumping by offset walk the same pairs.
	var walked []bases.Row
	var after []json.RawMessage
	for {
		page := w.query(bases.QueryRequest{Sorts: &sorts, GroupBy: group, Limit: 2, After: after})
		walked = append(walked, page.Rows...)
		if len(page.Next) == 0 {
			break
		}
		after = page.Next
	}
	if names(walked) != names(whole.Rows) {
		t.Fatalf("paged: %s", names(walked))
	}
	for offset := 0; offset < len(whole.Rows); offset++ {
		jump := w.query(bases.QueryRequest{Sorts: &sorts, GroupBy: group, Limit: 2, Offset: offset})
		if names(jump.Rows) != names(whole.Rows[offset:min(offset+2, len(whole.Rows))]) {
			t.Fatalf("jump to %d: %s", offset, names(jump.Rows))
		}
	}
	// The row count stays a count of rows.
	if n, err := bases.Count(w.s.App, w.base0(), w.user.Id, bases.QueryRequest{GroupBy: group}); err != nil || n != 5 {
		t.Fatalf("count: %d %v", n, err)
	}
}
