// @file home_http_test.go
// @description Tests the endpoints behind Home and the side panel: item state, Recent/Starred/Pinned, suggestions, backlinks, the trash listing, and the activity the item actions write.
package items_test

import (
	"fmt"
	"net/http"
	"net/url"
	"testing"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/testutil"
)

func (a *api) idsOf(resp map[string]any) []string {
	a.t.Helper()
	var out []string
	for _, it := range resp["items"].([]any) {
		m := it.(map[string]any)
		if item, ok := m["item"].(map[string]any); ok {
			out = append(out, item["id"].(string))
		} else {
			out = append(out, m["id"].(string))
		}
	}
	return out
}

func (a *api) get(path string) map[string]any {
	a.t.Helper()
	code, resp := a.call("GET", path, a.member, "")
	if code != http.StatusOK {
		a.t.Fatalf("GET %s: %d %v", path, code, resp)
	}
	return resp
}

func same(t *testing.T, got, want []string) {
	t.Helper()
	if fmt.Sprint(got) != fmt.Sprint(want) {
		t.Errorf("got %v, want %v", got, want)
	}
}

func TestStateEndpointAndTheMeListings(t *testing.T) {
	a := newAPI(t)
	one := a.create("", "One.dpage", "page")
	two := a.create("", "Two.dpage", "page")
	three := a.create("", "Three.dpage", "page")
	ws := "?workspace=" + a.ws.Id

	post := func(id, body, token string) (int, map[string]any) {
		time.Sleep(3 * time.Millisecond) // state is ordered by millisecond timestamps
		return a.call("POST", "/api/items/"+id+"/state", token, body)
	}
	if code, resp := post(one, `{"starred":true}`, a.member); code != 200 || resp["starred"] != true {
		t.Fatalf("star: %d %v", code, resp)
	}
	post(two, `{"starred":true}`, a.member)
	if code, _ := post(one, `{}`, a.member); code != http.StatusBadRequest {
		t.Errorf("an empty body is a 400, got %d", code)
	}
	if code, _ := post(one, `{"opened":true}`, a.outsider); code != http.StatusForbidden {
		t.Errorf("non-member: %d", code)
	}
	if code, _ := post(one, `{"opened":true}`, ""); code != http.StatusUnauthorized {
		t.Errorf("anonymous: %d", code)
	}

	same(t, a.idsOf(a.get("/api/me/starred"+ws)), []string{two, one}) // newest change first
	same(t, a.idsOf(a.get("/api/me/recent"+ws)), nil)

	post(three, `{"opened":true}`, a.member)
	post(one, `{"opened":true}`, a.member)
	recent := a.get("/api/me/recent" + ws)
	same(t, a.idsOf(recent), []string{one, three})
	if recent["items"].([]any)[0].(map[string]any)["lastOpened"] == "" {
		t.Error("recent entries carry lastOpened")
	}
	if _, has := recent["items"].([]any)[0].(map[string]any)["doc"]; has {
		t.Error("listings never include doc")
	}

	// Unstarring keeps the opened time; trashed items leave every list.
	post(two, `{"starred":false}`, a.member)
	same(t, a.idsOf(a.get("/api/me/starred"+ws)), []string{one})
	a.call("DELETE", "/api/items/"+one, a.member, "")
	same(t, a.idsOf(a.get("/api/me/recent"+ws)), []string{three})
	a.call("POST", "/api/items/"+one+"/restore", a.member, "")

	for _, path := range []string{"recent", "starred", "suggested"} {
		if code, _ := a.call("GET", "/api/me/"+path+ws, a.outsider, ""); code != http.StatusForbidden {
			t.Errorf("%s as non-member: %d", path, code)
		}
		if code, _ := a.call("GET", "/api/me/"+path+ws+"&limit=0", a.member, ""); code != http.StatusBadRequest {
			t.Errorf("%s with limit=0: %d", path, code)
		}
	}
	if code, _ := post("nope", `{"starred":true}`, a.member); code != http.StatusNotFound {
		t.Errorf("unknown item: %d", code)
	}
}

func TestAPageInsideAPageFolderIsListedAsTheFolder(t *testing.T) {
	a := newAPI(t)
	page := a.create("", "Notes.dpage", "page")
	if code, resp := a.call("POST", "/api/items/"+page+"/promote", a.member, `{}`); code != 200 {
		t.Fatalf("promote: %d %v", code, resp)
	}
	folder := a.s.App.DB()
	var parent string
	if err := folder.NewQuery("SELECT parent FROM items WHERE id = {:id}").Bind(dbx.Params{"id": page}).Row(&parent); err != nil {
		t.Fatal(err)
	}
	if code, _ := a.call("POST", "/api/items/"+page+"/state", a.member, `{"opened":true}`); code != 200 {
		t.Fatal("open")
	}
	same(t, a.idsOf(a.get("/api/me/recent?workspace="+a.ws.Id)), []string{parent})
}

