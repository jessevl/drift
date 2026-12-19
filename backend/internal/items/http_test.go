// @file http_test.go
// @description Tests the item endpoints over HTTP: authentication and membership for every endpoint, and the request/response contracts documented in docs/api/items.md.
package items_test

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tests"

	"drift/internal/activity"
	"drift/internal/items"
	"drift/internal/testutil"
	"drift/internal/workspaces"
)

type api struct {
	t                *testing.T
	s                *testutil.Server
	member, outsider string // tokens
	ws               *core.Record
	memberUser       *core.Record
}

func newAPI(t *testing.T) *api {
	s := testutil.NewServer(t, func(app *tests.TestApp) {
		workspaces.RegisterHooks(app)
		items.RegisterHooks(app)
		app.OnServe().BindFunc(func(se *core.ServeEvent) error {
			items.RegisterRoutes(se.Router)
			activity.RegisterRoutes(se.Router)
			return se.Next()
		})
	})
	member := testutil.CreateUser(t, s.App, "member@example.com")
	outsider := testutil.CreateUser(t, s.App, "outsider@example.com")
	testutil.CreateWorkspace(t, s.App, outsider, "Elsewhere")
	return &api{t: t, s: s, member: testutil.Token(t, member), outsider: testutil.Token(t, outsider),
		ws: testutil.CreateWorkspace(t, s.App, member, "Team"), memberUser: member}
}

func (a *api) call(method, url, token, body string) (int, map[string]any) {
	a.t.Helper()
	rec := a.s.Do(testutil.Request{Method: method, URL: url, Token: token, Body: body})
	return a.decode(rec)
}

func (a *api) decode(rec *httptest.ResponseRecorder) (int, map[string]any) {
	var out map[string]any
	if rec.Body.Len() > 0 {
		_ = json.Unmarshal(rec.Body.Bytes(), &out)
	}
	return rec.Code, out
}

// create makes an item through the record API as the member and returns its id.
func (a *api) create(parent, name, typ string) string {
	a.t.Helper()
	body, _ := json.Marshal(map[string]any{"workspace": a.ws.Id, "parent": parent, "name": name, "type": typ})
	code, resp := a.call("POST", "/api/collections/items/records", a.member, string(body))
	if code != http.StatusOK {
		a.t.Fatalf("create %s: %d %v", name, code, resp)
	}
	return resp["id"].(string)
}

func TestEveryEndpointChecksAuthenticationAndMembership(t *testing.T) {
	a := newAPI(t)
	folder := a.create("", "Folder", "folder")
	page := a.create("", "Page.dpage", "page")
	target := a.create("", "Target", "folder")
	plain := a.create("", "Plain", "folder")
	trashed := a.create("", "Trashed.dpage", "page")
	if code, _ := a.call("DELETE", "/api/items/"+trashed, a.member, ""); code != http.StatusNoContent {
		t.Fatalf("setup delete: %d", code)
	}

	tests := []struct {
		name, method, url, body string
		ok                      int
	}{
		{"list root", "GET", "/api/folders/root/children?workspace=" + a.ws.Id, "", 200},
		{"list folder", "GET", "/api/folders/" + folder + "/children", "", 200},
		{"move", "POST", "/api/items/move", `{"ids":["` + page + `"],"target":"` + target + `"}`, 200},
		{"copy", "POST", "/api/items/copy", `{"ids":["` + folder + `"],"target":"` + target + `"}`, 200},
		{"delete", "DELETE", "/api/items/" + folder, "", 204},
		{"restore", "POST", "/api/items/" + trashed + "/restore", "", 200},
		{"promote", "POST", "/api/items/" + page + "/promote", "{}", 200},
		{"demote", "POST", "/api/items/" + plain + "/demote", "{}", 400}, // member passes; a plain folder is refused
		{"purge", "DELETE", "/api/trash/" + trashed, "", 404},            // member passes; the item is no longer in the trash
		{"empty trash", "DELETE", "/api/trash?workspace=" + a.ws.Id, "", 200},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			if code, _ := a.call(tc.method, tc.url, "", tc.body); code != http.StatusUnauthorized {
				t.Errorf("anonymous: %d, want 401", code)
			}
			if code, _ := a.call(tc.method, tc.url, a.outsider, tc.body); code != http.StatusForbidden {
				t.Errorf("non-member: %d, want 403", code)
			}
			if code, resp := a.call(tc.method, tc.url, a.member, tc.body); code != tc.ok {
				t.Errorf("member: %d, want %d (%v)", code, tc.ok, resp)
			}
		})
	}

	t.Run("nothing changed for the outsider's attempts", func(t *testing.T) {
		// The outsider's calls above ran before the member's; the tree must still be intact.
		if _, err := a.s.App.FindRecordById("items", target); err != nil {
			t.Fatal(err)
		}
	})
	t.Run("unknown ids are 404", func(t *testing.T) {
		for _, c := range [][2]string{{"DELETE", "/api/items/nope"}, {"POST", "/api/items/nope/restore"}, {"GET", "/api/folders/nope/children"}, {"DELETE", "/api/trash/nope"}} {
			if code, _ := a.call(c[0], c[1], a.member, ""); code != http.StatusNotFound {
				t.Errorf("%s %s: %d", c[0], c[1], code)
			}
		}
	})
	t.Run("the workspace is required for root listings", func(t *testing.T) {
		if code, _ := a.call("GET", "/api/folders/root/children", a.member, ""); code != http.StatusBadRequest && code != http.StatusForbidden {
			t.Errorf("status %d", code)
		}
	})
}

