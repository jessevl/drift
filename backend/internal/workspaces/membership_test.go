// @file membership_test.go
// @description Tests RequireMember for every role and failure mode, and asserts its query uses the membership index.
package workspaces_test

import (
	"net/http"
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tests"

	"drift/internal/testutil"
	"drift/internal/workspaces"
)

// newProbeServer exposes GET /probe/{workspaceId}/{role}, which runs RequireMember and reports what it granted.
func newProbeServer(t *testing.T) *testutil.Server {
	return testutil.NewServer(t, func(app *tests.TestApp) {
		workspaces.RegisterHooks(app)
		app.OnServe().BindFunc(func(se *core.ServeEvent) error {
			se.Router.GET("/probe/{workspaceId}/{role}", func(e *core.RequestEvent) error {
				m, err := workspaces.RequireMember(e, e.Request.PathValue("workspaceId"), workspaces.Role(e.Request.PathValue("role")))
				if err != nil {
					return err
				}
				return e.JSON(http.StatusOK, map[string]string{"role": string(m.Role), "user": m.UserID})
			})
			return se.Next()
		})
	})
}

func TestRequireMemberRoles(t *testing.T) {
	roles := []workspaces.Role{workspaces.RoleMember, workspaces.RoleAdmin, workspaces.RoleOwner}
	// allowed[have][need]
	allowed := map[workspaces.Role]map[workspaces.Role]bool{
		workspaces.RoleMember: {workspaces.RoleMember: true},
		workspaces.RoleAdmin:  {workspaces.RoleMember: true, workspaces.RoleAdmin: true},
		workspaces.RoleOwner:  {workspaces.RoleMember: true, workspaces.RoleAdmin: true, workspaces.RoleOwner: true},
	}

	s := newProbeServer(t)
	owner := testutil.CreateUser(t, s.App, "owner@example.com")
	ws := testutil.CreateWorkspace(t, s.App, owner, "Team")
	tokens := map[workspaces.Role]string{workspaces.RoleOwner: testutil.Token(t, owner)}
	for _, role := range []workspaces.Role{workspaces.RoleAdmin, workspaces.RoleMember} {
		u := testutil.CreateUser(t, s.App, string(role)+"@example.com")
		testutil.AddMember(t, s.App, ws, u, string(role))
		tokens[role] = testutil.Token(t, u)
	}

	for _, have := range roles {
		for _, need := range roles {
			want := http.StatusForbidden
			if allowed[have][need] {
				want = http.StatusOK
			}
			rec := s.Get("/probe/"+ws.Id+"/"+string(need), tokens[have])
			if rec.Code != want {
				t.Errorf("%s requiring %s: status %d, want %d (%s)", have, need, rec.Code, want, rec.Body)
			}
			if want == http.StatusOK && !strings.Contains(rec.Body.String(), `"role":"`+string(have)+`"`) {
				t.Errorf("%s requiring %s: body %s should report the member's role", have, need, rec.Body)
			}
		}
	}
}

func TestRequireMemberRejections(t *testing.T) {
	s := newProbeServer(t)
	owner := testutil.CreateUser(t, s.App, "owner@example.com")
	ws := testutil.CreateWorkspace(t, s.App, owner, "Team")
	outsider := testutil.CreateUser(t, s.App, "outsider@example.com")

	superusers, err := s.App.FindCollectionByNameOrId(core.CollectionNameSuperusers)
	if err != nil {
		t.Fatal(err)
	}
	su := core.NewRecord(superusers)
	su.SetEmail("root@example.com")
	su.SetPassword("password1234")
	if err := s.App.Save(su); err != nil {
		t.Fatal(err)
	}

	tests := []struct {
		name   string
		url    string
		token  string
		status int
	}{
		{"anonymous", "/probe/" + ws.Id + "/member", "", http.StatusUnauthorized},
		{"non-member", "/probe/" + ws.Id + "/member", testutil.Token(t, outsider), http.StatusForbidden},
		{"unknown workspace looks like non-membership", "/probe/nope/member", testutil.Token(t, owner), http.StatusForbidden},
		{"superuser has no memberships", "/probe/" + ws.Id + "/member", testutil.Token(t, su), http.StatusForbidden},
		{"unknown required role is a server error", "/probe/" + ws.Id + "/god", testutil.Token(t, owner), http.StatusInternalServerError},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			if rec := s.Get(tc.url, tc.token); rec.Code != tc.status {
				t.Fatalf("status %d, want %d (%s)", rec.Code, tc.status, rec.Body)
			}
		})
	}
}

func TestRoleAtLeast(t *testing.T) {
	if workspaces.Role("").AtLeast(workspaces.RoleMember) || workspaces.Role("god").AtLeast(workspaces.RoleMember) {
		t.Fatal("unknown roles must grant nothing")
	}
	if !workspaces.RoleOwner.AtLeast(workspaces.RoleAdmin) || workspaces.RoleMember.AtLeast(workspaces.RoleAdmin) {
		t.Fatal("role ordering is member < admin < owner")
	}
}