func TestSuggestedJumpBackIn(t *testing.T) {
	a := newAPI(t)
	other := testutil.CreateUser(t, a.s.App, "other@example.com")
	testutil.AddMember(t, a.s.App, a.ws, other, "member")
	otherToken := testutil.Token(t, other)

	mine := a.create("", "Mine.dpage", "page")
	opened := a.create("", "Opened.dpage", "page")
	list := a.create("", "Due.dtasks", "tasks")
	a.call("POST", "/api/items/"+opened+"/state", a.member, `{"opened":true}`)
	// "You edited": opened, then changed (an update through the record API sets updatedBy).
	a.call("POST", "/api/items/"+mine+"/state", a.member, `{"opened":true}`)
	time.Sleep(5 * time.Millisecond)
	a.call("PATCH", "/api/collections/items/records/"+mine, a.member, `{"icon":"star"}`)

	// Another member adds a page.
	body := fmt.Sprintf(`{"workspace":%q,"parent":"","name":"Theirs.dpage","type":"page"}`, a.ws.Id)
	code, resp := a.call("POST", "/api/collections/items/records", otherToken, body)
	if code != 200 {
		t.Fatalf("create as other: %d %v", code, resp)
	}
	theirs := resp["id"].(string)

	// A task due today in a list.
	_, err := a.s.App.DB().NewQuery(`INSERT INTO tasks (id, workspace, list, title, dueDate, completed, created, updated)
		VALUES ('tttttttttttttt1', {:ws}, {:list}, 'Pay', '2026-10-11', 0, '2026-10-11 08:00:00.000Z', '2026-10-11 08:00:00.000Z')`).
		Bind(dbx.Params{"ws": a.ws.Id, "list": list}).Execute()
	if err != nil {
		t.Fatal(err)
	}

	resp = a.get("/api/me/suggested?workspace=" + a.ws.Id + "&today=" + url.QueryEscape("2026-10-11"))
	reasons := map[string]string{}
	var order []string
	for _, it := range resp["items"].([]any) {
		m := it.(map[string]any)
		id := m["item"].(map[string]any)["id"].(string)
		reasons[id] = m["reason"].(string)
		order = append(order, id)
	}
	if reasons[list] != "due_today" || order[0] != list {
		t.Errorf("due-today lists come first: %v %v", order, reasons)
	}
	if reasons[theirs] != "added_by" {
		t.Errorf("another member's page = %q, want added_by (%v)", reasons[theirs], reasons)
	}
	if reasons[mine] != "you_edited" {
		t.Errorf("an edited page = %q, want you_edited", reasons[mine])
	}
	if reasons[opened] != "you_opened" {
		t.Errorf("an opened page = %q, want you_opened", reasons[opened])
	}
	for _, it := range resp["items"].([]any) {
		m := it.(map[string]any)
		if m["reason"] == "added_by" && m["actorName"] == nil && m["actor"] != other.Id {
			t.Errorf("added_by names who: %v", m)
		}
	}
	// Your own creations are not "added by" someone.
	for id, reason := range reasons {
		if reason == "added_by" && id != theirs {
			t.Errorf("%s suggested as added_by but the member made it", id)
		}
	}
	if code, _ := a.call("GET", "/api/me/suggested?workspace="+a.ws.Id+"&today=yesterday", a.member, ""); code != http.StatusBadRequest {
		t.Errorf("a malformed today: %d", code)
	}
}

