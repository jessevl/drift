// @file app.go
// @description Test helpers: a temporary PocketBase app with the Drift schema, plus user, workspace and membership factories.
// Used by: tests in every backend package.
//
// NewApp returns a bare app (schema only). Each test registers the hooks and routes it exercises,
// which keeps this package free of imports from the packages under test. The migrated template, the test Server and
// Request are the kit's (frameer/go/testkit); this file binds them to Drift's name and home client address.
package testutil

import (
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tests"
	"github.com/jessevl/frameer/go/testkit"

	"drift/internal/photoscope"

	// Registers Drift's migrations; the kit's harness applies them to the temporary database.
	_ "drift/migrations"
)

// harness builds the migrated template once per test binary. Requests come from 192.168.1.10 by default: the
// database admin is refused from public addresses.
var harness = &testkit.Harness{Name: "drift", RemoteAddr: "192.168.1.10:40000"}

type (
	// Server is a test app plus its fully built HTTP router (Do, Get, Build, Restart, Handler).
	Server = testkit.Server
	// Request describes one HTTP call through Server.Do.
	Request = testkit.Request
)

// NewApp creates a temporary PocketBase app with the full Drift schema applied and removes it when the test ends.
func NewApp(t testing.TB) *tests.TestApp { return harness.NewApp(t) }

// NewAppFactory is for tests.ApiScenario.TestAppFactory; setup registers hooks and routes before the app serves.
func NewAppFactory(setup func(app *tests.TestApp)) func(t testing.TB) *tests.TestApp {
	return harness.NewAppFactory(setup)
}

// NewServer creates a test app, lets setup register hooks and OnServe routes, then builds the router.
// Create users and workspaces on s.App afterwards, so the registered hooks run for them.
func NewServer(t testing.TB, setup func(app *tests.TestApp)) *Server {
	return harness.NewServer(t, setup)
}

// CreateUser saves a verified user with the password "password1234". Hooks registered on app run as usual.
func CreateUser(t testing.TB, app core.App, email string) *core.Record {
	return testkit.CreateUser(t, app, email, "password1234")
}

// Token returns an auth token for the user, for the Authorization header in API tests.
func Token(t testing.TB, user *core.Record) string { return testkit.Token(t, user) }

// ExplainPlan returns the `EXPLAIN QUERY PLAN` detail lines for query, joined with newlines.
// Pass the same SQL the application runs, with {:name} placeholders and params bound, so the plan is the real one.
func ExplainPlan(t testing.TB, app core.App, query string, params dbx.Params) string {
	return testkit.ExplainPlan(t, app, query, params)
}

// CreateWorkspace saves a workspace owned by owner. Hooks registered on app run as usual,
// so with the workspace hooks registered the owner membership is created automatically.
func CreateWorkspace(t testing.TB, app core.App, owner *core.Record, name string) *core.Record {
	t.Helper()
	col, err := app.FindCollectionByNameOrId("workspaces")
	if err != nil {
		t.Fatal(err)
	}
	ws := core.NewRecord(col)
	ws.Set("name", name)
	ws.Set("owner", owner.Id)
	if err := app.Save(ws); err != nil {
		t.Fatalf("create workspace %s: %v", name, err)
	}
	// Photos shows only its folders. Most tests put media wherever is handy, so a test workspace starts with
	// the whole tree in scope; the Photos-folder tests clear this row (ClearPhotoScope) and choose folders.
	if _, err := app.DB().NewQuery("INSERT OR IGNORE INTO photo_scopes (workspace, prefix) VALUES ({:ws}, '')").Bind(dbx.Params{"ws": ws.Id}).Execute(); err != nil {
		t.Fatalf("scope workspace %s: %v", name, err)
	}
	return ws
}

// UseRealPhotoScope makes the test resolve the Photos folders for real (the default folder by name, or the chosen
// ones) instead of showing the whole tree, and restores the shortcut when the test ends. Do not use it in parallel tests.
func UseRealPhotoScope(t testing.TB) {
	t.Helper()
	photoscope.ScopeEverything = false
	t.Cleanup(func() { photoscope.ScopeEverything = true })
}

func init() { photoscope.ScopeEverything = true }

// AddMember saves a membership row directly (no access rules involved).
func AddMember(t testing.TB, app core.App, workspace, user *core.Record, role string) *core.Record {
	t.Helper()
	col, err := app.FindCollectionByNameOrId("workspace_members")
	if err != nil {
		t.Fatal(err)
	}
	m := core.NewRecord(col)
	m.Set("workspace", workspace.Id)
	m.Set("user", user.Id)
	m.Set("role", role)
	if err := app.Save(m); err != nil {
		t.Fatalf("add %s as %s: %v", user.Email(), role, err)
	}
	return m
}

// CreateItem saves an item directly (server-side, so no request guard applies).
// parent is a folder id or "" for the workspace root.
func CreateItem(t testing.TB, app core.App, workspace *core.Record, parent, name, itemType string) *core.Record {
	t.Helper()
	item, err := TryCreateItem(app, workspace, parent, name, itemType)
	if err != nil {
		t.Fatalf("create item %q: %v", name, err)
	}
	return item
}

// TryCreateItem is CreateItem for tests that expect the save to fail (for example a name conflict).
func TryCreateItem(app core.App, workspace *core.Record, parent, name, itemType string) (*core.Record, error) {
	col, err := app.FindCollectionByNameOrId("items")
	if err != nil {
		return nil, err
	}
	item := core.NewRecord(col)
	item.Set("workspace", workspace.Id)
	item.Set("parent", parent)
	item.Set("name", name)
	item.Set("type", itemType)
	return item, app.Save(item)
}
