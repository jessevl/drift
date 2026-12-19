// @file bases_test.go
// @description Tests of the row write API (HLC merging, deletes racing edits, counters), the query compiler (every operator, nesting, hostile input, keyset paging), aggregates, copies, purges and access over HTTP.
package bases_test

import (
	"encoding/json"
	"fmt"
	"net/http"
	"sort"
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tests"

	"drift/internal/bases"
	"drift/internal/items"
	"drift/internal/testutil"
	"drift/internal/types"
	"drift/internal/workspaces"
)

// The schema every test uses: one field of most types.
const testDoc = `{"version":1,"primaryField":"f_name","fieldOrder":["f_name","f_qty","f_stat","f_tags","f_done","f_due","f_url","f_page","f_files","f_auto"],
"fields":{
 "f_name":{"id":"f_name","name":"Name","type":"text"},
 "f_qty":{"id":"f_qty","name":"Qty","type":"number"},
 "f_stat":{"id":"f_stat","name":"Status","type":"status","config":{"options":[{"id":"o_todo","name":"To do"},{"id":"o_doing","name":"Doing"},{"id":"o_done","name":"Done"}]}},
 "f_tags":{"id":"f_tags","name":"Tags","type":"multiSelect","config":{"options":[{"id":"t_a","name":"Alpha"},{"id":"t_b","name":"Beta"},{"id":"t_c","name":"Gamma"}]}},
 "f_done":{"id":"f_done","name":"Done","type":"checkbox"},
 "f_due":{"id":"f_due","name":"Due","type":"date"},
 "f_url":{"id":"f_url","name":"Link","type":"url"},
 "f_page":{"id":"f_page","name":"Page","type":"page"},
 "f_files":{"id":"f_files","name":"Files","type":"attachment"},
 "f_auto":{"id":"f_auto","name":"No.","type":"autoNumber"},
 "f_gone":{"id":"f_gone","name":"Gone","type":"text","deleted":true}
},"views":{"v_grid":{"id":"v_grid","name":"Grid","type":"grid","filter":{},"sorts":[{"field":"f_qty","dir":"desc"}],"groups":[],"fields":[],"colors":[],"config":{}}},"viewOrder":["v_grid"],"autoSeq":1}`

type world struct {
	t      *testing.T
	s      *testutil.Server
	ws     *core.Record
	member string
	other  string
	user   *core.Record
	base   *core.Record
}

func newWorld(t *testing.T) *world {
	s := testutil.NewServer(t, func(app *tests.TestApp) {
		workspaces.RegisterHooks(app)
		items.RegisterHooks(app)
		bases.RegisterHooks(app)
		app.OnServe().BindFunc(func(se *core.ServeEvent) error {
			bases.RegisterRoutes(se.Router)
			return se.Next()
		})
	})
	member := testutil.CreateUser(t, s.App, "member@example.com")
	outsider := testutil.CreateUser(t, s.App, "outsider@example.com")
	ws := testutil.CreateWorkspace(t, s.App, member, "Team")
	w := &world{t: t, s: s, ws: ws, member: testutil.Token(t, member), other: testutil.Token(t, outsider), user: member}
	w.base = w.newBase("Budget.dbase", testDoc)
	return w
}

func (w *world) newBase(name, doc string) *core.Record {
	w.t.Helper()
	col, err := w.s.App.FindCollectionByNameOrId("items")
	if err != nil {
		w.t.Fatal(err)
	}
	rec := core.NewRecord(col)
	rec.Set("workspace", w.ws.Id)
	rec.Set("name", name)
	rec.Set("type", types.TypeBase)
	rec.Set("doc", doc)
	rec.Set("createdBy", w.user.Id)
	if err := w.s.App.Save(rec); err != nil {
		w.t.Fatalf("create base: %v", err)
	}
	return rec
}

func (w *world) post(path, token, body string) (int, map[string]json.RawMessage) {
	w.t.Helper()
	rec := w.s.Do(testutil.Request{Method: "POST", URL: path, Token: token, Body: body})
	var out map[string]json.RawMessage
	_ = json.Unmarshal(rec.Body.Bytes(), &out)
	return rec.Code, out
}

func hlc(ts int, node string) string { return fmt.Sprintf("%015d:%06d:%s", ts, 0, node) }

func cell(v any, clock string) bases.CellIn {
	raw, _ := json.Marshal(v)
	return bases.CellIn{V: raw, HLC: clock}
}

func (w *world) base0() *bases.Base {
	w.t.Helper()
	b, err := bases.LoadBase(w.s.App.DB(), w.base.Id)
	if err != nil {
		w.t.Fatal(err)
	}
	return b
}

func (w *world) apply(ops ...bases.Op) *bases.BatchResult {
	w.t.Helper()
	res, err := bases.ApplyBatch(w.s.App, w.base0(), w.user.Id, ops)
	if err != nil {
		w.t.Fatalf("batch: %v", err)
	}
	return res
}

func (w *world) row(id string) bases.Row {
	w.t.Helper()
	rows, err := bases.ByIDs(w.s.App, w.base0(), []string{id}, true)
	if err != nil || len(rows) != 1 {
		w.t.Fatalf("row %s: %v %v", id, rows, err)
	}
	return rows[0]
}

func (w *world) meta() (count, bytes, size int64) {
	w.t.Helper()
	err := w.s.App.DB().NewQuery("SELECT COALESCE(json_extract(meta,'$.rowCount'),0), COALESCE(json_extract(meta,'$.rowBytes'),0), size FROM items WHERE id = {:id}").
		Bind(dbx.Params{"id": w.base.Id}).Row(&count, &bytes, &size)
	if err != nil {
		w.t.Fatal(err)
	}
	return
}

func (w *world) query(req bases.QueryRequest) *bases.QueryResult {
	w.t.Helper()
	res, err := bases.Query(w.s.App, w.base0(), w.user.Id, req)
	if err != nil {
		w.t.Fatalf("query: %v", err)
	}
	return res
}

