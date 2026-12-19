// @file hooks_test.go
// @description Tests the workspace hooks: personal workspace on signup, owner membership, server-managed fields, and the deletion cascade.
package workspaces_test

import (
	"errors"
	"net/http"
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tests"

	"drift/internal/testutil"
	"drift/internal/workspaces"
)

func newHooksServer(t *testing.T) *testutil.Server {
	return testutil.NewServer(t, func(app *tests.TestApp) { workspaces.RegisterHooks(app) })
}

func memberships(t *testing.T, app core.App, workspaceID string) []*core.Record {
	t.Helper()
	recs, err := app.FindAllRecords("workspace_members", dbxEq("workspace", workspaceID))
	if err != nil {
		t.Fatal(err)
	}
	return recs
}

func TestSignupCreatesPersonalWorkspace(t *testing.T) {
	s := newHooksServer(t)

	// A real signup request, not a direct save.
	rec := s.Do(testutil.Request{
		Method: http.MethodPost,
		URL:    "/api/collections/users/records",
		Body:   `{"email":"new@example.com","password":"password1234","passwordConfirm":"password1234"}`,
	})
	if rec.Code != http.StatusOK {
		t.Fatalf("signup: status %d (%s)", rec.Code, rec.Body)
	}

	user, err := s.App.FindAuthRecordByEmail("users", "new@example.com")
	if err != nil {
		t.Fatal(err)
	}
	wsID := user.GetString("defaultWorkspace")
	if wsID == "" {
		t.Fatal("defaultWorkspace was not set")
	}
	ws, err := s.App.FindRecordById("workspaces", wsID)
	if err != nil {
		t.Fatal(err)
	}
	if ws.GetString("name") != workspaces.PersonalWorkspaceName || !ws.GetBool("isPersonal") || ws.GetString("owner") != user.Id {
		t.Fatalf("unexpected personal workspace: %v", ws.FieldsData())
	}
	ms := memberships(t, s.App, wsID)
	if len(ms) != 1 || ms[0].GetString("user") != user.Id || ms[0].GetString("role") != "owner" {
		t.Fatalf("expected a single owner membership, got %d", len(ms))
	}
}

func TestSignupRollsBackWhenWorkspaceCreationFails(t *testing.T) {
	s := testutil.NewServer(t, func(app *tests.TestApp) {
		app.OnRecordCreate("workspaces").BindFunc(func(e *core.RecordEvent) error {
			return errors.New("boom")
		})
		workspaces.RegisterHooks(app)
	})

	users, _ := s.App.FindCollectionByNameOrId("users")
	user := core.NewRecord(users)
	user.SetEmail("doomed@example.com")
	user.SetPassword("password1234")
	if err := s.App.Save(user); err == nil {
		t.Fatal("expected the signup to fail")
	}
	if _, err := s.App.FindAuthRecordByEmail("users", "doomed@example.com"); err == nil {
		t.Fatal("the user must not exist when its personal workspace could not be created")
	}
}

func TestWorkspaceCreationAddsOwnerMembership(t *testing.T) {
	s := newHooksServer(t)
	user := testutil.CreateUser(t, s.App, "a@example.com")

	// Hostile body: tries to be owned by someone else, personal, and to start with storage used.
	other := testutil.CreateUser(t, s.App, "b@example.com")
	rec := s.Do(testutil.Request{
		Method: http.MethodPost,
		URL:    "/api/collections/workspaces/records",
		Token:  testutil.Token(t, user),
		Body:   `{"name":"Mine","owner":"` + other.Id + `","isPersonal":true,"storageUsed":999}`,
	})
	if rec.Code != http.StatusOK {
		t.Fatalf("create workspace: status %d (%s)", rec.Code, rec.Body)
	}
	all, err := s.App.FindAllRecords("workspaces", dbxEq("name", "Mine"))
	if err != nil || len(all) != 1 {
		t.Fatalf("expected one workspace, got %d (%v)", len(all), err)
	}
	ws := all[0]
	if ws.GetString("owner") != user.Id || ws.GetBool("isPersonal") || ws.GetInt("storageUsed") != 0 {
		t.Fatalf("server-managed fields were not forced: %v", ws.FieldsData())
	}
	ms := memberships(t, s.App, ws.Id)
	if len(ms) != 1 || ms[0].GetString("user") != user.Id || ms[0].GetString("role") != "owner" {
		t.Fatalf("expected the creator as the only owner member, got %d rows", len(ms))
	}
}

