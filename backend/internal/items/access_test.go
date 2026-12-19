// @file access_test.go
// @description Tests the collection access rules of the item model: members work in their workspace, outsiders and anonymous users get nothing, server-only collections reject every client write.
//
// Status codes are PocketBase's: a failed list rule yields an empty page, a failed view/update/delete rule 404 (the
// record "does not exist" for that caller), a failed create rule 400, and a locked collection (nil rule) 403.
package items_test

import (
	"net/http"
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/testutil"
)

type fixtures struct {
	s                      *testutil.Server
	member, outsider       *core.Record
	ws, otherWS            *core.Record
	ids                    map[string]string // collection -> id of a record in ws
	tokMember, tokOutsider string
}

func newFixtures(t *testing.T) *fixtures {
	s := newServer(t)
	f := &fixtures{s: s, ids: map[string]string{}}
	f.member = testutil.CreateUser(t, s.App, "member@example.com")
	f.outsider = testutil.CreateUser(t, s.App, "outsider@example.com")
	f.ws = testutil.CreateWorkspace(t, s.App, f.member, "Team")
	f.otherWS = testutil.CreateWorkspace(t, s.App, f.outsider, "Elsewhere")
	f.tokMember, f.tokOutsider = testutil.Token(t, f.member), testutil.Token(t, f.outsider)

	item := testutil.CreateItem(t, s.App, f.ws, "", "Inbox.dtasks", "tasks")
	f.ids["items"] = item.Id
	save := func(collection string, set map[string]any) {
		col, err := s.App.FindCollectionByNameOrId(collection)
		if err != nil {
			t.Fatal(err)
		}
		r := core.NewRecord(col)
		for k, v := range set {
			r.Set(k, v)
		}
		if err := s.App.Save(r); err != nil {
			t.Fatalf("seed %s: %v", collection, err)
		}
		f.ids[collection] = r.Id
	}
	save("tasks", map[string]any{"workspace": f.ws.Id, "list": item.Id, "title": "Task"})
	save("blobs", map[string]any{"workspace": f.ws.Id, "sha256": strings.Repeat("a", 64), "size": 1, "storageKey": "blobs/aa/aaa"})
	save("file_versions", map[string]any{"item": item.Id, "blob": f.ids["blobs"], "size": 1})
	save("item_assets", map[string]any{"item": item.Id, "blob": f.ids["blobs"]})
	save("item_links", map[string]any{"workspace": f.ws.Id, "source": item.Id, "target": "abcdefghij01234"})
	save("jobs", map[string]any{"workspace": f.ws.Id, "type": "thumbnail", "target": item.Id, "state": "pending"})
	save("activity", map[string]any{"workspace": f.ws.Id, "item": item.Id, "action": "created"})
	save("user_item_state", map[string]any{"user": f.member.Id, "item": item.Id, "starred": true})
	return f
}

func (f *fixtures) call(method, path, token, body string) (int, string) {
	rec := f.s.Do(testutil.Request{Method: method, URL: "/api/collections/" + path, Token: token, Body: body})
	return rec.Code, rec.Body.String()
}

// Collections whose records members may read, and the ones that only the server touches.
var (
	memberReadable = []string{"items", "tasks", "blobs", "file_versions", "activity", "user_item_state"}
	locked         = []string{"item_assets", "item_links", "jobs"}
	serverWritten  = []string{"blobs", "file_versions", "item_assets", "item_links", "jobs", "activity"}
)

func TestMembersReadTheirWorkspace(t *testing.T) {
	f := newFixtures(t)
	for _, c := range memberReadable {
		code, body := f.call("GET", c+"/records/"+f.ids[c], f.tokMember, "")
		if code != http.StatusOK {
			t.Errorf("member view %s: status %d (%s)", c, code, body)
		}
		code, body = f.call("GET", c+"/records", f.tokMember, "")
		if code != http.StatusOK || !strings.Contains(body, f.ids[c]) {
			t.Errorf("member list %s: status %d, missing record (%s)", c, code, body)
		}
	}
}

func TestOutsidersAndAnonymousGetNothing(t *testing.T) {
	f := newFixtures(t)
	for name, token := range map[string]string{"outsider": f.tokOutsider, "anonymous": ""} {
		for _, c := range memberReadable {
			code, body := f.call("GET", c+"/records", token, "")
			if code == http.StatusOK && strings.Contains(body, f.ids[c]) {
				t.Errorf("%s list %s leaked the record: %s", name, c, body)
			}
			if code, body := f.call("GET", c+"/records/"+f.ids[c], token, ""); code == http.StatusOK {
				t.Errorf("%s view %s: status %d (%s)", name, c, code, body)
			}
			if code, _ := f.call("PATCH", c+"/records/"+f.ids[c], token, `{}`); code == http.StatusOK {
				t.Errorf("%s update %s succeeded", name, c)
			}
			if code, _ := f.call("DELETE", c+"/records/"+f.ids[c], token, ""); code == http.StatusNoContent {
				t.Errorf("%s delete %s succeeded", name, c)
			}
		}
	}

	// Every record is still there.
	for c, id := range f.ids {
		if _, err := f.s.App.FindRecordById(c, id); err != nil {
			t.Errorf("%s record was deleted by an outsider: %v", c, err)
		}
	}
}

