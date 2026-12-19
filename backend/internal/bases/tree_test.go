// @file tree_test.go
// @description Tests of tree windows: rows depth-first with their depths and sub-row flags, paging and offset jumps over the same order, collapsed subtrees left out of the page and the count, filters that hide a parent, the tree keys kept by creates and moves (also in one batch), trashed parents, copies, the endpoint's checks, the index the page walks and the seeks of the shown ancestors.
package bases_test

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/bases"
	"drift/internal/items"
	"drift/internal/testutil"
	"drift/internal/types"
)

// Row ids of the tree the tests build: a (a1 (a1x), a2), b, c.
const (
	tA   = "treeaaaaaaaaaaa"
	tA1  = "treea1aaaaaaaaa"
	tA1x = "treea1xaaaaaaaa"
	tA2  = "treea2aaaaaaaaa"
	tB   = "treebbbbbbbbbbb"
	tC   = "treeccccccccccc"
	// late is a clock after the server's own (a create without a clock is stamped now), so a move with it wins.
	late = 900_000_000_000_000
)

// seedTree creates the tree with explicit orders; names are the row names in `names`.
func (w *world) seedTree() {
	w.t.Helper()
	mk := func(id, name, order, parent string) bases.Op {
		op := bases.Op{Op: "create", ID: id, Order: order, Cells: map[string]bases.CellIn{"f_name": cell(name, hlc(1, "aa")), "f_qty": cell(len(name), hlc(1, "aa"))}}
		if parent != "" {
			op.ParentRow = ptr(parent)
		}
		return op
	}
	res := w.apply(mk(tA, "a", "V1", ""), mk(tB, "b", "V2", ""), mk(tC, "c", "V3", ""), mk(tA1, "a1", "V1", tA), mk(tA2, "a2", "V2", tA))
	res2 := w.apply(mk(tA1x, "a1x", "V5", tA1))
	if len(res.Rejected)+len(res2.Rejected) > 0 {
		w.t.Fatalf("rejected: %+v %+v", res.Rejected, res2.Rejected)
	}
}

// treeText is "name:depth[+]" per row, + when sub-rows follow.
func treeText(res *bases.QueryResult) string {
	if res.Tree == nil {
		return "flat:" + names(res.Rows)
	}
	parts := make([]string, len(res.Rows))
	for i := range res.Rows {
		var name string
		_ = json.Unmarshal(res.Rows[i].Data["f_name"], &name)
		parts[i] = fmt.Sprintf("%s:%d", name, res.Tree.Depth[i])
		if res.Tree.HasChildren[i] {
			parts[i] += "+"
		}
	}
	return strings.Join(parts, " ")
}

func TestTreeWindowReadsDepthFirst(t *testing.T) {
	w := newWorld(t)
	w.seedTree()
	sorts := []bases.Sort{{Field: "f_qty", Dir: "desc"}}
	whole := w.query(bases.QueryRequest{Tree: true, Sorts: &sorts})
	// Siblings keep their manual order: the view's sorts do not reorder a tree read in windows.
	if got := treeText(whole); got != "a:0+ a1:1+ a1x:2 a2:1 b:0 c:0" {
		t.Fatalf("tree: %s", got)
	}
	// Paging by cursor walks the same order, and the last row of a page knows its sub-rows from the next one.
	var walked []string
	var after []json.RawMessage
	for {
		page := w.query(bases.QueryRequest{Tree: true, Limit: 2, After: after})
		walked = append(walked, treeText(page))
		if len(page.Next) == 0 {
			break
		}
		after = page.Next
	}
	if got := strings.Join(walked, " "); got != treeText(whole) {
		t.Fatalf("paged: %s", got)
	}
	// A jump reads the rows at an offset, with their depths.
	if got := treeText(w.query(bases.QueryRequest{Tree: true, Offset: 2, Limit: 2})); got != "a1x:2 a2:1" {
		t.Fatalf("jump: %s", got)
	}
	// Without the tree flag, the view's sorts apply as before.
	if got := names(w.query(bases.QueryRequest{Sorts: &sorts}).Rows); got != "a1x,a2,a1,c,b,a" {
		t.Fatalf("flat: %s", got)
	}
}