func TestWorkspaceDeletionCascadesToMemberships(t *testing.T) {
	s := newHooksServer(t)
	owner := testutil.CreateUser(t, s.App, "owner@example.com")
	member := testutil.CreateUser(t, s.App, "member@example.com")
	ws := testutil.CreateWorkspace(t, s.App, owner, "Team")
	testutil.AddMember(t, s.App, ws, member, "member")
	keep := testutil.CreateWorkspace(t, s.App, owner, "Keep")
	for _, w := range []string{ws.Id, keep.Id} {
		if _, err := s.App.DB().NewQuery("INSERT INTO linked_access (workspace, folder, user) VALUES ({:ws}, 'media', {:u})").
			Bind(dbx.Params{"ws": w, "u": member.Id}).Execute(); err != nil {
			t.Fatal(err)
		}
	}

	rec := s.Do(testutil.Request{Method: http.MethodDelete, URL: "/api/collections/workspaces/records/" + ws.Id, Token: testutil.Token(t, owner)})
	if rec.Code != http.StatusNoContent {
		t.Fatalf("delete: status %d (%s)", rec.Code, rec.Body)
	}
	if _, err := s.App.FindRecordById("workspaces", ws.Id); err == nil {
		t.Fatal("workspace still exists")
	}
	if n := len(memberships(t, s.App, ws.Id)); n != 0 {
		t.Fatalf("%d memberships left behind", n)
	}
	if n := len(memberships(t, s.App, keep.Id)); n != 1 {
		t.Fatalf("another workspace's memberships were touched: %d left", n)
	}
	var left []struct{ Workspace string }
	if err := s.App.DB().NewQuery("SELECT workspace FROM linked_access").All(&left); err != nil {
		t.Fatal(err)
	}
	if len(left) != 1 || left[0].Workspace != keep.Id {
		t.Fatalf("linked_access after the delete: %+v, want only the kept workspace's row", left)
	}
}

func TestPersonalWorkspaceCannotBeDeleted(t *testing.T) {
	s := newHooksServer(t)
	user := testutil.CreateUser(t, s.App, "a@example.com")
	personal, err := s.App.FindRecordById("workspaces", user.GetString("defaultWorkspace"))
	if err != nil {
		// CreateUser returns the record before the hook's raw update; reload.
		user, _ = s.App.FindRecordById("users", user.Id)
		personal, err = s.App.FindRecordById("workspaces", user.GetString("defaultWorkspace"))
		if err != nil {
			t.Fatal(err)
		}
	}

	// The access rule already hides it from the owner; a superuser reaches the hook.
	if err := s.App.Delete(personal); err == nil || !strings.Contains(err.Error(), "personal workspace") {
		t.Fatalf("expected the hook to refuse, got %v", err)
	}
	if _, err := s.App.FindRecordById("workspaces", personal.Id); err != nil {
		t.Fatal("personal workspace was deleted")
	}
}

func TestDefaultWorkspaceMustBeOneTheUserBelongsTo(t *testing.T) {
	s := newHooksServer(t)
	alice := testutil.CreateUser(t, s.App, "alice@example.com")
	bob := testutil.CreateUser(t, s.App, "bob@example.com")
	team := testutil.CreateWorkspace(t, s.App, alice, "Team")
	bobs := bob.GetString("defaultWorkspace")
	patch := func(workspace string) int {
		return s.Do(testutil.Request{
			Method: http.MethodPatch,
			URL:    "/api/collections/users/records/" + alice.Id,
			Token:  testutil.Token(t, alice),
			Body:   `{"defaultWorkspace":"` + workspace + `"}`,
		}).Code
	}

	if code := patch(bobs); code != http.StatusBadRequest {
		t.Errorf("someone else's workspace: got %d, want 400", code)
	}
	if code := patch(team.Id); code != http.StatusOK {
		t.Errorf("a workspace of hers: got %d, want 200", code)
	}
	if code := patch(""); code != http.StatusOK {
		t.Errorf("clearing it: got %d, want 200", code)
	}
}