func TestBacklinks(t *testing.T) {
	a := newAPI(t)
	target := a.create("", "Target.dpage", "page")
	source := a.create("", "Source.dpage", "page")
	doc := fmt.Sprintf(`{"b1":{"type":"InternalLink","value":[{"type":"internal-link","props":{"linkedId":%q}}]}}`, target)
	body := fmt.Sprintf(`{"doc":%q}`, doc)
	if code, resp := a.call("PATCH", "/api/collections/items/records/"+source, a.member, body); code != 200 {
		t.Fatalf("save doc: %d %v", code, resp)
	}
	same(t, a.idsOf(a.get("/api/items/"+target+"/backlinks")), []string{source})
	same(t, a.idsOf(a.get("/api/items/"+source+"/backlinks")), nil)
	same(t, a.idsOf(a.get("/api/items/"+target+"/backlinks?except="+source)), nil)
	other := a.create("", "Other.dpage", "page")
	if code, resp := a.call("PATCH", "/api/collections/items/records/"+other, a.member, body); code != 200 {
		t.Fatalf("save other doc: %d %v", code, resp)
	}
	same(t, a.idsOf(a.get("/api/items/"+target+"/backlinks?except="+source)), []string{other})
	a.call("DELETE", "/api/items/"+other, a.member, "")
	a.call("DELETE", "/api/items/"+source, a.member, "")
	same(t, a.idsOf(a.get("/api/items/"+target+"/backlinks")), nil)
	if code, _ := a.call("GET", "/api/items/"+target+"/backlinks", a.outsider, ""); code != http.StatusForbidden {
		t.Errorf("non-member: %d", code)
	}
}

func TestTaskBacklinks(t *testing.T) {
	a := newAPI(t)
	list := a.create("", "Due.dtasks", "tasks")
	source := a.create("", "Source.dpage", "page")
	const task = "tttttttttttttt2"
	_, err := a.s.App.DB().NewQuery(`INSERT INTO tasks (id, workspace, list, title, completed, created, updated)
		VALUES ({:id}, {:ws}, {:list}, 'Pay', 0, '2026-10-11 08:00:00.000Z', '2026-10-11 08:00:00.000Z')`).
		Bind(dbx.Params{"id": task, "ws": a.ws.Id, "list": list}).Execute()
	if err != nil {
		t.Fatal(err)
	}
	doc := fmt.Sprintf(`{"b1":{"type":"InternalLink","value":[{"type":"internal-link","props":{"taskId":%q}}]}}`, task)
	if code, resp := a.call("PATCH", "/api/collections/items/records/"+source, a.member, fmt.Sprintf(`{"doc":%q}`, doc)); code != 200 {
		t.Fatalf("save doc: %d %v", code, resp)
	}
	same(t, a.idsOf(a.get("/api/tasks/"+task+"/backlinks")), []string{source})
	a.call("DELETE", "/api/items/"+source, a.member, "")
	same(t, a.idsOf(a.get("/api/tasks/"+task+"/backlinks")), nil)
	if code, _ := a.call("GET", "/api/tasks/"+task+"/backlinks", a.outsider, ""); code != http.StatusForbidden {
		t.Errorf("non-member: %d", code)
	}
	if code, _ := a.call("GET", "/api/tasks/nosuchtask00000/backlinks", a.member, ""); code != http.StatusNotFound {
		t.Errorf("unknown task: %d", code)
	}
}

func TestTrashListShowsTheOriginalLocationAndWhoDeleted(t *testing.T) {
	a := newAPI(t)
	docs := a.create("", "Docs", "folder")
	inner := a.create(docs, "Inner", "folder")
	page := a.create(inner, "Plan.dpage", "page")
	rootPage := a.create("", "Top.dpage", "page")
	a.call("DELETE", "/api/items/"+page, a.member, "")
	a.call("DELETE", "/api/items/"+rootPage, a.member, "")

	resp := a.get("/api/trash?workspace=" + a.ws.Id)
	byID := map[string]map[string]any{}
	for _, it := range resp["items"].([]any) {
		m := it.(map[string]any)
		byID[m["id"].(string)] = m
	}
	if len(byID) != 2 {
		t.Fatalf("trash = %v", resp)
	}
	if got := byID[page]["location"]; got != "Docs / Inner" {
		t.Errorf("location = %v, want Docs / Inner", got)
	}
	if byID[page]["locationId"] != inner || byID[page]["deletedBy"] != a.memberUser.Id {
		t.Errorf("entry = %v", byID[page])
	}
	if byID[rootPage]["location"] != "" || byID[page]["deleted"] == "" {
		t.Errorf("a root item has no location: %v", byID[rootPage])
	}
	if code, _ := a.call("GET", "/api/trash?workspace="+a.ws.Id, a.outsider, ""); code != http.StatusForbidden {
		t.Errorf("non-member: %d", code)
	}
}