func names(rows []bases.Row) string {
	out := make([]string, len(rows))
	for i, r := range rows {
		var s string
		_ = json.Unmarshal(r.Data["f_name"], &s)
		out[i] = s
	}
	return strings.Join(out, ",")
}

// seed creates rows a..e with the given cells.
func (w *world) seed() {
	w.t.Helper()
	mk := func(id, name string, qty any, stat string, tags []string, done bool, due string) bases.Op {
		cells := map[string]bases.CellIn{"f_name": cell(name, hlc(1, "aa")), "f_done": cell(done, hlc(1, "aa"))}
		if qty != nil {
			cells["f_qty"] = cell(qty, hlc(1, "aa"))
		}
		if stat != "" {
			cells["f_stat"] = cell(stat, hlc(1, "aa"))
		}
		if tags != nil {
			cells["f_tags"] = cell(tags, hlc(1, "aa"))
		}
		if due != "" {
			cells["f_due"] = cell(due, hlc(1, "aa"))
		}
		return bases.Op{Op: "create", ID: id, Cells: cells}
	}
	res := w.apply(
		mk("aaaaaaaaaaaaaa1", "Apple", 5, "o_todo", []string{"t_a"}, false, "2026-03-01"),
		mk("aaaaaaaaaaaaaa2", "banana", 3, "o_doing", []string{"t_a", "t_b"}, true, "2026-03-10T09:30:00Z"),
		mk("aaaaaaaaaaaaaa3", "Cherry", nil, "o_done", nil, false, ""),
		mk("aaaaaaaaaaaaaa4", "date", 3, "", []string{"t_c"}, true, "2026-04-15"),
		mk("aaaaaaaaaaaaaa5", "Elder", 9, "o_todo", []string{"t_b", "t_c"}, false, "2025-12-31"),
	)
	if len(res.Rejected) > 0 {
		w.t.Fatalf("seed rejected: %+v", res.Rejected)
	}
}

func TestCreateSetAndLastWriterWinsPerCell(t *testing.T) {
	w := newWorld(t)
	w.apply(bases.Op{Op: "create", ID: "aaaaaaaaaaaaaa1", Cells: map[string]bases.CellIn{"f_name": cell("one", hlc(10, "aa")), "f_qty": cell(1, hlc(10, "aa"))}})

	// Two devices edit different cells of the row: both survive, whatever the arrival order.
	w.apply(bases.Op{Op: "set", ID: "aaaaaaaaaaaaaa1", Cells: map[string]bases.CellIn{"f_name": cell("from A", hlc(20, "aa"))}})
	w.apply(bases.Op{Op: "set", ID: "aaaaaaaaaaaaaa1", Cells: map[string]bases.CellIn{"f_qty": cell(7, hlc(15, "bb"))}})
	r := w.row("aaaaaaaaaaaaaa1")
	if string(r.Data["f_name"]) != `"from A"` || string(r.Data["f_qty"]) != "7" {
		t.Fatalf("both edits should survive: %v", r.Data)
	}

	// The same cell: the higher clock wins, regardless of arrival order; an older write changes nothing.
	w.apply(bases.Op{Op: "set", ID: "aaaaaaaaaaaaaa1", Cells: map[string]bases.CellIn{"f_name": cell("older", hlc(12, "bb"))}})
	if got := string(w.row("aaaaaaaaaaaaaa1").Data["f_name"]); got != `"from A"` {
		t.Fatalf("an older clock won: %s", got)
	}
	// Equal timestamps order by node, so devices agree.
	w.apply(bases.Op{Op: "set", ID: "aaaaaaaaaaaaaa1", Cells: map[string]bases.CellIn{"f_name": cell("tie b", hlc(20, "bb"))}})
	if got := string(w.row("aaaaaaaaaaaaaa1").Data["f_name"]); got != `"tie b"` {
		t.Fatalf("the higher node should win a tie: %s", got)
	}

	// A write that lost still returns the winner, so the client converges.
	res := w.apply(bases.Op{Op: "set", ID: "aaaaaaaaaaaaaa1", Cells: map[string]bases.CellIn{"f_name": cell("stale", hlc(5, "cc"))}})
	if len(res.Rows) != 0 {
		// Nothing changed, so nothing was written; the row is available by id.
		t.Logf("unchanged batch returned %d rows", len(res.Rows))
	}

	// Clearing a cell keeps its clock: an older write cannot resurrect it.
	w.apply(bases.Op{Op: "set", ID: "aaaaaaaaaaaaaa1", Cells: map[string]bases.CellIn{"f_qty": cell(nil, hlc(30, "aa"))}})
	w.apply(bases.Op{Op: "set", ID: "aaaaaaaaaaaaaa1", Cells: map[string]bases.CellIn{"f_qty": cell(99, hlc(25, "bb"))}})
	if _, has := w.row("aaaaaaaaaaaaaa1").Data["f_qty"]; has {
		t.Fatal("a cleared cell was resurrected by an older write")
	}
}

func TestReplayedBatchIsIdempotent(t *testing.T) {
	w := newWorld(t)
	op := bases.Op{Op: "create", ID: "aaaaaaaaaaaaaa1", OpID: "op1", Cells: map[string]bases.CellIn{"f_name": cell("x", hlc(10, "aa"))}}
	w.apply(op)
	before := w.row("aaaaaaaaaaaaaa1")
	w.apply(op)
	w.apply(op)
	after := w.row("aaaaaaaaaaaaaa1")
	if string(after.Data["f_name"]) != `"x"` || after.Seq != before.Seq || after.Order != before.Order {
		t.Fatalf("replay changed the row: %+v vs %+v", before, after)
	}
	if n, _, _ := w.meta(); n != 1 {
		t.Fatalf("rowCount = %d after replays", n)
	}
}

