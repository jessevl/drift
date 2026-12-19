// @file pages_test.go
// @description Tests the page history endpoints against a temporary PocketBase app: list paging with the virtual current row, doc and text output, labels and deletes, restore through the save path (derived fields, links, activity, realtime event, undo), the permission matrix, edit-session coalescing through the patch endpoint, and the list query's index use.
package versions_test

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tests"

	"drift/internal/blobs"
	"drift/internal/doclog"
	"drift/internal/items"
	"drift/internal/patch"
	"drift/internal/testutil"
	"drift/internal/versions"
	"drift/internal/workspaces"
)

type pageWorld struct {
	t               *testing.T
	s               *testutil.Server
	tr              *doclog.Tracker
	ws              *core.Record
	mila, jo        *core.Record
	token, joToken  string
	outsider        string
	updateEvents    int
	clock           time.Time
	queuedSnapshots int
}

func newPageWorld(t *testing.T) *pageWorld {
	w := &pageWorld{t: t, clock: time.Now()}
	s := testutil.NewServer(t, func(app *tests.TestApp) {
		workspaces.RegisterHooks(app)
		items.RegisterHooks(app)
		store := blobs.NewStore(app)
		w.tr = doclog.New(app, store)
		w.tr.Now = func() time.Time { return w.clock }
		w.tr.Enqueue = func(core.App, string, string, string) { w.queuedSnapshots++ }
		app.OnRecordAfterUpdateSuccess("items").BindFunc(func(e *core.RecordEvent) error {
			w.updateEvents++
			return e.Next()
		})
		app.OnServe().BindFunc(func(se *core.ServeEvent) error {
			versions.RegisterRoutes(se.Router)
			patch.RegisterRoutes(se.Router)
			return se.Next()
		})
	})
	w.s = s
	w.mila = testutil.CreateUser(t, s.App, "mila@example.com")
	w.jo = testutil.CreateUser(t, s.App, "jo@example.com")
	out := testutil.CreateUser(t, s.App, "out@example.com")
	w.ws = testutil.CreateWorkspace(t, s.App, w.mila, "Team")
	testutil.AddMember(t, s.App, w.ws, w.jo, "member")
	w.token, w.joToken, w.outsider = testutil.Token(t, w.mila), testutil.Token(t, w.jo), testutil.Token(t, out)
	return w
}

// para is a paragraph block; its order follows its id's first letter (a, b, c...) so documents list in a fixed order.
func para(id, text string) string {
	return fmt.Sprintf(`%q:{"id":%q,"type":"Paragraph","meta":{"order":%d,"depth":0},"value":[{"id":"e%s","type":"paragraph","children":[{"text":%q}],"props":{}}]}`, id, id, int(id[0]-'a'), id, text)
}

func (w *pageWorld) do(method, url, token, body string) *httptest.ResponseRecorder {
	return w.s.Do(testutil.Request{Method: method, URL: url, Token: token, Body: body})
}

func (w *pageWorld) newPage(name, doc string) *core.Record {
	p := testutil.CreateItem(w.t, w.s.App, w.ws, "", name, "page")
	w.save(p.Id, w.mila, doc)
	return p
}

func (w *pageWorld) save(id string, user *core.Record, doc string) {
	w.t.Helper()
	rec, err := w.s.App.FindRecordById("items", id)
	if err != nil {
		w.t.Fatal(err)
	}
	rec.Set("doc", doc)
	rec.Set("updatedBy", user.Id)
	if err := w.s.App.Save(rec); err != nil {
		w.t.Fatal(err)
	}
}

// snapshot takes an automatic snapshot of the committed document and moves the clock a minute on.
func (w *pageWorld) snapshot(id string) {
	w.t.Helper()
	w.clock = w.clock.Add(time.Minute)
	if err := w.tr.Snapshot(w.t.Context(), id, "auto"); err != nil {
		w.t.Fatal(err)
	}
}

type listing struct {
	Versions []versions.PageVersion `json:"versions"`
	Next     string                 `json:"next"`
}

