// @file d_extensions_test.go
// @description Migration 010: old native extensions become d-prefixed; plain files, other types and live name clashes are handled; search follows.
package migrations_test

import (
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/testutil"
	"drift/migrations"
)

func TestDExtensionsMigration(t *testing.T) {
	app := testutil.NewApp(t)
	user := testutil.CreateUser(t, app, "a@example.com")
	ws := testutil.CreateWorkspace(t, app, user, "Team")
	folder := testutil.CreateItem(t, app, ws, "", "Docs", "folder")

	// The create hook would normalise the names, so the old names are written straight to the table.
	oldName := func(parent, name, itemType, old string) string {
		it := testutil.CreateItem(t, app, ws, parent, name, itemType)
		if _, err := app.DB().NewQuery("UPDATE items SET name = {:n} WHERE id = {:id}").Bind(dbx.Params{"n": old, "id": it.Id}).Execute(); err != nil {
			t.Fatal(err)
		}
		return it.Id
	}
	page := oldName(folder.Id, "Budget.dpage", "page", "Budget.page")
	list := oldName("", "Todo.dtasks", "tasks", "Todo.TASKS")
	board := oldName("", "Map.dboard", "whiteboard", "Map.whiteboard")
	clash := oldName("", "Plan.dpage", "page", "Plan.page")
	testutil.CreateItem(t, app, ws, "", "plan.DPAGE", "file") // a plain file already holds the new name
	plain := testutil.CreateItem(t, app, ws, "", "notes.page", "file")
	plainTasks := testutil.CreateItem(t, app, ws, "", "x.tasks", "file")

	if err := migrations.RunDExtensions(app); err != nil {
		t.Fatal(err)
	}
	name := func(id string) string {
		var n string
		if err := app.DB().NewQuery("SELECT name FROM items WHERE id = {:id}").Bind(dbx.Params{"id": id}).Row(&n); err != nil {
			t.Fatal(err)
		}
		return n
	}
	for id, want := range map[string]string{
		page: "Budget.dpage", list: "Todo.dtasks", board: "Map.dboard", clash: "Plan (2).dpage",
		plain.Id: "notes.page", plainTasks.Id: "x.tasks",
	} {
		if got := name(id); got != want {
			t.Errorf("item %s = %q, want %q", id, got, want)
		}
	}

	// Search follows through the update trigger.
	assertFound(t, match(t, app, "items_name_fts", "Budget"), "Budget.dpage")
	if got := match(t, app, "items_name_fts", "page"); len(got) != 0 && got[0] == "Budget.page" {
		t.Errorf("old name still searchable: %v", got)
	}

	// A second run changes nothing.
	if err := migrations.RunDExtensions(app); err != nil {
		t.Fatal(err)
	}
	if got := name(clash); got != "Plan (2).dpage" {
		t.Errorf("second run renamed again: %q", got)
	}
}