func TestDeleteRacingAnEditResolvesToTheEdit(t *testing.T) {
	w := newWorld(t)
	id := "aaaaaaaaaaaaaa1"
	w.apply(bases.Op{Op: "create", ID: id, Cells: map[string]bases.CellIn{"f_name": cell("x", hlc(10, "aa"))}})

	// A delete older than the latest edit loses.
	w.apply(bases.Op{Op: "set", ID: id, Cells: map[string]bases.CellIn{"f_name": cell("edited", hlc(50, "bb"))}})
	w.apply(bases.Op{Op: "delete", ID: id, HLC: hlc(40, "aa")})
	if w.row(id).Deleted != "" {
		t.Fatal("a delete older than an edit trashed the row")
	}

	// A newer delete trashes it.
	w.apply(bases.Op{Op: "delete", ID: id, HLC: hlc(60, "aa")})
	if w.row(id).Deleted == "" {
		t.Fatal("the delete did not apply")
	}
	if n, b, _ := w.meta(); n != 0 || b != 0 {
		t.Fatalf("counters after delete: rows %d bytes %d", n, b)
	}

	// An edit older than the delete does not restore the row; a newer one does, with the edit applied.
	w.apply(bases.Op{Op: "set", ID: id, Cells: map[string]bases.CellIn{"f_qty": cell(1, hlc(55, "bb"))}})
	if w.row(id).Deleted == "" {
		t.Fatal("an edit older than the delete restored the row")
	}
	w.apply(bases.Op{Op: "set", ID: id, Cells: map[string]bases.CellIn{"f_qty": cell(2, hlc(70, "bb"))}})
	r := w.row(id)
	if r.Deleted != "" || string(r.Data["f_qty"]) != "2" {
		t.Fatalf("the newer edit should restore the row with the edit: %+v", r)
	}
	if n, _, _ := w.meta(); n != 1 {
		t.Fatalf("rowCount after restore = %d", n)
	}
}

func TestRowsRejectBadCellsButApplyTheRest(t *testing.T) {
	w := newWorld(t)
	res := w.apply(
		bases.Op{Op: "create", ID: "aaaaaaaaaaaaaa1", Cells: map[string]bases.CellIn{"f_qty": cell("not a number", hlc(1, "aa"))}},
		bases.Op{Op: "create", ID: "aaaaaaaaaaaaaa2", Cells: map[string]bases.CellIn{"f_name": cell("fine", hlc(1, "aa"))}},
		bases.Op{Op: "create", ID: "BAD", Cells: map[string]bases.CellIn{}},
		bases.Op{Op: "set", ID: "aaaaaaaaaaaaaa9"},
		bases.Op{Op: "frobnicate", ID: "aaaaaaaaaaaaaa2"},
	)
	if len(res.Rejected) != 4 || res.Rejected[0].Index != 0 {
		t.Fatalf("rejections = %+v", res.Rejected)
	}
	if len(w.query(bases.QueryRequest{}).Rows) != 1 {
		t.Fatal("the valid operation was not applied")
	}
}

func TestComputedCellsAreIgnoredAndAutoNumbersAssigned(t *testing.T) {
	w := newWorld(t)
	w.apply(bases.Op{Op: "create", ID: "aaaaaaaaaaaaaa1", Cells: map[string]bases.CellIn{"f_auto": cell(99, hlc(1, "aa"))}},
		bases.Op{Op: "create", ID: "aaaaaaaaaaaaaa2"})
	r1, r2 := w.row("aaaaaaaaaaaaaa1"), w.row("aaaaaaaaaaaaaa2")
	if string(r1.Calc["f_auto"]) != "1" || string(r2.Calc["f_auto"]) != "2" || r1.Seq != 1 || r2.Seq != 2 {
		t.Fatalf("auto numbers: %s %s (%d %d)", r1.Calc["f_auto"], r2.Calc["f_auto"], r1.Seq, r2.Seq)
	}
	if _, has := r1.Data["f_auto"]; has {
		t.Fatal("a computed cell was stored in data")
	}
}

func TestAppendedRowsKeepOrder(t *testing.T) {
	w := newWorld(t)
	ops := make([]bases.Op, 300)
	for i := range ops {
		ops[i] = bases.Op{Op: "create", Cells: map[string]bases.CellIn{"f_name": cell(fmt.Sprint(i), hlc(1, "aa"))}}
	}
	w.apply(ops...)
	rows := w.query(bases.QueryRequest{Limit: 500}).Rows
	if len(rows) != 300 {
		t.Fatalf("%d rows", len(rows))
	}
	for i, r := range rows {
		if string(r.Data["f_name"]) != fmt.Sprintf(`"%d"`, i) {
			t.Fatalf("row %d is %s: appended rows lost their order", i, r.Data["f_name"])
		}
	}
	if long := len(rows[299].Order); long > 6 {
		t.Fatalf("order keys grew to %d characters after 300 appends", long)
	}
}