func TestTreeWindowLeavesOutCollapsedSubtrees(t *testing.T) {
	w := newWorld(t)
	w.seedTree()
	count := func(req bases.QueryRequest) int64 {
		n, err := bases.Count(w.s.App, w.base0(), w.user.Id, req)
		if err != nil {
			t.Fatal(err)
		}
		return n
	}
	req := bases.QueryRequest{Tree: true, Collapsed: []string{tA1}}
	if got := treeText(w.query(req)); got != "a:0+ a1:1+ a2:1 b:0 c:0" {
		t.Fatalf("a1 collapsed: %s", got)
	}
	if n := count(req); n != 5 {
		t.Fatalf("count: %d", n)
	}
	// A collapsed row inside a collapsed row, and a collapsed row without sub-rows.
	req = bases.QueryRequest{Tree: true, Collapsed: []string{tA1, tA, tB, "not-an-id"}}
	if got := treeText(w.query(req)); got != "a:0+ b:0 c:0" {
		t.Fatalf("a collapsed: %s", got)
	}
	if n := count(req); n != 3 {
		t.Fatalf("count: %d", n)
	}
	if got := treeText(w.query(bases.QueryRequest{Tree: true, Collapsed: []string{tA}, Offset: 1, Limit: 1})); got != "b:0" {
		t.Fatalf("jump past a collapsed row: %s", got)
	}
	many := make([]string, bases.MaxCollapsed+1)
	if _, err := bases.Query(w.s.App, w.base0(), w.user.Id, bases.QueryRequest{Tree: true, Collapsed: many}); err == nil {
		t.Fatal("too many collapsed rows should be refused")
	}
}

func TestTreeWindowWithAFilterHangsRowsUnderTheirNearestShownAncestor(t *testing.T) {
	w := newWorld(t)
	w.seedTree()
	notA1 := &bases.Filter{Field: "f_name", Op: "isNot", Value: json.RawMessage(`"a1"`)}
	if got := treeText(w.query(bases.QueryRequest{Tree: true, Filter: notA1})); got != "a:0+ a1x:1 a2:1 b:0 c:0" {
		t.Fatalf("filtered: %s", got)
	}
	// A collapsed row whose only sub-rows are hidden by the filter has none to show.
	onlyA := &bases.Filter{Any: []bases.Filter{{Field: "f_name", Op: "is", Value: json.RawMessage(`"a"`)}, {Field: "f_name", Op: "is", Value: json.RawMessage(`"b"`)}}}
	if got := treeText(w.query(bases.QueryRequest{Tree: true, Filter: onlyA, Collapsed: []string{tA}})); got != "a:0 b:0" {
		t.Fatalf("collapsed and filtered: %s", got)
	}
	// A trashed parent: its sub-rows hang under its own parent.
	w.apply(bases.Op{Op: "delete", ID: tA1, HLC: hlc(50, "aa")})
	if got := treeText(w.query(bases.QueryRequest{Tree: true})); got != "a:0+ a1x:1 a2:1 b:0 c:0" {
		t.Fatalf("trashed parent: %s", got)
	}
	w.apply(bases.Op{Op: "restore", ID: tA1})
	if got := treeText(w.query(bases.QueryRequest{Tree: true})); got != "a:0+ a1:1+ a1x:2 a2:1 b:0 c:0" {
		t.Fatalf("restored: %s", got)
	}
}

func TestTreeKeysFollowMovesAndCreates(t *testing.T) {
	w := newWorld(t)
	w.seedTree()
	// a1 (with a1x) moves under b; c moves before a.
	w.apply(bases.Op{Op: "move", ID: tA1, ParentRow: ptr(tB), HLC: hlc(late+10, "aa")}, bases.Op{Op: "move", ID: tC, Order: "U", HLC: hlc(late+10, "aa")})
	if got := treeText(w.query(bases.QueryRequest{Tree: true})); got != "c:0 a:0+ a2:1 b:0+ a1:1+ a1x:2" {
		t.Fatalf("after moves: %s", got)
	}
	// One batch: a new row under a new parent, a child moved under a row that then moves itself, and back to the top.
	const n1, n2 = "treen1aaaaaaaaa", "treen2aaaaaaaaa"
	w.apply(
		bases.Op{Op: "create", ID: n1, Order: "W", Cells: map[string]bases.CellIn{"f_name": cell("n1", hlc(20, "aa"))}},
		bases.Op{Op: "create", ID: n2, ParentRow: ptr(n1), Cells: map[string]bases.CellIn{"f_name": cell("n2", hlc(20, "aa"))}},
		bases.Op{Op: "move", ID: tA2, ParentRow: ptr(tC), HLC: hlc(late+20, "aa")},
		bases.Op{Op: "move", ID: tC, ParentRow: ptr(n2), HLC: hlc(late+21, "aa")},
		bases.Op{Op: "move", ID: tA1, ParentRow: ptr(""), HLC: hlc(late+20, "aa")},
	)
	if got := treeText(w.query(bases.QueryRequest{Tree: true})); got != "a1:0+ a1x:1 a:0 b:0 n1:0+ n2:1+ c:2+ a2:3" {
		t.Fatalf("after one batch: %s", got)
	}
	// Every stored key is its parent's key and its own segment.
	var bad int
	if err := w.s.App.DB().NewQuery(`SELECT COUNT(*) FROM base_rows c LEFT JOIN base_rows p ON p.id = c.parentRow
		WHERE c.base = {:b} AND c.treeKey != CASE WHEN c.parentRow = '' THEN c."order" || '.' || c.id ELSE p.treeKey || '/' || c."order" || '.' || c.id END`).
		Bind(dbx.Params{"b": w.base.Id}).Row(&bad); err != nil || bad != 0 {
		t.Fatalf("%d rows with a wrong key (%v)", bad, err)
	}
}