func (w *pageWorld) list(id, query string) listing {
	w.t.Helper()
	rec := w.do(http.MethodGet, "/api/items/"+id+"/versions"+query, w.token, "")
	if rec.Code != http.StatusOK {
		w.t.Fatalf("list: %d %s", rec.Code, rec.Body)
	}
	var out listing
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
		w.t.Fatal(err)
	}
	return out
}

func TestPageListPagesAndStartsWithTheVirtualCurrentVersion(t *testing.T) {
	w := newPageWorld(t)
	p := w.newPage("Long", "{"+para("a", "v0")+"}")
	for i := 1; i <= 60; i++ {
		w.save(p.Id, w.mila, "{"+para("a", fmt.Sprintf("version %d", i))+"}")
		w.snapshot(p.Id)
	}
	first := w.list(p.Id, "")
	if len(first.Versions) != 51 || !first.Versions[0].Current || first.Versions[0].ID != "current" {
		t.Fatalf("want current + 50 snapshots, got %d (first %+v)", len(first.Versions), first.Versions[0])
	}
	if first.Next == "" || first.Versions[1].Current {
		t.Fatalf("a second page was expected, next=%q", first.Next)
	}
	second := w.list(p.Id, "?after="+first.Next)
	if len(second.Versions) != 10 || second.Next != "" {
		t.Fatalf("second page: %d rows, next %q", len(second.Versions), second.Next)
	}
	if second.Versions[0].ID == first.Versions[50].ID {
		t.Error("the cursor row must not repeat")
	}
	if got := first.Versions[1]; got.CreatedByName == "" || len(got.Editors) != 1 || got.Editors[0].ID != w.mila.Id || got.Blocks != 1 || got.TextLen == 0 {
		t.Errorf("snapshot metadata incomplete: %+v", got)
	}
}

func TestPageListQueryUsesTheItemCreatedIndex(t *testing.T) {
	w := newPageWorld(t)
	p := w.newPage("Plan", "{"+para("a", "x")+"}")
	w.snapshot(p.Id)
	for _, c := range []struct{ name, clause string }{
		{"first page", ""},
		{"later page", "AND (v.created, v.rowid) < (SELECT created, rowid FROM doc_versions WHERE id = {:after} AND item = {:item})"},
	} {
		query := fmt.Sprintf(`SELECT v.id FROM doc_versions v WHERE v.item = {:item} %s ORDER BY v.created DESC, v.rowid DESC LIMIT {:limit}`, c.clause)
		plan := testutil.ExplainPlan(t, w.s.App, query, dbx.Params{"item": p.Id, "after": "x", "limit": 51})
		if !strings.Contains(plan, "idx_doc_versions_item") || strings.Contains(plan, "USE TEMP B-TREE") {
			t.Errorf("%s: want an index walk without a sort, plan:\n%s", c.name, plan)
		}
	}
}

func TestPageDocAndTextOfASnapshot(t *testing.T) {
	w := newPageWorld(t)
	p := w.newPage("Doc", "{"+para("a", "first line")+"}")
	w.snapshot(p.Id)
	w.save(p.Id, w.jo, "{"+para("a", "first line")+","+para("b", "second line")+"}")
	vid := w.list(p.Id, "").Versions[1].ID

	rec := w.do(http.MethodGet, "/api/items/"+p.Id+"/versions/"+vid+"/doc", w.token, "")
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), "first line") || strings.Contains(rec.Body.String(), "second line") {
		t.Fatalf("doc: %d %s", rec.Code, rec.Body)
	}
	if cc := rec.Header().Get("Cache-Control"); !strings.Contains(cc, "immutable") {
		t.Errorf("a snapshot is immutable, Cache-Control=%q", cc)
	}
	rec = w.do(http.MethodGet, "/api/items/"+p.Id+"/versions/current/text", w.token, "")
	if rec.Code != http.StatusOK || strings.TrimSpace(rec.Body.String()) != "first line\nsecond line" {
		t.Fatalf("current text: %d %q", rec.Code, rec.Body)
	}
	if rec = w.do(http.MethodGet, "/api/items/"+p.Id+"/versions/nope/doc", w.token, ""); rec.Code != http.StatusNotFound {
		t.Errorf("unknown snapshot: %d", rec.Code)
	}
}

