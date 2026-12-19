// @file rules_test.go
// @description Tests the workspace and membership collection access rules through PocketBase's record API, including cross-workspace escalation attempts.
package workspaces_test

import (
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/testutil"
)

// rulesWorld has two unrelated teams so rule bugs that match "any row" instead of "the same row" show up.
type rulesWorld struct {
	s                       *testutil.Server
	ownerA, adminA, memberA *core.Record
	ownerB                  *core.Record
	teamA, teamB            *core.Record
	tok                     map[string]string
}

func newRulesWorld(t *testing.T) *rulesWorld {
	s := newHooksServer(t)
	w := &rulesWorld{s: s, tok: map[string]string{}}
	w.ownerA = testutil.CreateUser(t, s.App, "ownera@example.com")
	w.adminA = testutil.CreateUser(t, s.App, "admina@example.com")
	w.memberA = testutil.CreateUser(t, s.App, "membera@example.com")
	w.ownerB = testutil.CreateUser(t, s.App, "ownerb@example.com")
	w.teamA = testutil.CreateWorkspace(t, s.App, w.ownerA, "Team A")
	w.teamB = testutil.CreateWorkspace(t, s.App, w.ownerB, "Team B")
	testutil.AddMember(t, s.App, w.teamA, w.adminA, "admin")
	testutil.AddMember(t, s.App, w.teamA, w.memberA, "member")
	for name, u := range map[string]*core.Record{"ownerA": w.ownerA, "adminA": w.adminA, "memberA": w.memberA, "ownerB": w.ownerB} {
		w.tok[name] = testutil.Token(t, u)
	}
	return w
}

func (w *rulesWorld) do(method, url, who, body string) (int, string) {
	rec := w.s.Do(testutil.Request{Method: method, URL: url, Token: w.tok[who], Body: body})
	return rec.Code, rec.Body.String()
}

func TestWorkspaceReadRules(t *testing.T) {
	w := newRulesWorld(t)
	rec := "/api/collections/workspaces/records"

	if code, _ := w.do("GET", rec+"/"+w.teamA.Id, "memberA", ""); code != 200 {
		t.Errorf("a member must see their workspace, got %d", code)
	}
	if code, _ := w.do("GET", rec+"/"+w.teamB.Id, "memberA", ""); code != 404 {
		t.Errorf("a member of A must not see workspace B, got %d", code)
	}
	if code, _ := w.do("GET", rec+"/"+w.teamA.Id, "", ""); code != 404 {
		t.Errorf("anonymous must not see workspaces, got %d", code)
	}

	code, body := w.do("GET", rec, "memberA", "")
	if code != 200 || !strings.Contains(body, w.teamA.Id) || strings.Contains(body, w.teamB.Id) {
		t.Errorf("list for memberA must contain only team A (and their own personal one): %d %s", code, body)
	}
}

func TestWorkspaceUpdateRules(t *testing.T) {
	w := newRulesWorld(t)
	url := "/api/collections/workspaces/records/" + w.teamA.Id

	tests := []struct {
		who, body string
		want      int
	}{
		{"ownerA", `{"name":"Renamed by owner"}`, 200},
		{"adminA", `{"name":"Renamed by admin"}`, 200},
		{"memberA", `{"name":"Renamed by member"}`, 404},
		{"ownerB", `{"name":"Renamed by stranger"}`, 404},
		{"ownerA", `{"storageUsed":5}`, 404},
		{"adminA", `{"isPersonal":true}`, 404},
		{"adminA", `{"owner":"` + w.adminA.Id + `"}`, 404},
	}
	for _, tc := range tests {
		if code, body := w.do("PATCH", url, tc.who, tc.body); code != tc.want {
			t.Errorf("%s PATCH %s: status %d, want %d (%s)", tc.who, tc.body, code, tc.want, body)
		}
	}

	// A member who is an admin of another workspace must not gain admin rights here.
	adminOfB := testutil.CreateUser(t, w.s.App, "adminofb@example.com")
	testutil.AddMember(t, w.s.App, w.teamB, adminOfB, "admin")
	testutil.AddMember(t, w.s.App, w.teamA, adminOfB, "member")
	w.tok["adminOfB"] = testutil.Token(t, adminOfB)
	if code, body := w.do("PATCH", url, "adminOfB", `{"name":"escalated"}`); code != 404 {
		t.Errorf("admin of B who is only a member of A renamed A: %d %s", code, body)
	}
}