func TestTreeWindowOfABaseWithoutSubRowsIsFlat(t *testing.T) {
	w := newWorld(t)
	w.seed()
	sorts := []bases.Sort{{Field: "f_qty", Dir: "desc"}}
	res := w.query(bases.QueryRequest{Tree: true, Sorts: &sorts})
	if res.Tree != nil || names(res.Rows) != "Elder,Apple,date,banana,Cherry" {
		t.Fatalf("flat base: %s", treeText(res))
	}
}

func TestCopyingABaseKeepsItsTree(t *testing.T) {
	w := newWorld(t)
	w.seedTree()
	folder := testutil.CreateItem(t, w.s.App, w.ws, "", "Target", types.TypeFolder)
	created, err := items.Copy(w.s.App, w.user.Id, []string{w.base.Id}, folder.Id)
	if err != nil || len(created) != 1 {
		t.Fatalf("copy: %v %v", created, err)
	}
	copyBase, err := bases.LoadBase(w.s.App.DB(), created[0])
	if err != nil {
		t.Fatal(err)
	}
	res, err := bases.Query(w.s.App, copyBase, w.user.Id, bases.QueryRequest{Tree: true})
	if err != nil || treeText(res) != "a:0+ a1:1+ a1x:2 a2:1 b:0 c:0" {
		t.Fatalf("copied tree: %s %v", treeText(res), err)
	}
}

func TestTreeWindowEndpoint(t *testing.T) {
	w := newWorld(t)
	w.seedTree()
	path := "/api/bases/" + w.base.Id + "/query"
	code, out := w.post(path, w.member, `{"tree":true,"collapsed":["`+tA1+`"],"limit":3}`)
	if code != 200 || string(out["tree"]) != `{"depth":[0,1,1],"hasChildren":[true,true,false]}` {
		t.Fatalf("member: %d %s", code, out["tree"])
	}
	if code, _ := w.post(path, w.other, `{"tree":true}`); code != 403 {
		t.Fatalf("outsider: %d", code)
	}
	if code, _ := w.post(path, w.member, `{"tree":true,"groupBy":[{"field":"f_stat"}]}`); code != 400 {
		t.Fatalf("grouped tree: %d", code)
	}
	code, out = w.post("/api/bases/"+w.base.Id+"/count", w.member, `{"tree":true,"collapsed":["`+tA+`"]}`)
	if code != 200 || string(out["count"]) != "3" {
		t.Fatalf("count: %d %s", code, out["count"])
	}
}

func TestTreePageWalksTheTreeIndex(t *testing.T) {
	w := newWorld(t)
	w.seedTree()
	for _, req := range []bases.QueryRequest{{Tree: true, Limit: 200}, {Tree: true, Offset: 3, Collapsed: []string{tA1}}, {Tree: true, After: []json.RawMessage{json.RawMessage(`"V1.` + tA + `"`)}}} {
		sql, params := bases.PageSQL(w.s.App, w.base0(), req)
		plan := testutil.ExplainPlan(t, w.s.App, sql, params)
		if !strings.Contains(plan, "idx_base_rows_tree") || strings.Contains(plan, "TEMP B-TREE") {
			t.Fatalf("plan of %+v:\n%s", req, plan)
		}
	}
}

func TestTreeAncestorsAreReadById(t *testing.T) {
	w := newWorld(t)
	w.seedTree()
	notA1 := &bases.Filter{Field: "f_name", Op: "isNot", Value: json.RawMessage(`"a1"`)}
	for _, req := range []bases.QueryRequest{{Tree: true}, {Tree: true, Filter: notA1, Search: "a"}} {
		sql, params := bases.TreeAncestorsSQLForTest(w.s.App, w.base0(), req)
		plan := testutil.ExplainPlan(t, w.s.App, sql, params)
		// One seek by id per ancestor, never a walk of the base.
		if !strings.Contains(plan, "SEARCH r USING INDEX sqlite_autoindex_base_rows_1 (id=?)") || strings.Contains(plan, "SCAN r") {
			t.Fatalf("plan:\n%s", plan)
		}
	}
}