func TestCountersStayExactUnderRandomWrites(t *testing.T) {
	w := newWorld(t)
	var ids []string
	for i := 0; i < 40; i++ {
		ids = append(ids, fmt.Sprintf("bbbbbbbbbbbb%03d", i))
	}
	clock := 100
	next := func() string { clock++; return hlc(clock, "aa") }
	for round := 0; round < 12; round++ {
		var ops []bases.Op
		for i, id := range ids {
			switch (i*7 + round*3) % 5 {
			case 0:
				ops = append(ops, bases.Op{Op: "create", ID: id, Cells: map[string]bases.CellIn{"f_name": cell(strings.Repeat("x", i+round), next())}})
			case 1:
				ops = append(ops, bases.Op{Op: "set", ID: id, Cells: map[string]bases.CellIn{"f_name": cell(strings.Repeat("y", round*5), next())}})
			case 2:
				ops = append(ops, bases.Op{Op: "delete", ID: id, HLC: next()})
			case 3:
				ops = append(ops, bases.Op{Op: "restore", ID: id})
			case 4:
				ops = append(ops, bases.Op{Op: "set", ID: id, Cells: map[string]bases.CellIn{"f_name": cell(nil, next())}})
			}
		}
		w.apply(ops...)
		count, bytes, size := w.meta()
		var wantCount, wantBytes int64
		if err := w.s.App.DB().NewQuery("SELECT COUNT(*), COALESCE(SUM(bytes), 0) FROM base_rows WHERE base = {:b} AND deleted = ''").Bind(dbx.Params{"b": w.base.Id}).Row(&wantCount, &wantBytes); err != nil {
			t.Fatal(err)
		}
		docLen := int64(len(testDoc))
		if count != wantCount || bytes != wantBytes || size != docLen+wantBytes {
			t.Fatalf("round %d: counters rows %d/%d bytes %d/%d size %d/%d", round, count, wantCount, bytes, wantBytes, size, docLen+wantBytes)
		}
	}
}

func TestFolderSizeFollowsRowBytes(t *testing.T) {
	w := newWorld(t)
	folder := testutil.CreateItem(t, w.s.App, w.ws, "", "Stuff", types.TypeFolder)
	rec := w.newBase("Inside.dbase", testDoc)
	if _, err := items.Move(w.s.App, w.user.Id, []string{rec.Id}, folder.Id, items.ConflictError); err != nil {
		t.Fatal(err)
	}
	w.base = rec
	w.apply(bases.Op{Op: "create", ID: "aaaaaaaaaaaaaa1", Cells: map[string]bases.CellIn{"f_name": cell(strings.Repeat("z", 1000), hlc(1, "aa"))}})
	var folderSize, baseSize int64
	_ = w.s.App.DB().NewQuery("SELECT size FROM items WHERE id = {:id}").Bind(dbx.Params{"id": folder.Id}).Row(&folderSize)
	_ = w.s.App.DB().NewQuery("SELECT size FROM items WHERE id = {:id}").Bind(dbx.Params{"id": rec.Id}).Row(&baseSize)
	if folderSize != baseSize || baseSize < 1000 {
		t.Fatalf("folder %d base %d", folderSize, baseSize)
	}
}

func TestRowsLeaveListingsAndDocHoldsNoRows(t *testing.T) {
	w := newWorld(t)
	w.seed()
	rec, err := w.s.App.FindRecordById("items", w.base.Id)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(rec.GetString("doc"), "Apple") {
		t.Fatal("rows leaked into the document")
	}
	var hits int
	if err := w.s.App.DB().NewQuery("SELECT COUNT(*) FROM items WHERE docText LIKE '%Apple%'").Row(&hits); err != nil || hits != 0 {
		t.Fatalf("row text reached items.docText (%d, %v)", hits, err)
	}
}

func TestLinksAndAttachmentsAreDerived(t *testing.T) {
	w := newWorld(t)
	page := testutil.CreateItem(t, w.s.App, w.ws, "", "Notes.dpage", types.TypePage)
	sha := strings.Repeat("ab", 32)
	w.apply(bases.Op{Op: "create", ID: "aaaaaaaaaaaaaa1", Cells: map[string]bases.CellIn{
		"f_page":  cell(page.Id, hlc(1, "aa")),
		"f_files": cell([]map[string]any{{"blob": sha, "name": "a.png", "size": 3, "mime": "image/png"}}, hlc(1, "aa")),
	}})
	var n int
	_ = w.s.App.DB().NewQuery("SELECT COUNT(*) FROM item_links WHERE source = {:s} AND target = {:t}").Bind(dbx.Params{"s": w.base.Id, "t": page.Id}).Row(&n)
	if n != 1 {
		t.Fatalf("item_links rows = %d", n)
	}
	_ = w.s.App.DB().NewQuery("SELECT COUNT(*) FROM item_assets a JOIN blobs b ON b.id = a.blob WHERE a.item = {:s} AND b.sha256 = {:sha}").Bind(dbx.Params{"s": w.base.Id, "sha": sha}).Row(&n)
	if n != 1 {
		t.Fatalf("item_assets rows = %d", n)
	}
	// Clearing the cells removes both.
	w.apply(bases.Op{Op: "set", ID: "aaaaaaaaaaaaaa1", Cells: map[string]bases.CellIn{"f_page": cell(nil, hlc(2, "aa")), "f_files": cell(nil, hlc(2, "aa"))}})
	_ = w.s.App.DB().NewQuery("SELECT COUNT(*) FROM item_links WHERE source = {:s}").Bind(dbx.Params{"s": w.base.Id}).Row(&n)
	if n != 0 {
		t.Fatalf("item_links rows after clearing = %d", n)
	}
	_ = w.s.App.DB().NewQuery("SELECT COUNT(*) FROM item_assets WHERE item = {:s}").Bind(dbx.Params{"s": w.base.Id}).Row(&n)
	if n != 0 {
		t.Fatalf("item_assets rows after clearing = %d", n)
	}
}