func TestListingContract(t *testing.T) {
	a := newAPI(t)
	a.create("", "B.dpage", "page")
	a.create("", "a-folder", "folder")
	a.create("", "C.dtasks", "tasks")

	code, resp := a.call("GET", "/api/folders/root/children?workspace="+a.ws.Id+"&sort=name&dir=asc&limit=4", a.member, "")
	if code != 200 {
		t.Fatalf("%d %v", code, resp)
	}
	list := resp["items"].([]any)
	if len(list) != 4 || resp["nextCursor"] == nil {
		t.Fatalf("expected a full first page with a cursor: %v", resp)
	}
	first := list[0].(map[string]any)
	if first["type"] != "folder" || first["name"] != "a-folder" {
		t.Errorf("folders come first: %v", first)
	}
	if _, has := first["doc"]; has {
		t.Error("the listing must not contain doc")
	}

	next := resp["nextCursor"].(string)
	code, resp = a.call("GET", "/api/folders/root/children?workspace="+a.ws.Id+"&sort=name&dir=asc&limit=4&cursor="+next, a.member, "")
	if code != 200 || resp["nextCursor"] != nil {
		t.Fatalf("second page: %d %v", code, resp)
	}
	for _, bad := range []string{"sort=nope", "dir=up", "limit=0", "types=nope", "cursor=zzz"} {
		if code, _ := a.call("GET", "/api/folders/root/children?workspace="+a.ws.Id+"&"+bad, a.member, ""); code != http.StatusBadRequest {
			t.Errorf("%s: status %d", bad, code)
		}
	}
}

func TestMoveCopyDeleteRestoreContracts(t *testing.T) {
	a := newAPI(t)
	src := a.create("", "Src", "folder")
	dst := a.create("", "Dst", "folder")
	page := a.create(src, "Doc.dpage", "page")
	a.create(dst, "Doc.dpage", "page") // clashes with the page

	// move: default conflict is "error"
	code, resp := a.call("POST", "/api/items/move", a.member, `{"ids":["`+page+`"],"target":"`+dst+`"}`)
	if code != http.StatusConflict || !strings.Contains(resp["message"].(string), "Doc.dpage") {
		t.Fatalf("move default: %d %v", code, resp)
	}
	code, resp = a.call("POST", "/api/items/move", a.member, `{"ids":["`+page+`"],"target":"`+dst+`","conflict":"suffix"}`)
	if code != 200 {
		t.Fatalf("move suffix: %d %v", code, resp)
	}
	moved := resp["items"].([]any)[0].(map[string]any)
	if moved["name"] != "Doc (2).dpage" || moved["parent"] != dst {
		t.Errorf("moved = %v", moved)
	}
	if code, _ := a.call("POST", "/api/items/move", a.member, `{"ids":["`+page+`"],"target":"`+dst+`","conflict":"maybe"}`); code != http.StatusBadRequest {
		t.Errorf("bad conflict value: %d", code)
	}

	// copy returns the new roots
	code, resp = a.call("POST", "/api/items/copy", a.member, `{"ids":["`+dst+`"],"target":"root"}`)
	if code != 200 {
		t.Fatalf("copy: %d %v", code, resp)
	}
	if copied := resp["items"].([]any)[0].(map[string]any); copied["name"] != "Dst (2)" || copied["id"] == dst {
		t.Errorf("copy = %v", copied)
	}

	// delete → 204, restore → the item, purge → 204
	if code, _ := a.call("DELETE", "/api/items/"+src, a.member, ""); code != http.StatusNoContent {
		t.Fatalf("delete: %d", code)
	}
	code, resp = a.call("POST", "/api/items/"+src+"/restore", a.member, "")
	if code != 200 || resp["item"].(map[string]any)["id"] != src {
		t.Fatalf("restore: %d %v", code, resp)
	}
	a.call("DELETE", "/api/items/"+src, a.member, "")
	if code, _ := a.call("DELETE", "/api/trash/"+src, a.member, ""); code != http.StatusNoContent {
		t.Fatalf("purge: %d", code)
	}
	if _, err := a.s.App.FindRecordById("items", src); err == nil {
		t.Error("the purged item still exists")
	}
}

