// @file seed_test.go
// @description Tests the starter content (new users, counters, search), the demo user and its nightly reset with a fake clock.
package seed_test

import (
	"strings"
	"testing"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tests"

	"drift/internal/items"
	"drift/internal/search"
	"drift/internal/seed"
	"drift/internal/testutil"
	"drift/internal/workspaces"
)

var fixedNow = func() time.Time { return time.Date(2026, 3, 10, 9, 0, 0, 0, time.UTC) }

func newApp(t *testing.T) *tests.TestApp {
	app := testutil.NewApp(t)
	workspaces.RegisterHooks(app)
	items.RegisterHooks(app)
	seed.RegisterHooks(app, fixedNow)
	return app
}

type listed struct {
	Name, Type, Path, System string
	Parent, Index, ID        string
}

func allItems(t *testing.T, app core.App, workspace string) []listed {
	t.Helper()
	var rows []struct {
		ID     string `db:"id"`
		Name   string `db:"name"`
		Type   string `db:"type"`
		Parent string `db:"parent"`
		System string `db:"system"`
		Index  string `db:"index"`
	}
	err := app.DB().NewQuery("SELECT id, name, type, parent, system, `index` FROM items WHERE workspace = {:ws} AND deleted = '' ORDER BY path, name").
		Bind(dbx.Params{"ws": workspace}).All(&rows)
	if err != nil {
		t.Fatal(err)
	}
	out := make([]listed, len(rows))
	for i, r := range rows {
		out[i] = listed{ID: r.ID, Name: r.Name, Type: r.Type, Parent: r.Parent, System: r.System, Index: r.Index}
	}
	return out
}

func personalWorkspace(t *testing.T, app core.App, user *core.Record) string {
	t.Helper()
	fresh, err := app.FindRecordById("users", user.Id)
	if err != nil {
		t.Fatal(err)
	}
	return fresh.GetString("defaultWorkspace")
}

func pathOf(list []listed, id string) string {
	byID := map[string]listed{}
	for _, it := range list {
		byID[it.ID] = it
	}
	var parts []string
	for cur, ok := byID[id]; ok; cur, ok = byID[cur.Parent] {
		parts = append([]string{cur.Name}, parts...)
	}
	return strings.Join(parts, "/")
}

func TestANewUserGetsTheStarterContent(t *testing.T) {
	app := newApp(t)
	user := testutil.CreateUser(t, app, "new@example.com")
	ws := personalWorkspace(t, app, user)

	list := allItems(t, app, ws)
	have := map[string]listed{}
	for _, it := range list {
		have[pathOf(list, it.ID)] = it
	}
	for path, wantType := range map[string]string{
		"Pages/" + seed.WelcomePage:                         "page",
		"Pages/" + seed.GettingStarted:                      "folder",
		"Pages/Getting started/Getting started.dpage":       "page",
		"Pages/Getting started/Everything is a file.dpage":  "page",
		"Pages/Getting started/Organize with folders.dpage": "page",
		"Pages/Getting started/Keyboard shortcuts.dpage":    "page",
		"Tasks/" + seed.StarterTaskList:                     "tasks",
		"Whiteboards/" + seed.StarterBoard:                  "whiteboard",
		"Tasks/Inbox.dtasks":                                "tasks",
		"Pages/Journal":                                     "folder",
	} {
		it, ok := have[path]
		if !ok || it.Type != wantType {
			t.Errorf("%s: missing or wrong type (%+v)", path, it)
		}
	}

	// A starter page shows its name as the title, so its document does not open with a heading that repeats it.
	var headings int
	_ = app.DB().NewQuery("SELECT COUNT(*) FROM items WHERE workspace = {:ws} AND type = 'page' AND doc LIKE '%\"HeadingOne\"%'").Bind(dbx.Params{"ws": ws}).Row(&headings)
	if headings != 0 {
		t.Errorf("%d starter pages open with an H1 that repeats the name", headings)
	}

	// The page folder is a real page folder: its index is the page with the folder's name.
	folder := have["Pages/Getting started"]
	if folder.Index != have["Pages/Getting started/Getting started.dpage"].ID {
		t.Errorf("index of the page folder = %q", folder.Index)
	}

	var tasks int
	_ = app.DB().NewQuery("SELECT COUNT(*) FROM tasks WHERE workspace = {:ws} AND list = {:l}").
		Bind(dbx.Params{"ws": ws, "l": have["Tasks/"+seed.StarterTaskList].ID}).Row(&tasks)
	if tasks != 5 {
		t.Errorf("starter tasks = %d, want 5", tasks)
	}
	var due string
	_ = app.DB().NewQuery("SELECT dueDate FROM tasks WHERE workspace = {:ws} AND title = 'Read the welcome page'").Bind(dbx.Params{"ws": ws}).Row(&due)
	if due != "2026-03-10" {
		t.Errorf("due date comes from the clock: %q", due)
	}

	// Counters equal a full recount, and the content is searchable.
	if bad, err := items.CheckCounters(app, ws); err != nil || len(bad) != 0 {
		t.Fatalf("counters differ from the recount: %v %+v", err, bad)
	}
	res, err := search.Run(app, search.Params{Query: "whiteboard", Workspace: ws, Limit: 20})
	if err != nil || len(res.Items) == 0 {
		t.Errorf("starter content is not searchable: %v %+v", err, res)
	}
}