func TestOutsiderCannotCreateInSomeoneElsesWorkspace(t *testing.T) {
	f := newFixtures(t)

	cases := map[string]string{
		"items":           `{"workspace":"` + f.ws.Id + `","type":"file","name":"planted.txt"}`,
		"tasks":           `{"workspace":"` + f.ws.Id + `","list":"` + f.ids["items"] + `","title":"planted"}`,
		"user_item_state": `{"user":"` + f.outsider.Id + `","item":"` + f.ids["items"] + `"}`,
	}
	for c, body := range cases {
		if code, resp := f.call("POST", c+"/records", f.tokOutsider, body); code == http.StatusOK {
			t.Errorf("outsider created a %s record in a foreign workspace: %s", c, resp)
		}
	}
}

func TestMembersCannotMoveRecordsToAnotherWorkspace(t *testing.T) {
	f := newFixtures(t)
	code, _ := f.call("PATCH", "items/records/"+f.ids["items"], f.tokMember, `{"workspace":"`+f.otherWS.Id+`"}`)
	if code == http.StatusOK {
		t.Fatal("an update changed the workspace of an item")
	}
}

func TestServerOnlyCollectionsRejectClientWrites(t *testing.T) {
	f := newFixtures(t)
	for _, c := range serverWritten {
		for name, token := range map[string]string{"member": f.tokMember, "outsider": f.tokOutsider, "anonymous": ""} {
			if code, _ := f.call("POST", c+"/records", token, `{}`); code != http.StatusForbidden {
				t.Errorf("%s create %s: status %d, want 403", name, c, code)
			}
			if code, _ := f.call("PATCH", c+"/records/"+f.ids[c], token, `{}`); code != http.StatusForbidden {
				t.Errorf("%s update %s: status %d, want 403", name, c, code)
			}
			if code, _ := f.call("DELETE", c+"/records/"+f.ids[c], token, ""); code != http.StatusForbidden {
				t.Errorf("%s delete %s: status %d, want 403", name, c, code)
			}
		}
	}
	for _, c := range locked {
		for name, token := range map[string]string{"member": f.tokMember, "outsider": f.tokOutsider} {
			if code, _ := f.call("GET", c+"/records", token, ""); code != http.StatusForbidden {
				t.Errorf("%s list %s: status %d, want 403", name, c, code)
			}
			if code, _ := f.call("GET", c+"/records/"+f.ids[c], token, ""); code != http.StatusForbidden {
				t.Errorf("%s view %s: status %d, want 403", name, c, code)
			}
		}
	}
}

func TestUserItemStateIsPrivate(t *testing.T) {
	f := newFixtures(t)
	id := f.ids["user_item_state"]

	// A fellow member of the workspace still cannot see or change someone else's state.
	mate := testutil.CreateUser(t, f.s.App, "mate@example.com")
	testutil.AddMember(t, f.s.App, f.ws, mate, "member")
	tokMate := testutil.Token(t, mate)

	if code, body := f.call("GET", "user_item_state/records", tokMate, ""); code != http.StatusOK || strings.Contains(body, id) {
		t.Errorf("a workspace mate listed another user's state: %d %s", code, body)
	}
	if code, _ := f.call("PATCH", "user_item_state/records/"+id, tokMate, `{"starred":false}`); code == http.StatusOK {
		t.Error("a workspace mate changed another user's state")
	}

	// A member writes their own, but only for items they can reach, and cannot reassign it.
	body := `{"user":"` + mate.Id + `","item":"` + f.ids["items"] + `","starred":true}`
	if code, resp := f.call("POST", "user_item_state/records", tokMate, body); code != http.StatusOK {
		t.Errorf("a member could not create their own state: %d %s", code, resp)
	}
	if code, _ := f.call("POST", "user_item_state/records", tokMate, `{"user":"`+f.member.Id+`","item":"`+f.ids["items"]+`"}`); code == http.StatusOK {
		t.Error("a member created state for another user")
	}
	if code, _ := f.call("POST", "user_item_state/records", f.tokOutsider, `{"user":"`+f.outsider.Id+`","item":"`+f.ids["items"]+`"}`); code == http.StatusOK {
		t.Error("an outsider created state for an item in a foreign workspace")
	}
	if code, _ := f.call("PATCH", "user_item_state/records/"+id, f.tokMember, `{"user":"`+mate.Id+`"}`); code == http.StatusOK {
		t.Error("state was reassigned to another user")
	}
	if code, _ := f.call("PATCH", "user_item_state/records/"+id, f.tokMember, `{"starred":false}`); code != http.StatusOK {
		t.Errorf("owner could not update their state: %d", code)
	}
}

func TestMembersWriteItemsAndTasks(t *testing.T) {
	f := newFixtures(t)
	if code, body := f.call("POST", "items/records", f.tokMember, `{"workspace":"`+f.ws.Id+`","type":"file","name":"mine.txt"}`); code != http.StatusOK {
		t.Fatalf("create item: %d %s", code, body)
	}
	if code, body := f.call("PATCH", "tasks/records/"+f.ids["tasks"], f.tokMember, `{"title":"Renamed"}`); code != http.StatusOK {
		t.Fatalf("update task: %d %s", code, body)
	}
	if code, body := f.call("DELETE", "tasks/records/"+f.ids["tasks"], f.tokMember, ""); code != http.StatusNoContent {
		t.Fatalf("delete task: %d %s", code, body)
	}
}