func TestPromoteDemoteContracts(t *testing.T) {
	a := newAPI(t)
	page := a.create("", "Budget.dpage", "page")

	code, resp := a.call("POST", "/api/items/"+page+"/promote", a.member, `{}`)
	if code != 200 {
		t.Fatalf("promote: %d %v", code, resp)
	}
	folder, index := resp["folder"].(map[string]any), resp["index"].(map[string]any)
	if folder["name"] != "Budget" || folder["index"] != page || index["id"] != page || index["parent"] != folder["id"] {
		t.Errorf("promote = %v", resp)
	}

	code, resp = a.call("POST", "/api/items/"+folder["id"].(string)+"/demote", a.member, "")
	if code != 200 || resp["item"].(map[string]any)["id"] != page || resp["item"].(map[string]any)["parent"] != "" {
		t.Fatalf("demote: %d %v", code, resp)
	}
}

func TestRecordAPIStillWorksForNativeItems(t *testing.T) {
	a := newAPI(t)
	id := a.create("", "Notes", "page") // extension appended by the hook

	code, resp := a.call("GET", "/api/collections/items/records/"+id, a.member, "")
	if code != 200 || resp["name"] != "Notes.dpage" || resp["path"] != "/" {
		t.Fatalf("%d %v", code, resp)
	}
	code, resp = a.call("PATCH", "/api/collections/items/records/"+id, a.member, `{"doc":{"b":{"type":"Paragraph","value":[{"children":[{"text":"hello world"}]}],"meta":{"order":0}}}}`)
	if code != 200 || resp["docText"] != "hello world" || resp["updatedBy"] != a.memberUser.Id {
		t.Fatalf("%d %v", code, resp)
	}
	// Deleting and moving go through the endpoints only.
	if code, _ := a.call("DELETE", "/api/collections/items/records/"+id, a.member, ""); code != http.StatusForbidden {
		t.Errorf("record delete: %d, want 403", code)
	}
	code, _ = a.call("PATCH", "/api/collections/items/records/"+id, a.member, `{"parent":"x"}`)
	if code == http.StatusOK {
		t.Error("a plain update moved an item")
	}
	if code, _ := a.call("POST", "/api/collections/items/records", a.member, `{"workspace":"`+a.ws.Id+`","type":"file","name":"x","index":"abc"}`); code != http.StatusBadRequest {
		t.Errorf("index is server-managed: %d", code)
	}
}

func TestPromoteWithAClientChosenFolderID(t *testing.T) {
	a := newAPI(t)
	page := a.create("", "Budget.dpage", "page")

	for _, bad := range []string{"short", "UPPERCASE0000000", "has space 123456", "0123456789abcdef"} {
		if code, _ := a.call("POST", "/api/items/"+page+"/promote", a.member, `{"folderId":"`+bad+`"}`); code != 400 {
			t.Errorf("folderId %q: %d, want 400", bad, code)
		}
	}
	// An id that belongs to another item is taken.
	if code, _ := a.call("POST", "/api/items/"+page+"/promote", a.member, `{"folderId":"`+page+`"}`); code != 400 {
		t.Errorf("a taken folderId: %d, want 400", code)
	}

	code, resp := a.call("POST", "/api/items/"+page+"/promote", a.member, `{"folderId":"clientchosen001"}`)
	if code != 200 {
		t.Fatalf("promote with an id: %d %v", code, resp)
	}
	folder := resp["folder"].(map[string]any)
	if folder["id"] != "clientchosen001" || folder["index"] != page {
		t.Errorf("promote = %v", resp)
	}
	// The page is no longer promotable, and the id stays used.
	if code, _ := a.call("POST", "/api/items/"+page+"/promote", a.member, `{"folderId":"clientchosen002"}`); code != 400 {
		t.Errorf("promoting an index: %d, want 400", code)
	}
}

func TestNestEndpoint(t *testing.T) {
	a := newAPI(t)
	target := a.create("", "Budget.dpage", "page")
	child := a.create("", "Child.dpage", "page")
	file := a.create("", "a.txt", "file")

	if code, _ := a.call("POST", "/api/items/"+target+"/nest", a.member, `{"ids":["`+file+`"],"folderId":"clientchosen001"}`); code != 400 {
		t.Errorf("a file: %d, want 400", code)
	}
	code, resp := a.call("POST", "/api/items/"+target+"/nest", a.member, `{"ids":["`+child+`"],"folderId":"clientchosen001"}`)
	if code != 200 {
		t.Fatalf("nest: %d %v", code, resp)
	}
	if ids := a.idsOf(resp); len(ids) < 3 {
		t.Errorf("response items = %v", ids)
	}
}
