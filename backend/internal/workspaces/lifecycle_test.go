// @file lifecycle_test.go
// @description Tests workspace deletion, ownership transfer and account deletion: roles, the typed-name and password confirmations, what is removed and what stays.
package workspaces_test

import (
	"encoding/json"
	"net/http"
	"testing"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tests"

	"drift/internal/items"
	"drift/internal/testutil"
	"drift/internal/workspaces"
)

func newLifecycleServer(t *testing.T) *testutil.Server {
	return testutil.NewServer(t, func(app *tests.TestApp) {
		workspaces.RegisterHooks(app)
		items.RegisterHooks(app)
		app.OnServe().BindFunc(func(se *core.ServeEvent) error {
			workspaces.RegisterRoutes(se.Router)
			return se.Next()
		})
	})
}

func call(t *testing.T, s *testutil.Server, method, url string, user *core.Record, body string) (int, map[string]any) {
	t.Helper()
	token := ""
	if user != nil {
		token = testutil.Token(t, user)
	}
	rec := s.Do(testutil.Request{Method: method, URL: url, Token: token, Body: body})
	var out map[string]any
	_ = json.Unmarshal(rec.Body.Bytes(), &out)
	return rec.Code, out
}

func count(t *testing.T, s *testutil.Server, query string, args ...any) int {
	t.Helper()
	var n int
	params := map[string]any{}
	for i := 0; i+1 < len(args); i += 2 {
		params[args[i].(string)] = args[i+1]
	}
	if err := s.App.DB().NewQuery(query).Bind(params).Row(&n); err != nil {
		t.Fatal(err)
	}
	return n
}

func TestDeleteWorkspaceNeedsTheOwnerAndTheTypedName(t *testing.T) {
	s := newLifecycleServer(t)
	owner := testutil.CreateUser(t, s.App, "owner@example.com")
	admin := testutil.CreateUser(t, s.App, "admin@example.com")
	outsider := testutil.CreateUser(t, s.App, "outsider@example.com")
	ws := testutil.CreateWorkspace(t, s.App, owner, "Team")
	testutil.AddMember(t, s.App, ws, admin, "admin")
	keep := testutil.CreateWorkspace(t, s.App, owner, "Keep")
	folder := testutil.CreateItem(t, s.App, ws, "", "Docs", "folder")
	testutil.CreateItem(t, s.App, ws, folder.Id, "a.txt", "file")
	testutil.CreateItem(t, s.App, keep, "", "Docs", "folder")
	url := "/api/workspaces/" + ws.Id

	if code, _ := call(t, s, "DELETE", url, nil, `{"name":"Team"}`); code != http.StatusUnauthorized {
		t.Errorf("anonymous: %d", code)
	}
	for who, user := range map[string]*core.Record{"outsider": outsider, "admin": admin} {
		if code, _ := call(t, s, "DELETE", url, user, `{"name":"Team"}`); code != http.StatusForbidden {
			t.Errorf("%s: %d, want 403", who, code)
		}
	}
	if code, _ := call(t, s, "DELETE", url, owner, `{"name":"team"}`); code != http.StatusBadRequest {
		t.Errorf("wrong name: %d, want 400", code)
	}
	if code, _ := call(t, s, "DELETE", url, owner, `{}`); code != http.StatusBadRequest {
		t.Errorf("no name: %d, want 400", code)
	}
	if code, body := call(t, s, "DELETE", url, owner, `{"name":"Team"}`); code != http.StatusNoContent {
		t.Fatalf("owner: %d %v", code, body)
	}
	if n := count(t, s, "SELECT COUNT(*) FROM items WHERE workspace = {:ws}", "ws", ws.Id); n != 0 {
		t.Errorf("%d items left behind", n)
	}
	if n := count(t, s, "SELECT COUNT(*) FROM workspace_members WHERE workspace = {:ws}", "ws", ws.Id); n != 0 {
		t.Errorf("%d memberships left behind", n)
	}
	if n := count(t, s, "SELECT COUNT(*) FROM items WHERE workspace = {:ws} AND name = 'Docs'", "ws", keep.Id); n != 1 {
		t.Errorf("another workspace lost its items: %d", n)
	}
}