func TestWorkspaceDeleteRules(t *testing.T) {
	w := newRulesWorld(t)
	url := "/api/collections/workspaces/records/" + w.teamA.Id

	for _, who := range []string{"memberA", "adminA", "ownerB"} {
		if code, _ := w.do("DELETE", url, who, ""); code != 404 {
			t.Errorf("%s must not delete the workspace, got %d", who, code)
		}
	}
	if code, body := w.do("DELETE", url, "ownerA", ""); code != 204 {
		t.Errorf("owner must delete the workspace, got %d %s", code, body)
	}
}

func TestMembershipRules(t *testing.T) {
	w := newRulesWorld(t)
	rec := "/api/collections/workspace_members/records"
	newUser := testutil.CreateUser(t, w.s.App, "invitee@example.com")
	add := func(ws *core.Record, user *core.Record, role string) string {
		return `{"workspace":"` + ws.Id + `","user":"` + user.Id + `","role":"` + role + `"}`
	}

	// Only the workspace owner adds members.
	if code, body := w.do("POST", rec, "ownerA", add(w.teamA, newUser, "member")); code != 200 {
		t.Fatalf("owner invites: %d %s", code, body)
	}
	if code, _ := w.do("POST", rec, "adminA", add(w.teamA, w.ownerB, "member")); code != 400 {
		t.Errorf("admin must not add members, got %d", code)
	}
	if code, _ := w.do("POST", rec, "memberA", add(w.teamA, w.memberA, "admin")); code != 400 {
		t.Errorf("member must not promote themselves, got %d", code)
	}
	// The owner of one workspace must not be able to join another one.
	if code, _ := w.do("POST", rec, "ownerB", add(w.teamA, w.ownerB, "member")); code != 400 {
		t.Errorf("owner of B must not add themselves to A, got %d", code)
	}
	// Nobody hands out the owner role.
	if code, _ := w.do("POST", rec, "ownerA", add(w.teamA, w.ownerB, "owner")); code != 400 {
		t.Errorf("owner role must not be grantable, got %d", code)
	}

	adminRow, err := w.s.App.FindFirstRecordByFilter("workspace_members", "workspace = {:w} && user = {:u}", map[string]any{"w": w.teamA.Id, "u": w.adminA.Id})
	if err != nil {
		t.Fatal(err)
	}
	ownerRow, _ := w.s.App.FindFirstRecordByFilter("workspace_members", "workspace = {:w} && user = {:u}", map[string]any{"w": w.teamA.Id, "u": w.ownerA.Id})

	if code, _ := w.do("PATCH", rec+"/"+adminRow.Id, "ownerA", `{"role":"member"}`); code != 200 {
		t.Errorf("owner changes a role, got %d", code)
	}
	if code, _ := w.do("PATCH", rec+"/"+adminRow.Id, "ownerA", `{"role":"owner"}`); code != 404 && code != 400 {
		t.Errorf("owner role must not be grantable by update, got %d", code)
	}
	if code, _ := w.do("PATCH", rec+"/"+adminRow.Id, "adminA", `{"role":"owner"}`); code != 404 {
		t.Errorf("admin must not edit memberships, got %d", code)
	}
	if code, _ := w.do("DELETE", rec+"/"+ownerRow.Id, "ownerA", ""); code != 404 {
		t.Errorf("the owner's own membership must not be deletable, got %d", code)
	}
	if code, _ := w.do("DELETE", rec+"/"+adminRow.Id, "memberA", ""); code != 404 {
		t.Errorf("members must not remove members, got %d", code)
	}
	if code, _ := w.do("DELETE", rec+"/"+adminRow.Id, "ownerA", ""); code != 204 {
		t.Errorf("owner removes a member, got %d", code)
	}

	// Reads are limited to fellow members.
	code, body := w.do("GET", rec+"?filter=workspace%3D%27"+w.teamB.Id+"%27", "memberA", "")
	if code != 200 || strings.Contains(body, w.ownerB.Id) {
		t.Errorf("memberA must not read team B's memberships: %d %s", code, body)
	}
	if code, body := w.do("GET", rec+"?filter=workspace%3D%27"+w.teamA.Id+"%27", "memberA", ""); code != 200 || !strings.Contains(body, w.ownerA.Id) {
		t.Errorf("memberA must read team A's memberships: %d %s", code, body)
	}
}