func TestLabelDeleteAndNamedRules(t *testing.T) {
	w := newPageWorld(t)
	p := w.newPage("Names", "{"+para("a", "one")+"}")
	w.snapshot(p.Id)
	w.save(p.Id, w.mila, "{"+para("a", "two")+"}")
	w.snapshot(p.Id)
	rows := w.list(p.Id, "").Versions // current, newest, oldest
	newest, oldest := rows[1].ID, rows[2].ID

	rec := w.do(http.MethodPatch, "/api/items/"+p.Id+"/versions/"+oldest, w.token, `{"label":"Draft one"}`)
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"kind":"named"`) {
		t.Fatalf("label: %d %s", rec.Code, rec.Body)
	}
	rec = w.do(http.MethodPatch, "/api/items/"+p.Id+"/versions/"+oldest, w.token, `{"label":""}`)
	if !strings.Contains(rec.Body.String(), `"kind":"auto"`) {
		t.Errorf("an empty label returns a named version to auto: %s", rec.Body)
	}
	if rec = w.do(http.MethodPatch, "/api/items/"+p.Id+"/versions/"+oldest, w.token, `{"label":"`+strings.Repeat("x", 201)+`"}`); rec.Code != http.StatusBadRequest {
		t.Errorf("a long label: %d", rec.Code)
	}

	rec = w.do(http.MethodPost, "/api/items/"+p.Id+"/versions", w.joToken, `{"label":"Before review"}`)
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), "Before review") {
		t.Fatalf("named: %d %s", rec.Code, rec.Body)
	}
	if rec = w.do(http.MethodPost, "/api/items/"+p.Id+"/versions", w.joToken, `{"label":" "}`); rec.Code != http.StatusBadRequest {
		t.Errorf("a named version needs a name: %d", rec.Code)
	}
	var named struct {
		Version versions.PageVersion `json:"version"`
	}
	_ = json.Unmarshal(w.do(http.MethodPost, "/api/items/"+p.Id+"/versions", w.joToken, `{"label":"Again"}`).Body.Bytes(), &named)

	latest := w.list(p.Id, "").Versions[1].ID
	if rec = w.do(http.MethodDelete, "/api/items/"+p.Id+"/versions/"+latest, w.token, ""); rec.Code != http.StatusBadRequest {
		t.Errorf("the latest version cannot be deleted: %d", rec.Code)
	}
	if rec = w.do(http.MethodDelete, "/api/items/"+p.Id+"/versions/"+newest, w.token, ""); rec.Code != http.StatusNoContent {
		t.Fatalf("delete: %d %s", rec.Code, rec.Body)
	}
	if rec = w.do(http.MethodGet, "/api/items/"+p.Id+"/versions/"+newest+"/doc", w.token, ""); rec.Code != http.StatusNotFound {
		t.Errorf("a deleted snapshot is 404: %d", rec.Code)
	}
	var refs, rows2 int
	_ = w.s.App.DB().NewQuery(`SELECT COUNT(*) FROM doc_versions WHERE item = {:i}`).Bind(dbx.Params{"i": p.Id}).Row(&rows2)
	_ = w.s.App.DB().NewQuery(`SELECT SUM(refCount) FROM blobs WHERE mime = {:m}`).Bind(dbx.Params{"m": doclog.Mime}).Row(&refs)
	if rows2 != 3 || refs != 3 {
		t.Errorf("after the delete there should be 3 snapshots on 3 blob references (two named rows share a blob), got %d and %d", rows2, refs)
	}
}

func TestRestoreRecomputesEverythingAndCanBeUndone(t *testing.T) {
	w := newPageWorld(t)
	target := w.newPage("Target", "{"+para("t", "target")+"}")
	p := w.newPage("Restore", "{"+para("a", "old text")+","+fmt.Sprintf(`"l":{"id":"l","type":"Paragraph","meta":{"order":1,"depth":0},"value":[{"id":"el","type":"paragraph","children":[{"text":"see "},{"type":"internal-link","props":{"linkedId":"%s"},"children":[{"text":"target"}]}]}]}`, target.Id)+"}")
	w.snapshot(p.Id)
	w.save(p.Id, w.jo, "{"+para("a", "brand new words")+"}")
	w.snapshot(p.Id)
	w.save(p.Id, w.jo, "{"+para("a", "unsaved latest edit")+"}") // not snapshotted: the restore point must catch it

	old := w.list(p.Id, "").Versions[2].ID // current, snapshot 2, snapshot 1
	w.updateEvents = 0
	var editedBefore int
	_ = w.s.App.DB().NewQuery(`SELECT COUNT(*) FROM activity WHERE item = {:i} AND action = 'edited'`).Bind(dbx.Params{"i": p.Id}).Row(&editedBefore)
	rec := w.do(http.MethodPost, "/api/items/"+p.Id+"/versions/"+old+"/restore", w.token, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("restore: %d %s", rec.Code, rec.Body)
	}
	var out map[string]any
	_ = json.Unmarshal(rec.Body.Bytes(), &out)
	if _, has := out["doc"]; has || out["restorePoint"] == "" || out["restorePoint"] == nil {
		t.Fatalf("response must carry the restore point and no doc: %v", out)
	}
	if w.updateEvents == 0 {
		t.Error("a restore must raise the normal record update event")
	}

	rec2, _ := w.s.App.FindRecordById("items", p.Id)
	if !strings.Contains(rec2.GetString("docText"), "old text") || strings.Contains(rec2.GetString("docText"), "unsaved") {
		t.Errorf("docText not recomputed: %q", rec2.GetString("docText"))
	}
	if !strings.Contains(rec2.GetString("excerpt"), "old text") || rec2.GetInt("size") == 0 {
		t.Errorf("excerpt/size not recomputed: %q %d", rec2.GetString("excerpt"), rec2.GetInt("size"))
	}
	if m := rec2.GetString("meta"); !strings.Contains(m, `"restored"`) || !strings.Contains(m, w.mila.Id) {
		t.Errorf("other open editors learn of the restore through meta.restored, meta=%s", m)
	}
	var links int
	_ = w.s.App.DB().NewQuery(`SELECT COUNT(*) FROM item_links WHERE source = {:s} AND target = {:t}`).Bind(dbx.Params{"s": p.Id, "t": target.Id}).Row(&links)
	if links != 1 {
		t.Errorf("item_links not rebuilt: %d", links)
	}
	var restored, edited int
	_ = w.s.App.DB().NewQuery(`SELECT COUNT(*) FROM activity WHERE item = {:i} AND action = 'restored' AND actor = {:a}`).Bind(dbx.Params{"i": p.Id, "a": w.mila.Id}).Row(&restored)
	_ = w.s.App.DB().NewQuery(`SELECT COUNT(*) FROM activity WHERE item = {:i} AND action = 'edited'`).Bind(dbx.Params{"i": p.Id}).Row(&edited)
	if restored != 1 || edited != editedBefore {
		t.Errorf("restore logs one restored row and no edit session: restored=%d edited=%d", restored, edited)
	}
	var points int
	_ = w.s.App.DB().NewQuery(`SELECT COUNT(*) FROM doc_versions WHERE item = {:i} AND kind = 'restore-point'`).Bind(dbx.Params{"i": p.Id}).Row(&points)
	if points != 1 {
		t.Errorf("one restore point expected, got %d", points)
	}

	// Undo: restore the restore point.
	undo := w.do(http.MethodPost, "/api/items/"+p.Id+"/versions/"+out["restorePoint"].(string)+"/restore", w.token, "")
	if undo.Code != http.StatusOK {
		t.Fatalf("undo: %d %s", undo.Code, undo.Body)
	}
	rec2, _ = w.s.App.FindRecordById("items", p.Id)
	if !strings.Contains(rec2.GetString("docText"), "unsaved latest edit") {
		t.Errorf("undo should bring back the latest edit, docText=%q", rec2.GetString("docText"))
	}

	if rec := w.do(http.MethodPost, "/api/items/"+p.Id+"/versions/gone/restore", w.token, ""); rec.Code != http.StatusNotFound {
		t.Errorf("restoring a thinned id: %d", rec.Code)
	}
	cur := w.do(http.MethodPost, "/api/items/"+p.Id+"/versions/"+out["restorePoint"].(string)+"/restore", w.token, "")
	if cur.Code != http.StatusBadRequest {
		t.Errorf("restoring what is already current: %d", cur.Code)
	}
}

func TestPermissionMatrix(t *testing.T) {
	w := newPageWorld(t)
	p := w.newPage("Secret", "{"+para("a", "text")+"}")
	w.snapshot(p.Id)
	vid := w.list(p.Id, "").Versions[1].ID
	calls := []struct{ method, url, body string }{
		{http.MethodGet, "/api/items/" + p.Id + "/versions", ""},
		{http.MethodGet, "/api/items/" + p.Id + "/versions/" + vid + "/doc", ""},
		{http.MethodGet, "/api/items/" + p.Id + "/versions/" + vid + "/text", ""},
		{http.MethodPost, "/api/items/" + p.Id + "/versions", `{"label":"x"}`},
		{http.MethodPatch, "/api/items/" + p.Id + "/versions/" + vid, `{"label":"x"}`},
		{http.MethodDelete, "/api/items/" + p.Id + "/versions/" + vid, ""},
		{http.MethodPost, "/api/items/" + p.Id + "/versions/checkpoint", ""},
		{http.MethodPost, "/api/items/" + p.Id + "/versions/" + vid + "/restore", ""},
	}
	for _, c := range calls {
		if rec := w.do(c.method, c.url, "", c.body); rec.Code != http.StatusUnauthorized {
			t.Errorf("%s %s without a token: %d", c.method, c.url, rec.Code)
		}
		if rec := w.do(c.method, c.url, w.outsider, c.body); rec.Code != http.StatusForbidden {
			t.Errorf("%s %s as an outsider: %d", c.method, c.url, rec.Code)
		}
	}
	if rec := w.do(http.MethodGet, "/api/items/"+p.Id+"/versions", w.joToken, ""); rec.Code != http.StatusOK {
		t.Errorf("a member reads: %d", rec.Code)
	}
}

func TestCheckpointQueuesOnlyDirtyPages(t *testing.T) {
	w := newPageWorld(t)
	p := w.newPage("Leave", "{"+para("a", "text")+"}")
	before := w.queuedSnapshots
	if rec := w.do(http.MethodPost, "/api/items/"+p.Id+"/versions/checkpoint", w.token, ""); rec.Code != http.StatusNoContent {
		t.Fatalf("checkpoint: %d", rec.Code)
	}
	if w.queuedSnapshots != before+1 {
		t.Error("a dirty page should queue a leave snapshot")
	}
	w.do(http.MethodPost, "/api/items/"+p.Id+"/versions/checkpoint", w.token, "") // idempotent: already queued
	if w.queuedSnapshots != before+1 {
		t.Error("the second checkpoint must not queue again")
	}
}

func TestFilesKeepTheirOwnVersionBehaviour(t *testing.T) {
	w := newPageWorld(t)
	f := testutil.CreateItem(t, w.s.App, w.ws, "", "plain.txt", "file")
	rec := w.do(http.MethodGet, "/api/items/"+f.Id+"/versions", w.token, "")
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"versions":[`) {
		t.Fatalf("file list: %d %s", rec.Code, rec.Body)
	}
	if rec := w.do(http.MethodPost, "/api/items/"+f.Id+"/versions", w.token, `{"label":"x"}`); rec.Code != http.StatusNotFound {
		t.Errorf("named snapshots are for documents: %d", rec.Code)
	}
}