func TestPersonalWorkspaceIsNotDeletedByItsEndpoint(t *testing.T) {
	s := newLifecycleServer(t)
	owner := testutil.CreateUser(t, s.App, "owner@example.com")
	owner, _ = s.App.FindRecordById("users", owner.Id)
	personal := owner.GetString("defaultWorkspace")
	name := "Personal"
	if code, _ := call(t, s, "DELETE", "/api/workspaces/"+personal, owner, `{"name":"`+name+`"}`); code != http.StatusBadRequest {
		t.Errorf("personal workspace: %d, want 400", code)
	}
}

func TestTransferNeedsAnAdminTarget(t *testing.T) {
	s := newLifecycleServer(t)
	owner := testutil.CreateUser(t, s.App, "owner@example.com")
	admin := testutil.CreateUser(t, s.App, "admin@example.com")
	member := testutil.CreateUser(t, s.App, "member@example.com")
	outsider := testutil.CreateUser(t, s.App, "outsider@example.com")
	ws := testutil.CreateWorkspace(t, s.App, owner, "Team")
	testutil.AddMember(t, s.App, ws, admin, "admin")
	testutil.AddMember(t, s.App, ws, member, "member")
	url := "/api/workspaces/" + ws.Id + "/transfer"
	to := func(u *core.Record) string { return `{"user":"` + u.Id + `"}` }

	if code, _ := call(t, s, "POST", url, nil, to(admin)); code != http.StatusUnauthorized {
		t.Errorf("anonymous: %d", code)
	}
	if code, _ := call(t, s, "POST", url, admin, to(admin)); code != http.StatusForbidden {
		t.Errorf("an admin hands on the workspace: %d, want 403", code)
	}
	if code, _ := call(t, s, "POST", url, outsider, to(outsider)); code != http.StatusForbidden {
		t.Errorf("outsider: %d, want 403", code)
	}
	for who, target := range map[string]*core.Record{"a member": member, "an outsider": outsider, "yourself": owner} {
		if code, _ := call(t, s, "POST", url, owner, to(target)); code != http.StatusBadRequest {
			t.Errorf("transfer to %s: %d, want 400", who, code)
		}
	}
	if code, body := call(t, s, "POST", url, owner, to(admin)); code != http.StatusOK {
		t.Fatalf("transfer to an admin: %d %v", code, body)
	}
	roles := map[string]string{}
	for _, m := range memberships(t, s.App, ws.Id) {
		roles[m.GetString("user")] = m.GetString("role")
	}
	if roles[admin.Id] != "owner" || roles[owner.Id] != "admin" || roles[member.Id] != "member" {
		t.Errorf("roles after the transfer: %v", roles)
	}
	fresh, _ := s.App.FindRecordById("workspaces", ws.Id)
	if fresh.GetString("owner") != admin.Id {
		t.Errorf("workspace owner = %s", fresh.GetString("owner"))
	}
	// The previous owner can no longer delete it; the new one can.
	if code, _ := call(t, s, "DELETE", "/api/workspaces/"+ws.Id, owner, `{"name":"Team"}`); code != http.StatusForbidden {
		t.Errorf("previous owner deletes: %d, want 403", code)
	}
	// A personal workspace cannot be handed on.
	owner, _ = s.App.FindRecordById("users", owner.Id)
	if code, _ := call(t, s, "POST", "/api/workspaces/"+owner.GetString("defaultWorkspace")+"/transfer", owner, to(admin)); code != http.StatusBadRequest {
		t.Errorf("personal transfer: %d, want 400", code)
	}
}