func TestOtherWorkspacesAndLaterLoginsGetNoStarterContent(t *testing.T) {
	app := newApp(t)
	user := testutil.CreateUser(t, app, "new@example.com")
	other := testutil.CreateWorkspace(t, app, user, "Team")

	for _, it := range allItems(t, app, other.Id) {
		if it.System == "" {
			t.Errorf("a team workspace got %q", it.Name)
		}
	}
	before := len(allItems(t, app, personalWorkspace(t, app, user)))
	if _, err := app.FindAuthRecordByEmail("users", "new@example.com"); err != nil {
		t.Fatal(err)
	}
	if after := len(allItems(t, app, personalWorkspace(t, app, user))); after != before {
		t.Errorf("content changed without a signup: %d -> %d", before, after)
	}
}

func TestDemoUserIsCreatedOnceWithStarterContent(t *testing.T) {
	app := newApp(t)
	if err := seed.EnsureDemoUser(app, "pw-for-tests"); err != nil {
		t.Fatal(err)
	}
	if err := seed.EnsureDemoUser(app, "pw-for-tests"); err != nil {
		t.Fatal(err)
	}
	var users int
	_ = app.DB().NewQuery("SELECT COUNT(*) FROM users WHERE email = {:e}").Bind(dbx.Params{"e": seed.DemoEmail}).Row(&users)
	if users != 1 {
		t.Fatalf("%d demo users", users)
	}
	user, _ := app.FindAuthRecordByEmail("users", seed.DemoEmail)
	if !user.ValidatePassword("pw-for-tests") {
		t.Error("the demo password does not work")
	}
	if n := len(allItems(t, app, user.GetString("defaultWorkspace"))); n < 10 {
		t.Errorf("demo workspace has %d items", n)
	}
}

func TestDemoResetRestoresTheStarterStateWithAFakeClock(t *testing.T) {
	app := newApp(t)
	if err := seed.EnsureDemoUser(app, "pw-for-tests"); err != nil {
		t.Fatal(err)
	}
	user, _ := app.FindAuthRecordByEmail("users", seed.DemoEmail)
	ws := user.GetString("defaultWorkspace")
	snapshot := func() []string {
		list := allItems(t, app, ws)
		var names []string
		for _, it := range list {
			names = append(names, pathOf(list, it.ID))
		}
		return names
	}
	want := snapshot()

	// A visitor makes a mess: new items at the root and in system folders, renames, deletes, extra tasks.
	root := testutil.CreateItem(t, app, mustWorkspace(t, app, ws), "", "Visitor folder", "folder")
	testutil.CreateItem(t, app, mustWorkspace(t, app, ws), root.Id, "junk.dpage", "page")
	list := allItems(t, app, ws)
	var pagesID, welcomeID string
	for _, it := range list {
		if it.System == items.SystemPages {
			pagesID = it.ID
		}
		if it.Name == seed.WelcomePage {
			welcomeID = it.ID
		}
	}
	testutil.CreateItem(t, app, mustWorkspace(t, app, ws), pagesID, "Visitor note.dpage", "page")
	if _, err := items.SoftDelete(app, welcomeID); err != nil {
		t.Fatal(err)
	}
	col, _ := app.FindCollectionByNameOrId("tasks")
	inbox := ""
	for _, it := range list {
		if it.System == items.SystemInbox {
			inbox = it.ID
		}
	}
	task := core.NewRecord(col)
	task.Set("workspace", ws)
	task.Set("list", inbox)
	task.Set("title", "visitor task")
	if err := app.Save(task); err != nil {
		t.Fatal(err)
	}
	if got := snapshot(); len(got) == len(want) {
		t.Fatal("the visitor changed nothing")
	}

	// Two days later (fake clock) the nightly job runs.
	later := func() time.Time { return fixedNow().AddDate(0, 0, 2) }
	if err := seed.ResetDemo(app, later); err != nil {
		t.Fatal(err)
	}

	got := snapshot()
	if strings.Join(got, "|") != strings.Join(want, "|") {
		t.Fatalf("after the reset:\n%s\nwant:\n%s", strings.Join(got, "\n"), strings.Join(want, "\n"))
	}
	var tasks int
	_ = app.DB().NewQuery("SELECT COUNT(*) FROM tasks WHERE workspace = {:ws}").Bind(dbx.Params{"ws": ws}).Row(&tasks)
	if tasks != 5 {
		t.Errorf("tasks after the reset = %d, want the 5 starter tasks", tasks)
	}
	var due string
	_ = app.DB().NewQuery("SELECT dueDate FROM tasks WHERE title = 'Read the welcome page'").Row(&due)
	if due != "2026-03-12" {
		t.Errorf("due dates follow the clock at reset time: %q", due)
	}
	var trashed int
	_ = app.DB().NewQuery("SELECT COUNT(*) FROM items WHERE workspace = {:ws} AND deleted != ''").Bind(dbx.Params{"ws": ws}).Row(&trashed)
	if trashed != 0 {
		t.Errorf("%d items left in the trash", trashed)
	}
	if bad, err := items.CheckCounters(app, ws); err != nil || len(bad) != 0 {
		t.Errorf("counters after the reset: %v %+v", err, bad)
	}
}

func TestResetWithoutADemoUserDoesNothing(t *testing.T) {
	app := newApp(t)
	if err := seed.ResetDemo(app, fixedNow); err != nil {
		t.Fatal(err)
	}
}

func mustWorkspace(t *testing.T, app core.App, id string) *core.Record {
	t.Helper()
	ws, err := app.FindRecordById("workspaces", id)
	if err != nil {
		t.Fatal(err)
	}
	return ws
}