func TestFiveHundredPatchesByOnePersonAreOneEditedRow(t *testing.T) {
	w := newPageWorld(t)
	p := w.newPage("Busy", "{"+para("a", "start")+"}")
	var before int64 = w.tr.Writes.Load()
	for i := 0; i < 500; i++ {
		body := fmt.Sprintf(`{"blocks":{"a":{"id":"a","type":"Paragraph","meta":{"order":0,"depth":0},"value":[{"id":"ea","type":"paragraph","children":[{"text":"edit %d"}],"props":{}}]}}}`, i)
		if rec := w.do(http.MethodPatch, "/api/items/"+p.Id+"/patch", w.joToken, body); rec.Code != http.StatusOK {
			t.Fatalf("patch %d: %d %s", i, rec.Code, rec.Body)
		}
		w.clock = w.clock.Add(100 * time.Millisecond)
	}
	if writes := w.tr.Writes.Load() - before; writes > 3 {
		t.Errorf("500 patches made %d edit-path writes", writes)
	}
	var rows int
	_ = w.s.App.DB().NewQuery(`SELECT COUNT(*) FROM activity WHERE item = {:i} AND action = 'edited' AND actor = {:a}`).Bind(dbx.Params{"i": p.Id, "a": w.jo.Id}).Row(&rows)
	if rows != 1 {
		t.Errorf("one edited row for jo expected, got %d", rows)
	}
	// A second person gets a second row.
	body := `{"blocks":{"b":{"id":"b","type":"Paragraph","meta":{"order":1,"depth":0},"value":[{"id":"eb","type":"paragraph","children":[{"text":"mila"}],"props":{}}]}}}`
	w.do(http.MethodPatch, "/api/items/"+p.Id+"/patch", w.token, body)
	_ = w.s.App.DB().NewQuery(`SELECT COUNT(*) FROM activity WHERE item = {:i} AND action = 'edited'`).Bind(dbx.Params{"i": p.Id}).Row(&rows)
	if rows < 2 {
		t.Errorf("a second editor needs a second row, have %d", rows)
	}
}