func TestDeleteAccount(t *testing.T) {
	s := newLifecycleServer(t)
	alice := testutil.CreateUser(t, s.App, "alice@example.com")
	bob := testutil.CreateUser(t, s.App, "bob@example.com")
	alone := testutil.CreateWorkspace(t, s.App, alice, "Alone")
	shared := testutil.CreateWorkspace(t, s.App, alice, "Shared")
	testutil.AddMember(t, s.App, shared, bob, "admin")
	bobs := testutil.CreateWorkspace(t, s.App, bob, "Bobs")
	testutil.AddMember(t, s.App, bobs, alice, "member")
	testutil.CreateItem(t, s.App, alone, "", "Mine", "folder")
	testutil.CreateItem(t, s.App, shared, "", "Ours", "folder")
	alice, _ = s.App.FindRecordById("users", alice.Id)
	personal := alice.GetString("defaultWorkspace")
	// Alice created an item in Bob's workspace; it must survive her.
	theirs := testutil.CreateItem(t, s.App, bobs, "", "Hers", "folder")
	theirs.Set("createdBy", alice.Id)
	theirs.Set("updatedBy", alice.Id)
	if err := s.App.Save(theirs); err != nil {
		t.Fatal(err)
	}

	if code, _ := call(t, s, "DELETE", "/api/account", nil, `{"password":"password1234"}`); code != http.StatusUnauthorized {
		t.Errorf("anonymous: %d", code)
	}
	if code, _ := call(t, s, "DELETE", "/api/account", alice, `{"password":"wrong"}`); code != http.StatusBadRequest {
		t.Errorf("wrong password: %d, want 400", code)
	}
	code, body := call(t, s, "DELETE", "/api/account", alice, `{"password":"password1234"}`)
	if code != http.StatusConflict {
		t.Fatalf("a shared workspace must block: %d %v", code, body)
	}
	list, _ := body["workspaces"].([]any)
	if len(list) != 1 || list[0].(map[string]any)["id"] != shared.Id {
		t.Fatalf("blocking workspaces = %v", body["workspaces"])
	}
	if _, err := s.App.FindRecordById("users", alice.Id); err != nil {
		t.Fatal("the account was deleted despite the block")
	}

	if code, body = call(t, s, "POST", "/api/workspaces/"+shared.Id+"/transfer", alice, `{"user":"`+bob.Id+`"}`); code != http.StatusOK {
		t.Fatalf("transfer: %d %v", code, body)
	}
	if code, body = call(t, s, "DELETE", "/api/account", alice, `{"password":"password1234"}`); code != http.StatusNoContent {
		t.Fatalf("delete account: %d %v", code, body)
	}
	if _, err := s.App.FindRecordById("users", alice.Id); err == nil {
		t.Error("the user still exists")
	}
	for _, id := range []string{alone.Id, personal} {
		if _, err := s.App.FindRecordById("workspaces", id); err == nil {
			t.Errorf("workspace %s survived its only member", id)
		}
		if n := count(t, s, "SELECT COUNT(*) FROM items WHERE workspace = {:ws}", "ws", id); n != 0 {
			t.Errorf("workspace %s left %d items", id, n)
		}
	}
	if _, err := s.App.FindRecordById("workspaces", shared.Id); err != nil {
		t.Error("the transferred workspace was deleted")
	}
	if n := count(t, s, "SELECT COUNT(*) FROM workspace_members WHERE user = {:u}", "u", alice.Id); n != 0 {
		t.Errorf("%d memberships of the deleted user remain", n)
	}
	if n := count(t, s, "SELECT COUNT(*) FROM items WHERE workspace = {:ws} AND name = 'Hers'", "ws", bobs.Id); n != 1 {
		t.Errorf("an item she created in someone else's workspace was removed: %d", n)
	}
}

func TestAccountWithOnlyAPersonalWorkspaceSharedStillBlocks(t *testing.T) {
	s := newLifecycleServer(t)
	alice := testutil.CreateUser(t, s.App, "alice@example.com")
	bob := testutil.CreateUser(t, s.App, "bob@example.com")
	alice, _ = s.App.FindRecordById("users", alice.Id)
	personal, err := s.App.FindRecordById("workspaces", alice.GetString("defaultWorkspace"))
	if err != nil {
		t.Fatal(err)
	}
	testutil.AddMember(t, s.App, personal, bob, "member")
	code, body := call(t, s, "DELETE", "/api/account", alice, `{"password":"password1234"}`)
	if code != http.StatusConflict {
		t.Fatalf("%d %v", code, body)
	}
	if first := body["workspaces"].([]any)[0].(map[string]any); first["personal"] != true {
		t.Errorf("the personal flag is missing: %v", first)
	}
}
