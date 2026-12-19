// @file comments_test.go
// @description Tests of record comments (thread, mentions, notifications to the mentioned and to the people in the thread, edit and delete by the author only, resolve, counts, history, purge with the row), long-text mentions, tasks made from a row, the records that link to a page, and the row search of ⌘K.
package bases_test

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/bases"
	"drift/internal/testutil"
)

const rowA = "aaaaaaaaaaaaaa1"

type unread struct {
	Kind  string `db:"kind"`
	Title string `db:"title"`
}

func notificationsOf(t *testing.T, app core.App, user string) []unread {
	t.Helper()
	var out []unread
	if err := app.DB().NewQuery("SELECT kind, title FROM notifications WHERE user = {:u} ORDER BY created, kind").Bind(dbx.Params{"u": user}).All(&out); err != nil {
		t.Fatal(err)
	}
	return out
}

func (w *world) do(method, path, token, body string) (int, map[string]json.RawMessage) {
	w.t.Helper()
	rec := w.s.Do(testutil.Request{Method: method, URL: path, Token: token, Body: body})
	var out map[string]json.RawMessage
	_ = json.Unmarshal(rec.Body.Bytes(), &out)
	return rec.Code, out
}

func TestRowCommentsThreadMentionsAndNotifications(t *testing.T) {
	w := newWorld(t)
	ana := testutil.CreateUser(t, w.s.App, "ana@example.com")
	testutil.AddMember(t, w.s.App, w.ws, ana, "member")
	anaToken := testutil.Token(t, ana)
	w.apply(bases.Op{Op: "create", ID: rowA, Cells: map[string]bases.CellIn{"f_name": cell("Launch", hlc(10, "aa"))}})
	thread := "/api/bases/" + w.base.Id + "/rows/" + rowA + "/comments"

	code, out := w.post(thread, w.member, `{"body":"Over to you @[Ana](user:`+ana.Id+`), see @[Plan](item:abcdefghijklmno)"}`)
	if code != http.StatusOK {
		t.Fatalf("add = %d %s", code, out)
	}
	var first bases.Comment
	_ = json.Unmarshal(out["comment"], &first)
	if len(first.Mentions) != 1 || first.Mentions[0] != ana.Id {
		t.Fatalf("mentions = %v", first.Mentions)
	}
	if got := notificationsOf(t, w.s.App, ana.Id); len(got) != 1 || got[0].Kind != "mention" || got[0].Title != "Budget › Launch" {
		t.Fatalf("Ana's notifications = %+v", got)
	}
	if got := notificationsOf(t, w.s.App, w.user.Id); len(got) != 0 {
		t.Fatalf("the author was notified: %+v", got)
	}

	// Ana answers: the author takes part in the thread and hears about it.
	if code, out := w.post(thread, anaToken, `{"body":"On it"}`); code != http.StatusOK {
		t.Fatalf("reply = %d %s", code, out)
	}
	if got := notificationsOf(t, w.s.App, w.user.Id); len(got) != 1 || got[0].Kind != "comment" {
		t.Fatalf("the author's notifications = %+v", got)
	}

	// Outsiders see nothing; only the author edits or deletes; anyone resolves.
	if code, _ := w.do("GET", thread, w.other, ""); code != http.StatusForbidden {
		t.Errorf("an outsider read the thread: %d", code)
	}
	if code, _ := w.do("PATCH", thread+"/"+first.ID, anaToken, `{"body":"mine now"}`); code != http.StatusForbidden {
		t.Errorf("someone else edited a comment: %d", code)
	}
	if code, _ := w.do("DELETE", thread+"/"+first.ID, anaToken, ""); code != http.StatusForbidden {
		t.Errorf("someone else deleted a comment: %d", code)
	}
	if code, out := w.do("PATCH", thread+"/"+first.ID, w.member, `{"body":"Edited"}`); code != http.StatusOK || !strings.Contains(string(out["comment"]), `"edited":"2`) {
		t.Errorf("edit = %d %s", code, out)
	}
	code, out = w.do("GET", "/api/bases/"+w.base.Id+"/comments/counts", w.member, "")
	if code != http.StatusOK || string(out["counts"]) != `{"`+rowA+`":2}` {
		t.Errorf("counts = %d %s", code, out["counts"])
	}
	if code, _ := w.do("PATCH", thread+"/"+first.ID, anaToken, `{"resolved":true}`); code != http.StatusOK {
		t.Errorf("resolve = %d", code)
	}
	if _, out := w.do("GET", "/api/bases/"+w.base.Id+"/comments/counts", w.member, ""); string(out["counts"]) != `{"`+rowA+`":1}` {
		t.Errorf("a resolved comment still counts: %s", out["counts"])
	}

	// The thread, in order; the history holds both comments.
	_, out = w.do("GET", thread, w.member, "")
	var list []bases.Comment
	_ = json.Unmarshal(out["comments"], &list)
	if len(list) != 2 || list[0].Body != "Edited" || list[0].Resolved == "" || list[1].Body != "On it" {
		t.Fatalf("thread = %+v", list)
	}
	events, err := bases.History(w.s.App, w.base.Id, rowA, 50)
	if err != nil {
		t.Fatal(err)
	}
	comments := 0
	for _, e := range events {
		if e.Field == "_comment" {
			comments++
		}
	}
	if comments != 2 {
		t.Errorf("history holds %d comments", comments)
	}

	// Deleting a comment takes its notifications along.
	if code, _ := w.do("DELETE", thread+"/"+first.ID, w.member, ""); code != http.StatusNoContent {
		t.Errorf("delete = %d", code)
	}
	if got := notificationsOf(t, w.s.App, ana.Id); len(got) != 0 {
		t.Errorf("Ana keeps %+v", got)
	}
	if code, _ := w.post("/api/bases/"+w.base.Id+"/rows/zzzzzzzzzzzzzzz/comments", w.member, `{"body":"x"}`); code != http.StatusNotFound {
		t.Errorf("a comment on a missing row = %d", code)
	}
	if code, _ := w.post(thread, w.member, `{"body":"   "}`); code != http.StatusBadRequest {
		t.Errorf("an empty comment = %d", code)
	}
}