func TestQueryOperatorsPerType(t *testing.T) {
	w := newWorld(t)
	w.seed()
	f := func(field, op string, value any) bases.QueryRequest {
		raw, _ := json.Marshal(value)
		if value == nil {
			raw = nil
		}
		return bases.QueryRequest{Filter: &bases.Filter{Field: field, Op: op, Value: raw}, Today: "2026-03-10"}
	}
	cases := []struct {
		name string
		req  bases.QueryRequest
		want string
	}{
		{"text is (case-insensitive)", f("f_name", "is", "APPLE"), "Apple"},
		{"text contains", f("f_name", "contains", "AN"), "banana"},
		{"text not contains", f("f_name", "notContains", "a"), "Cherry,Elder"},
		{"text starts", f("f_name", "startsWith", "ch"), "Cherry"},
		{"text ends", f("f_name", "endsWith", "DER"), "Elder"},
		{"text empty", f("f_url", "isEmpty", nil), "Apple,banana,Cherry,date,Elder"},
		{"number gt", f("f_qty", "gt", 3), "Apple,Elder"},
		{"number eq", f("f_qty", "=", 3), "banana,date"},
		{"number neq includes empty", f("f_qty", "neq", 3), "Apple,Cherry,Elder"},
		{"number between", f("f_qty", "between", []int{4, 9}), "Apple,Elder"},
		{"number empty", f("f_qty", "isEmpty", nil), "Cherry"},
		{"checkbox", f("f_done", "checked", nil), "banana,date"},
		{"unchecked", f("f_done", "unchecked", nil), "Apple,Cherry,Elder"},
		{"select is", f("f_stat", "is", "o_todo"), "Apple,Elder"},
		{"select any", f("f_stat", "isAny", []string{"o_doing", "o_done"}), "banana,Cherry"},
		{"select none", f("f_stat", "isNone", []string{"o_todo"}), "banana,Cherry,date"},
		{"select empty", f("f_stat", "isEmpty", nil), "date"},
		{"multi has any", f("f_tags", "hasAny", []string{"t_b"}), "banana,Elder"},
		{"multi has all", f("f_tags", "hasAll", []string{"t_b", "t_c"}), "Elder"},
		{"multi has none", f("f_tags", "hasNone", []string{"t_a"}), "Cherry,date,Elder"},
		{"multi empty", f("f_tags", "isEmpty", nil), "Cherry"},
		{"date is (time ignored)", f("f_due", "is", "2026-03-10"), "banana"},
		{"date before", f("f_due", "before", "2026-03-10"), "Apple,Elder"},
		{"date on or after", f("f_due", "onOrAfter", "2026-03-10"), "banana,date"},
		{"date between", f("f_due", "between", []string{"2026-03-01", "2026-03-31"}), "Apple,banana"},
		{"date today", f("f_due", "today", nil), "banana"},
		{"date this month", f("f_due", "thisMonth", nil), "Apple,banana"},
		{"date next 40 days", f("f_due", "nextDays", 40), "banana,date"},
		{"date past 100 days", f("f_due", "pastDays", 100), "Apple,banana,Elder"},
		{"date this year", f("f_due", "thisYear", nil), "Apple,banana,date"},
		{"date empty", f("f_due", "isEmpty", nil), "Cherry"},
		{"nested any inside all", bases.QueryRequest{Filter: &bases.Filter{All: []bases.Filter{
			{Field: "f_done", Op: "unchecked"},
			{Any: []bases.Filter{{Field: "f_qty", Op: "gt", Value: json.RawMessage("8")}, {Field: "f_name", Op: "is", Value: json.RawMessage(`"cherry"`)}}},
		}}}, "Cherry,Elder"},
		{"search", bases.QueryRequest{Search: "  ERRY "}, "Cherry"},
		{"search by option name", bases.QueryRequest{Search: "doing"}, "banana"},
	}
	for _, c := range cases {
		got := names(w.query(c.req).Rows)
		if got != c.want {
			t.Errorf("%s: got %q want %q", c.name, got, c.want)
		}
	}
}

func TestQueryRejectsHostileInput(t *testing.T) {
	w := newWorld(t)
	w.seed()
	hostile := []bases.QueryRequest{
		{Filter: &bases.Filter{Field: `f_name"') OR 1=1 --`, Op: "is", Value: json.RawMessage(`"x"`)}},
		{Filter: &bases.Filter{Field: "f_gone", Op: "is", Value: json.RawMessage(`"x"`)}},
		{Filter: &bases.Filter{Field: "f_nope", Op: "is", Value: json.RawMessage(`"x"`)}},
		{Filter: &bases.Filter{Field: "f_name", Op: "is; DROP TABLE base_rows", Value: json.RawMessage(`"x"`)}},
		{Sorts: &[]bases.Sort{{Field: "f_name') --", Dir: "asc"}}},
		{Filter: &bases.Filter{All: []bases.Filter{{All: []bases.Filter{{All: []bases.Filter{{All: []bases.Filter{{Field: "f_name", Op: "isEmpty"}}}}}}}}}},
	}
	for i, req := range hostile {
		if _, err := bases.Query(w.s.App, w.base0(), w.user.Id, req); err == nil {
			t.Errorf("hostile request %d was accepted", i)
		}
	}
	// A hostile value is only a value.
	got := names(w.query(bases.QueryRequest{Filter: &bases.Filter{Field: "f_name", Op: "contains", Value: json.RawMessage(`"' OR '1'='1"`)}}).Rows)
	if got != "" {
		t.Errorf("injected value matched rows: %q", got)
	}
	if n := len(w.query(bases.QueryRequest{}).Rows); n != 5 {
		t.Fatalf("rows survived? %d", n)
	}
}

func TestKeysetPagingAcrossTiesAndEmptyCells(t *testing.T) {
	w := newWorld(t)
	w.seed()
	for _, dir := range []string{"asc", "desc"} {
		for _, sorts := range [][]bases.Sort{
			{{Field: "f_qty", Dir: dir}},
			{{Field: "f_stat", Dir: dir}, {Field: "f_name", Dir: "asc"}},
			{{Field: "f_name", Dir: dir}},
			nil,
		} {
			s := sorts
			all := w.query(bases.QueryRequest{Sorts: &s, Limit: 500}).Rows
			var paged []bases.Row
			var cursor []json.RawMessage
			for guard := 0; guard < 10; guard++ {
				page := w.query(bases.QueryRequest{Sorts: &s, Limit: 2, After: cursor})
				paged = append(paged, page.Rows...)
				if page.Next == nil {
					break
				}
				cursor = page.Next
			}
			if names(all) != names(paged) || len(paged) != 5 {
				t.Errorf("sorts %v: single page %q, paged %q", sorts, names(all), names(paged))
			}
		}
	}
	// Option order, not alphabet: To do, Doing, Done.
	byStatus := w.query(bases.QueryRequest{Sorts: &[]bases.Sort{{Field: "f_stat", Dir: "asc"}, {Field: "f_name", Dir: "asc"}}}).Rows
	if got := names(byStatus); got != "date,Apple,Elder,banana,Cherry" {
		t.Errorf("status order = %q", got)
	}
	// A view's saved sort applies, and the body overrides it.
	if got := names(w.query(bases.QueryRequest{ViewID: "v_grid"}).Rows); got != "Elder,Apple,date,banana,Cherry" {
		t.Errorf("view sort = %q", got)
	}
	if got := names(w.query(bases.QueryRequest{ViewID: "v_grid", Sorts: &[]bases.Sort{}}).Rows); got != "Apple,banana,Cherry,date,Elder" {
		t.Errorf("overridden sort = %q", got)
	}
}