func TestItemActionsWriteActivity(t *testing.T) {
	a := newAPI(t)
	folder := a.create("", "Folder", "folder")
	page := a.create(folder, "Note.dpage", "page")
	a.call("PATCH", "/api/collections/items/records/"+page, a.member, `{"name":"Renamed.dpage"}`)
	other := a.create("", "Other", "folder")
	a.call("POST", "/api/items/move", a.member, `{"ids":["`+page+`"],"target":"`+other+`"}`)
	a.call("DELETE", "/api/items/"+page, a.member, "")
	a.call("POST", "/api/items/"+page+"/restore", a.member, "")

	resp := a.get("/api/items/" + page + "/activity")
	byAction := map[string]map[string]any{}
	for _, it := range resp["items"].([]any) {
		m := it.(map[string]any)
		byAction[m["action"].(string)] = m
	}
	// The rename came right after the person's own create, so it only gave the create row its name (activity.CreateAbsorb).
	if len(byAction) != 4 || len(resp["items"].([]any)) != 4 || byAction["renamed"] != nil {
		t.Fatalf("want created, moved, deleted and restored once each: %v", resp["items"])
	}
	if e := byAction["restored"]; e["actor"] != a.memberUser.Id || e["actorName"] == nil {
		t.Errorf("entry = %v", e)
	}
	moved := byAction["moved"]["data"].(map[string]any)
	if moved["to"] != "Other" || moved["name"] != "Renamed.dpage" {
		t.Errorf("moved data = %v", moved)
	}
	if created := byAction["created"]["data"].(map[string]any); created["name"] != "Renamed.dpage" {
		t.Errorf("created data = %v, want the name the page has now", created)
	}

	// The workspace feed filters by action and by person.
	only := a.get("/api/workspaces/" + a.ws.Id + "/activity?action=renamed,deleted")
	for _, it := range only["items"].([]any) {
		if act := it.(map[string]any)["action"]; act != "renamed" && act != "deleted" {
			t.Errorf("action filter let through %v", act)
		}
	}
	if len(only["items"].([]any)) != 1 {
		t.Errorf("want only the delete (the rename was absorbed by the create): %v", only["items"])
	}
	if none := a.get("/api/workspaces/" + a.ws.Id + "/activity?actor=nobody"); len(none["items"].([]any)) != 0 {
		t.Errorf("actor filter: %v", none["items"])
	}

	// Paging walks back in time without repeating.
	p1 := a.get("/api/workspaces/" + a.ws.Id + "/activity?limit=2")
	if len(p1["items"].([]any)) != 2 || p1["nextCursor"] == nil {
		t.Fatalf("first page = %v", p1)
	}
	p2 := a.get("/api/workspaces/" + a.ws.Id + "/activity?limit=50&cursor=" + url.QueryEscape(p1["nextCursor"].(string)))
	seen := map[string]bool{}
	for _, it := range append(p1["items"].([]any), p2["items"].([]any)...) {
		id := it.(map[string]any)["id"].(string)
		if seen[id] {
			t.Errorf("entry %s repeated across pages", id)
		}
		seen[id] = true
	}
	if code, _ := a.call("GET", "/api/items/"+page+"/activity", a.outsider, ""); code != http.StatusForbidden {
		t.Errorf("item activity as non-member: %d", code)
	}
	if code, _ := a.call("GET", "/api/workspaces/"+a.ws.Id+"/activity", a.outsider, ""); code != http.StatusForbidden {
		t.Errorf("workspace activity as non-member: %d", code)
	}
	if code, _ := a.call("GET", "/api/workspaces/"+a.ws.Id+"/activity?cursor=zz", a.member, ""); code != http.StatusBadRequest {
		t.Errorf("bad cursor: %d", code)
	}
}

func TestAFilesActivityListsItsVersionsEvenFromACombinedUpload(t *testing.T) {
	a := newAPI(t)
	file := a.create("", "f1.txt", "file")
	for i, at := range []string{"2026-02-01 10:00:00.000Z", "2026-02-02 10:00:00.000Z", "2026-02-03 10:00:00.000Z"} {
		_, err := a.s.App.DB().NewQuery(`INSERT INTO file_versions (id, item, blob, size, created, createdBy) VALUES ({:id}, {:item}, 'blob', 1, {:at}, {:by})`).
			Bind(dbx.Params{"id": fmt.Sprintf("ver00000000000%d", i), "item": file, "at": at, "by": a.memberUser.Id}).Execute()
		if err != nil {
			t.Fatal(err)
		}
	}
	rows := rowsOf(a.get("/api/items/" + file + "/activity"))
	versioned := 0
	for _, r := range rows {
		if r["action"] == "versioned" {
			versioned++
			if r["actor"] != a.memberUser.Id {
				t.Errorf("actor = %v", r["actor"])
			}
		}
	}
	// The oldest version is the upload itself; the two after it are new versions.
	if versioned != 2 {
		t.Fatalf("want 2 versioned entries, got %d in %v", versioned, rows)
	}
}