func TestCommentsArePurgedWithTheirRow(t *testing.T) {
	w := newWorld(t)
	w.apply(bases.Op{Op: "create", ID: rowA, Cells: map[string]bases.CellIn{"f_name": cell("Gone", hlc(10, "aa"))}})
	if _, err := bases.AddComment(w.s.App, w.base0(), w.user.Id, rowA, "note"); err != nil {
		t.Fatal(err)
	}
	w.apply(bases.Op{Op: "delete", ID: rowA, HLC: hlc(20, "aa")})
	if _, err := bases.PurgeTrashedRows(w.s.App, "2999-01-01 00:00:00.000Z"); err != nil {
		t.Fatal(err)
	}
	var n int
	if err := w.s.App.DB().NewQuery("SELECT COUNT(*) FROM base_row_comments").Row(&n); err != nil || n != 0 {
		t.Errorf("%d comments outlived their row (%v)", n, err)
	}
}

func TestLongTextMentionsNotifyOnce(t *testing.T) {
	w := newWorld(t)
	ana := testutil.CreateUser(t, w.s.App, "ana@example.com")
	testutil.AddMember(t, w.s.App, w.ws, ana, "member")
	w.base = w.newBase("Notes.dbase", `{"version":1,"primaryField":"f_name","fieldOrder":["f_name","f_body"],"fields":{"f_name":{"id":"f_name","name":"Name","type":"text"},"f_body":{"id":"f_body","name":"Body","type":"longText"}},"views":{},"viewOrder":[]}`)
	w.apply(bases.Op{Op: "create", ID: rowA, Cells: map[string]bases.CellIn{"f_name": cell("Plan", hlc(10, "aa")), "f_body": cell("Ask @ana@example.com first", hlc(10, "aa"))}})
	url := "/api/bases/" + w.base.Id + "/rows/" + rowA + "/mentions"
	body := `{"field":"f_body","users":["` + ana.Id + `","` + w.user.Id + `"]}`
	code, out := w.post(url, w.member, body)
	if code != http.StatusOK || string(out["notified"]) != `["`+ana.Id+`"]` {
		t.Fatalf("mentions = %d %s", code, out)
	}
	if _, out := w.post(url, w.member, body); string(out["notified"]) != `[]` {
		t.Errorf("a second save notified again: %s", out["notified"])
	}
	if code, _ := w.post(url, w.member, `{"field":"f_name","users":[]}`); code != http.StatusBadRequest {
		t.Errorf("a text field took mentions: %d", code)
	}
}

func TestRowTasksAndRecordsThatLinkToAPage(t *testing.T) {
	w := newWorld(t)
	page := testutil.CreateItem(t, w.s.App, w.ws, "", "Launch plan.dpage", "page")
	list := testutil.CreateItem(t, w.s.App, w.ws, "", "Todo.dtasks", "tasks")
	w.apply(bases.Op{Op: "create", ID: rowA, Cells: map[string]bases.CellIn{"f_name": cell("Launch", hlc(10, "aa")), "f_page": cell(page.Id, hlc(10, "aa"))}})

	col, err := w.s.App.FindCollectionByNameOrId("tasks")
	if err != nil {
		t.Fatal(err)
	}
	task := core.NewRecord(col)
	task.Set("workspace", w.ws.Id)
	task.Set("list", list.Id)
	task.Set("title", "Book the venue")
	task.Set("linkedItems", `[{"type":"row","id":"`+rowA+`","base":"`+w.base.Id+`","title":"Budget › Launch"}]`)
	if err := w.s.App.Save(task); err != nil {
		t.Fatal(err)
	}
	code, out := w.do("GET", "/api/bases/"+w.base.Id+"/rows/"+rowA+"/tasks", w.member, "")
	if code != http.StatusOK || !strings.Contains(string(out["tasks"]), `"title":"Book the venue"`) || !strings.Contains(string(out["tasks"]), `"listName":"Todo.dtasks"`) {
		t.Fatalf("tasks = %d %s", code, out)
	}
	if err := w.s.App.Delete(task); err != nil {
		t.Fatal(err)
	}
	if _, out := w.do("GET", "/api/bases/"+w.base.Id+"/rows/"+rowA+"/tasks", w.member, ""); string(out["tasks"]) != `[]` {
		t.Errorf("a deleted task is still listed: %s", out["tasks"])
	}

	code, out = w.do("GET", "/api/items/"+page.Id+"/base-rows", w.member, "")
	if code != http.StatusOK || !strings.Contains(string(out["rows"]), `"title":"Launch"`) || !strings.Contains(string(out["rows"]), `"baseName":"Budget"`) {
		t.Fatalf("linked rows = %d %s", code, out)
	}
	if code, _ := w.do("GET", "/api/items/"+page.Id+"/base-rows", w.other, ""); code != http.StatusForbidden {
		t.Errorf("an outsider listed the records: %d", code)
	}
}