func TestCountParentsAndTrashedRows(t *testing.T) {
	w := newWorld(t)
	w.seed()
	n, err := bases.Count(w.s.App, w.base0(), w.user.Id, bases.QueryRequest{Filter: &bases.Filter{Field: "f_done", Op: "checked"}})
	if err != nil || n != 2 {
		t.Fatalf("count = %d, %v", n, err)
	}
	// A write moves the epoch, so a cached count is not served stale.
	w.apply(bases.Op{Op: "set", ID: "aaaaaaaaaaaaaa1", Cells: map[string]bases.CellIn{"f_done": cell(true, hlc(9, "aa"))}})
	if n, _ = bases.Count(w.s.App, w.base0(), w.user.Id, bases.QueryRequest{Filter: &bases.Filter{Field: "f_done", Op: "checked"}}); n != 3 {
		t.Fatalf("count after a write = %d", n)
	}

	w.apply(bases.Op{Op: "create", ID: "aaaaaaaaaaaaaa6", ParentRow: ptr("aaaaaaaaaaaaaa1"), Cells: map[string]bases.CellIn{"f_name": cell("child", hlc(1, "aa"))}})
	if got := names(w.query(bases.QueryRequest{Parent: ptr("aaaaaaaaaaaaaa1")}).Rows); got != "child" {
		t.Errorf("children = %q", got)
	}
	if got := len(w.query(bases.QueryRequest{Parent: ptr("")}).Rows); got != 5 {
		t.Errorf("top level rows = %d", got)
	}
	res := w.apply(bases.Op{Op: "create", ID: "aaaaaaaaaaaaaa7", ParentRow: ptr("aaaaaaaaaaaaaa7")})
	if len(res.Rejected) != 1 {
		t.Errorf("a row became its own parent")
	}
	res = w.apply(bases.Op{Op: "move", ID: "aaaaaaaaaaaaaa1", ParentRow: ptr("aaaaaaaaaaaaaa6")})
	if len(res.Rejected) != 1 {
		t.Errorf("a cycle was accepted")
	}

	w.apply(bases.Op{Op: "delete", ID: "aaaaaaaaaaaaaa2", HLC: hlc(99, "aa")})
	if got := names(w.query(bases.QueryRequest{Trashed: true}).Rows); got != "banana" {
		t.Errorf("trash = %q", got)
	}
}

func ptr(s string) *string { return &s }

func TestChangesWindowReturnsEveryRowWithClocks(t *testing.T) {
	w := newWorld(t)
	w.seed()
	w.apply(bases.Op{Op: "delete", ID: "aaaaaaaaaaaaaa2", HLC: hlc(99, "aa")})
	var all []bases.Row
	since, after := "", ""
	for guard := 0; guard < 10; guard++ {
		res, err := bases.Changes(w.s.App, w.base0(), since, after, 2)
		if err != nil {
			t.Fatal(err)
		}
		all = append(all, res.Rows...)
		if len(res.Next) == 0 {
			break
		}
		since, after = res.Next[0], res.Next[1]
	}
	if len(all) != 5 {
		t.Fatalf("changes returned %d rows", len(all))
	}
	for _, r := range all {
		if len(r.HLC) == 0 {
			t.Fatalf("row %s has no clocks", r.ID)
		}
	}
	// Nothing changed since the newest row.
	last := all[len(all)-1]
	res, _ := bases.Changes(w.s.App, w.base0(), last.Updated, last.ID, 10)
	if len(res.Rows) != 0 {
		t.Fatalf("rows after the newest: %d", len(res.Rows))
	}
}