// Two devices edit different blocks while offline and reconnect one after the other: each sends only the blocks it changed (the
// patch endpoint), so both edits land, and a snapshot taken afterwards holds both while the first snapshot stays as it was.
func TestTwoDevicesOfflineEditsToDifferentBlocksBothSurviveInASnapshot(t *testing.T) {
	w := newPageWorld(t)
	p := w.newPage("Plan", "{"+para("a", "one")+","+para("b", "two")+","+para("c", "three")+"}")
	w.snapshot(p.Id)

	blockPatch := func(id, text string) string {
		return fmt.Sprintf(`{"blocks":{%q:{"id":%q,"type":"Paragraph","meta":{"order":%d,"depth":0},"value":[{"id":"e%s","type":"paragraph","children":[{"text":%q}],"props":{}}]}}}`, id, id, int(id[0]-'a'), id, text)
	}
	// Mila's device reconnects first, then Jo's, five minutes later: neither knows the other's edit.
	if rec := w.do(http.MethodPatch, "/api/items/"+p.Id+"/patch", w.token, blockPatch("a", "one from the laptop")); rec.Code != http.StatusOK {
		t.Fatalf("laptop patch: %d %s", rec.Code, rec.Body)
	}
	w.clock = w.clock.Add(5 * time.Minute)
	if rec := w.do(http.MethodPatch, "/api/items/"+p.Id+"/patch", w.joToken, blockPatch("c", "three from the phone")); rec.Code != http.StatusOK {
		t.Fatalf("phone patch: %d %s", rec.Code, rec.Body)
	}
	w.snapshot(p.Id)

	text := w.do(http.MethodGet, "/api/items/"+p.Id+"/versions/current/text", w.token, "")
	if got := strings.TrimSpace(text.Body.String()); got != "one from the laptop\ntwo\nthree from the phone" {
		t.Fatalf("current page after both patches: %q", got)
	}
	listed := w.list(p.Id, "").Versions
	if len(listed) < 3 {
		t.Fatalf("want the current row and two snapshots, got %d", len(listed))
	}
	// The newest real snapshot (right after the virtual current row) holds both edits; the first one still holds the original.
	newest := w.do(http.MethodGet, "/api/items/"+p.Id+"/versions/"+listed[1].ID+"/doc", w.token, "")
	if body := newest.Body.String(); !strings.Contains(body, "one from the laptop") || !strings.Contains(body, "three from the phone") {
		t.Errorf("the snapshot lost an edit: %s", body)
	}
	oldest := w.do(http.MethodGet, "/api/items/"+p.Id+"/versions/"+listed[len(listed)-1].ID+"/doc", w.token, "")
	if body := oldest.Body.String(); strings.Contains(body, "from the laptop") || strings.Contains(body, "from the phone") {
		t.Errorf("the first snapshot must stay as it was: %s", body)
	}
}