func TestSearchRowsGroupsByBaseWithASnippet(t *testing.T) {
	w := newWorld(t)
	w.apply(
		bases.Op{Op: "create", ID: rowA, Cells: map[string]bases.CellIn{"f_name": cell("Venue booking", hlc(10, "aa")), "f_url": cell("https://example.com/<venue>", hlc(10, "aa"))}},
		bases.Op{Op: "create", ID: "aaaaaaaaaaaaaa2", Cells: map[string]bases.CellIn{"f_name": cell("Catering", hlc(10, "aa"))}},
	)
	hits, err := bases.SearchRows(w.s.App, bases.RowSearch{Workspace: w.ws.Id, Query: "VENUE", Limit: 10})
	if err != nil {
		t.Fatal(err)
	}
	if len(hits) != 1 || hits[0].Title != "Venue booking" || hits[0].BaseName != "Budget" || hits[0].Snippet != "<mark>Venue</mark> booking" {
		t.Fatalf("hits = %+v", hits)
	}
	if hits, _ := bases.SearchRows(w.s.App, bases.RowSearch{Workspace: "otherworkspace1", Query: "venue", Limit: 10}); len(hits) != 0 {
		t.Errorf("another workspace found %+v", hits)
	}
	if hits, _ := bases.SearchRows(w.s.App, bases.RowSearch{Workspace: w.ws.Id, Query: "ve", Limit: 10}); len(hits) != 0 {
		t.Errorf("two letters found %+v", hits)
	}
	w.apply(bases.Op{Op: "delete", ID: rowA, HLC: hlc(20, "aa")})
	if hits, _ := bases.SearchRows(w.s.App, bases.RowSearch{Workspace: w.ws.Id, Query: "venue", Limit: 10}); len(hits) != 0 {
		t.Errorf("a trashed row was found: %+v", hits)
	}
	// One MATCH per base on (base, search): the index serves both columns.
	plan := testutil.ExplainPlan(t, w.s.App, `SELECT r.id, r.base FROM base_rows r WHERE r.rowid IN (SELECT rowid FROM base_rows_fts WHERE base_rows_fts MATCH {:m})
		AND r.base = {:b} AND r.deleted = '' LIMIT 10`, dbx.Params{"m": `base : "` + w.base.Id + `" AND search : "venue"`, "b": w.base.Id})
	if !strings.Contains(plan, "VIRTUAL TABLE INDEX") || strings.Contains(plan, "SCAN r") {
		t.Errorf("the per-base row search does not start from the trigram index:\n%s", plan)
	}

	// With more than 20 bases, one MATCH over the search column joined to the visible bases finds them all.
	w.apply(bases.Op{Op: "restore", ID: rowA, HLC: hlc(30, "aa")})
	for i := 0; i < 21; i++ {
		w.newBase(fmt.Sprintf("Empty %d.dbase", i), clientsDoc)
	}
	if hits, err := bases.SearchRows(w.s.App, bases.RowSearch{Workspace: w.ws.Id, Query: "venue", Limit: 10}); err != nil || len(hits) != 1 || hits[0].Title != "Venue booking" {
		t.Fatalf("with many bases: %+v (%v)", hits, err)
	}
	plan = testutil.ExplainPlan(t, w.s.App, `SELECT r.id FROM base_rows_fts f JOIN base_rows r ON r.rowid = f.rowid JOIN items b ON b.id = r.base
		WHERE base_rows_fts MATCH {:m} AND r.workspace = {:ws} AND r.deleted = '' AND b.workspace = {:ws} AND b.deleted = '' LIMIT 10`, dbx.Params{"m": `search : "venue"`, "ws": w.ws.Id})
	if !strings.Contains(plan, "VIRTUAL TABLE INDEX") || strings.Contains(plan, "SCAN r") || strings.Contains(plan, "SCAN b") {
		t.Errorf("the workspace-wide row search does not start from the trigram index:\n%s", plan)
	}
}