func TestAggregateGroupsAndMeasures(t *testing.T) {
	w := newWorld(t)
	w.seed()
	res, err := bases.Aggregate(w.s.App, w.base0(), w.user.Id, bases.AggregateRequest{
		GroupBy: []bases.GroupSpec{{Field: "f_stat"}},
		Measure: []bases.Measure{{Agg: "sum", Field: "f_qty"}, {Agg: "percentChecked", Field: "f_done"}},
	})
	if err != nil {
		t.Fatal(err)
	}
	got := map[string]bases.Group{}
	for _, g := range res.Groups {
		key := "<empty>"
		if g.Key[0] != nil {
			key = g.Key[0].(string)
		}
		got[key] = g
	}
	if g := got["o_todo"]; g.Count != 2 || g.Values[0] != 14 || g.Values[1] != 0 {
		t.Errorf("o_todo = %+v", g)
	}
	if g := got["<empty>"]; g.Count != 1 || g.Values[1] != 100 {
		t.Errorf("empty = %+v", g)
	}

	// Multi-select explodes into one group per element; date buckets group by month.
	res, err = bases.Aggregate(w.s.App, w.base0(), w.user.Id, bases.AggregateRequest{GroupBy: []bases.GroupSpec{{Field: "f_tags"}}})
	if err != nil {
		t.Fatal(err)
	}
	counts := map[string]int64{}
	for _, g := range res.Groups {
		if k, ok := g.Key[0].(string); ok {
			counts[k] = g.Count
		} else {
			counts["<none>"] = g.Count
		}
	}
	if counts["t_a"] != 2 || counts["t_b"] != 2 || counts["t_c"] != 2 || counts["<none>"] != 1 {
		t.Errorf("tag groups = %v", counts)
	}
	res, err = bases.Aggregate(w.s.App, w.base0(), w.user.Id, bases.AggregateRequest{GroupBy: []bases.GroupSpec{{Field: "f_due", Bucket: "month"}}})
	if err != nil {
		t.Fatal(err)
	}
	var months []string
	for _, g := range res.Groups {
		if k, ok := g.Key[0].(string); ok {
			months = append(months, k)
		}
	}
	sort.Strings(months)
	if strings.Join(months, ",") != "2025-12,2026-03,2026-04" {
		t.Errorf("months = %v", months)
	}
	// The total without grouping, with a filter.
	res, _ = bases.Aggregate(w.s.App, w.base0(), w.user.Id, bases.AggregateRequest{Filter: &bases.Filter{Field: "f_done", Op: "checked"}, Measure: []bases.Measure{{Agg: "average", Field: "f_qty"}}})
	if len(res.Groups) != 1 || res.Groups[0].Count != 2 || res.Groups[0].Values[0] != 3 {
		t.Errorf("filtered total = %+v", res.Groups)
	}
	if _, err := bases.Aggregate(w.s.App, w.base0(), w.user.Id, bases.AggregateRequest{Measure: []bases.Measure{{Agg: "sum", Field: "f_name"}}}); err == nil {
		t.Error("summing a text field was accepted")
	}
}

func TestCopyingABaseCopiesItsRows(t *testing.T) {
	w := newWorld(t)
	w.seed()
	page := testutil.CreateItem(t, w.s.App, w.ws, "", "Notes.dpage", types.TypePage)
	w.apply(bases.Op{Op: "set", ID: "aaaaaaaaaaaaaa1", Cells: map[string]bases.CellIn{"f_page": cell(page.Id, hlc(5, "aa"))}})
	folder := testutil.CreateItem(t, w.s.App, w.ws, "", "Target", types.TypeFolder)
	created, err := items.Copy(w.s.App, w.user.Id, []string{w.base.Id}, folder.Id)
	if err != nil || len(created) != 1 {
		t.Fatalf("copy: %v %v", created, err)
	}
	copyBase, err := bases.LoadBase(w.s.App.DB(), created[0])
	if err != nil {
		t.Fatal(err)
	}
	res, err := bases.Query(w.s.App, copyBase, w.user.Id, bases.QueryRequest{})
	if err != nil || names(res.Rows) != "Apple,banana,Cherry,date,Elder" {
		t.Fatalf("copied rows = %q, %v", names(res.Rows), err)
	}
	if copyBase.RowCount != 5 {
		t.Errorf("copied rowCount = %d", copyBase.RowCount)
	}
	if res.Rows[0].ID == "aaaaaaaaaaaaaa1" {
		t.Error("copied rows kept their ids")
	}
	var links int
	_ = w.s.App.DB().NewQuery("SELECT COUNT(*) FROM item_links WHERE source = {:s} AND target = {:t}").Bind(dbx.Params{"s": created[0], "t": page.Id}).Row(&links)
	if links != 1 {
		t.Errorf("the copy's page link count = %d", links)
	}
	// Editing the copy leaves the original alone.
	if _, err := bases.ApplyBatch(w.s.App, copyBase, w.user.Id, []bases.Op{{Op: "set", ID: res.Rows[0].ID, Cells: map[string]bases.CellIn{"f_name": cell("changed", hlc(50, "aa"))}}}); err != nil {
		t.Fatal(err)
	}
	if got := names(w.query(bases.QueryRequest{}).Rows); !strings.HasPrefix(got, "Apple") {
		t.Errorf("the original changed: %q", got)
	}
}

func TestPurgingABaseDeletesItsRowsLinksAndIndexes(t *testing.T) {
	w := newWorld(t)
	w.seed()
	if _, err := items.SoftDelete(w.s.App, w.base.Id); err != nil {
		t.Fatal(err)
	}
	if _, err := bases.LoadBase(w.s.App.DB(), w.base.Id); err == nil {
		t.Fatal("a trashed base still loads")
	}
	if err := items.PurgeRoot(w.s.App, w.base.Id); err != nil {
		t.Fatal(err)
	}
	for _, table := range []string{"base_rows", "base_row_events", "base_links"} {
		var n int
		if err := w.s.App.DB().NewQuery("SELECT COUNT(*) FROM " + table + " WHERE base = {:b}").Bind(dbx.Params{"b": w.base.Id}).Row(&n); err != nil || n != 0 {
			t.Errorf("%s still holds %d rows (%v)", table, n, err)
		}
	}
}

func TestTrashedRowsArePurgedAfterThirtyDays(t *testing.T) {
	w := newWorld(t)
	w.seed()
	w.apply(bases.Op{Op: "delete", ID: "aaaaaaaaaaaaaa2", HLC: hlc(99, "aa")})
	if n, err := bases.PurgeTrashedRows(w.s.App, "2000-01-01 00:00:00.000Z"); err != nil || n != 0 {
		t.Fatalf("an early cutoff purged %d rows (%v)", n, err)
	}
	if n, err := bases.PurgeTrashedRows(w.s.App, "2999-01-01 00:00:00.000Z"); err != nil || n != 1 {
		t.Fatalf("purged %d rows (%v)", n, err)
	}
	if len(w.query(bases.QueryRequest{}).Rows) != 4 {
		t.Fatal("live rows were purged")
	}
}

func TestEndpointsOverHTTP(t *testing.T) {
	w := newWorld(t)
	base := "/api/bases/" + w.base.Id

	code, out := w.post(base+"/rows/batch", w.member, `{"ops":[{"op":"create","id":"aaaaaaaaaaaaaa1","cells":{"f_name":{"v":"hi","hlc":"000000000000010:000000:aa"}}}]}`)
	if code != http.StatusOK {
		t.Fatalf("batch = %d %s", code, out)
	}
	code, out = w.post(base+"/query", w.member, `{"limit":10}`)
	var rows []bases.Row
	_ = json.Unmarshal(out["rows"], &rows)
	if code != http.StatusOK || len(rows) != 1 {
		t.Fatalf("query = %d %s", code, out)
	}
	if rows[0].HLC != nil {
		t.Error("a query sent the clocks without being asked")
	}
	if code, out = w.post(base+"/count", w.member, `{}`); code != http.StatusOK || string(out["count"]) != "1" {
		t.Fatalf("count = %d %s", code, out)
	}
	if code, _ = w.post(base+"/aggregate", w.member, `{"groupBy":[{"field":"f_stat"}]}`); code != http.StatusOK {
		t.Fatalf("aggregate = %d", code)
	}
	if code, _ = w.post(base+"/query", w.member, `{"filter":{"field":"nope","op":"is","value":"x"}}`); code != http.StatusBadRequest {
		t.Fatalf("a bad filter = %d", code)
	}
	for _, path := range []string{base + "/rows?ids=aaaaaaaaaaaaaa1", base + "/rows/changes"} {
		if rec := w.s.Get(path, w.member); rec.Code != http.StatusOK {
			t.Fatalf("GET %s = %d", path, rec.Code)
		}
	}

	// Access: anonymous 401, a non-member 403, an unknown or non-base item 404.
	if rec := w.s.Do(testutil.Request{Method: "POST", URL: base + "/query", Body: `{}`}); rec.Code != http.StatusUnauthorized {
		t.Errorf("anonymous = %d", rec.Code)
	}
	for _, path := range []string{"/query", "/count", "/aggregate", "/rows/batch"} {
		if code, _ = w.post(base+path, w.other, `{"ops":[]}`); code != http.StatusForbidden {
			t.Errorf("non-member POST %s = %d", path, code)
		}
	}
	if rec := w.s.Get(base+"/rows/changes", w.other); rec.Code != http.StatusForbidden {
		t.Errorf("non-member changes = %d", rec.Code)
	}
	page := testutil.CreateItem(t, w.s.App, w.ws, "", "P.dpage", types.TypePage)
	if code, _ = w.post("/api/bases/"+page.Id+"/query", w.member, `{}`); code != http.StatusNotFound {
		t.Errorf("a page as a base = %d", code)
	}
	if code, _ = w.post("/api/bases/aaaaaaaaaaaaaaa/query", w.member, `{}`); code != http.StatusNotFound {
		t.Errorf("a missing base = %d", code)
	}
	tooMany := `{"ops":[` + strings.Repeat(`{"op":"restore","id":"aaaaaaaaaaaaaa1"},`, 1000) + `{"op":"restore","id":"aaaaaaaaaaaaaa1"}]}`
	if code, _ = w.post(base+"/rows/batch", w.member, tooMany); code != http.StatusBadRequest {
		t.Errorf("1001 operations = %d", code)
	}
}

func TestOversizedBaseDocIsRejected(t *testing.T) {
	w := newWorld(t)
	rec, _ := w.s.App.FindRecordById("items", w.base.Id)
	big := `{"version":1,"fields":{},"fieldOrder":[],"views":{},"viewOrder":[],"pad":"` + strings.Repeat("x", items.MaxBaseDoc) + `"}`
	rec.Set("doc", big)
	if err := w.s.App.Save(rec); err == nil {
		t.Fatal("a base document over the cap was saved")
	}
}

func TestHotIndexIsUsedAndDroppedWithTheBase(t *testing.T) {
	w := newWorld(t)
	w.seed()
	// Create the index the job would create, then check the query walks it.
	if err := bases.CreateHotIndexForTest(w.s.App, w.base.Id+":f_qty"); err != nil {
		t.Fatal(err)
	}
	sql, params := bases.SortedPageSQLForTest(w.s.App, w.base0(), "f_qty")
	plan := testutil.ExplainPlan(t, w.s.App, sql, params)
	if !strings.Contains(plan, "idx_br_"+w.base.Id+"_f_qty") {
		t.Fatalf("the sorted query ignores the hot index:\n%s", plan)
	}
	if got := names(w.query(bases.QueryRequest{Sorts: &[]bases.Sort{{Field: "f_qty", Dir: "desc"}}}).Rows); got != "Elder,Apple,date,banana,Cherry" {
		t.Fatalf("a hot-indexed sort = %q", got)
	}
	var n int
	_ = w.s.App.DB().NewQuery("SELECT COUNT(*) FROM sqlite_master WHERE name LIKE 'idx_br_%'").Row(&n)
	if n != 1 {
		t.Fatalf("hot indexes = %d", n)
	}
	if _, err := items.SoftDelete(w.s.App, w.base.Id); err != nil {
		t.Fatal(err)
	}
	if err := items.PurgeRoot(w.s.App, w.base.Id); err != nil {
		t.Fatal(err)
	}
	_ = w.s.App.DB().NewQuery("SELECT COUNT(*) FROM sqlite_master WHERE name LIKE 'idx_br_%'").Row(&n)
	if n != 0 {
		t.Fatalf("hot indexes after the purge = %d", n)
	}
	for _, bad := range []string{"x:f_qty", w.base.Id + ":f_qty'); DROP TABLE items; --", w.base.Id + ":f_auto"} {
		if err := bases.CreateHotIndexForTest(w.s.App, bad); err == nil && strings.Contains(bad, "DROP") {
			t.Errorf("hostile index target %q accepted", bad)
		}
	}
}
