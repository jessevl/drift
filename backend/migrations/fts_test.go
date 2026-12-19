// @file fts_test.go
// @description Tests that inserts, updates, soft deletes, restores, hides and deletes keep items_fts, items_name_fts and tasks_fts in sync. Since migration 005 the item tables hold every visible item, trashed or not; search filters the trash.
package migrations_test

import (
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/testutil"
	"drift/migrations"
)

// match returns the names of items found by a MATCH query on the given FTS table.
func match(t testing.TB, app core.App, table, query string) []string {
	t.Helper()
	var names []string
	err := app.DB().NewQuery("SELECT i.name FROM " + table + " f JOIN items i ON i.rowid = f.rowid WHERE " + table + " MATCH {:q} ORDER BY i.name").
		Bind(dbx.Params{"q": query}).Column(&names)
	if err != nil {
		t.Fatalf("%s MATCH %q: %v", table, query, err)
	}
	return names
}

func assertFound(t testing.TB, got []string, want ...string) {
	t.Helper()
	if len(got) != len(want) {
		t.Fatalf("got %v, want %v", got, want)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("got %v, want %v", got, want)
		}
	}
}

func TestItemsFTSLifecycle(t *testing.T) {
	app := testutil.NewApp(t)
	user := testutil.CreateUser(t, app, "a@example.com")
	ws := testutil.CreateWorkspace(t, app, user, "Team")

	page := testutil.CreateItem(t, app, ws, "", "Budget.dpage", "page")
	page.Set("docText", "quarterly forecast and headcount")
	page.Set("excerpt", "forecast overview")
	if err := app.Save(page); err != nil {
		t.Fatal(err)
	}

	t.Run("insert and update are searchable by content and by name", func(t *testing.T) {
		assertFound(t, match(t, app, "items_fts", "forecast"), "Budget.dpage")
		assertFound(t, match(t, app, "items_fts", "Budget"), "Budget.dpage")
		assertFound(t, match(t, app, "items_name_fts", "udge"), "Budget.dpage")
	})

	t.Run("an update replaces the indexed text", func(t *testing.T) {
		page.Set("docText", "annual plan")
		page.Set("excerpt", "overview")
		page.Set("name", "Plan.dpage")
		if err := app.Save(page); err != nil {
			t.Fatal(err)
		}
		assertFound(t, match(t, app, "items_fts", "forecast"))
		assertFound(t, match(t, app, "items_fts", "annual"), "Plan.dpage")
		assertFound(t, match(t, app, "items_name_fts", "udge"))
		assertFound(t, match(t, app, "items_name_fts", `"lan.d"`), "Plan.dpage")
	})

	t.Run("unrelated updates leave the index alone", func(t *testing.T) {
		page.Set("size", 123)
		page.Set("order", 5)
		if err := app.Save(page); err != nil {
			t.Fatal(err)
		}
		assertFound(t, match(t, app, "items_fts", "annual"), "Plan.dpage")
	})

	t.Run("a soft delete and a restore leave the index alone (search filters the trash)", func(t *testing.T) {
		page.Set("deleted", "2026-10-09T10:00:00Z")
		if err := app.Save(page); err != nil {
			t.Fatal(err)
		}
		assertFound(t, match(t, app, "items_fts", "annual"), "Plan.dpage")
		assertFound(t, match(t, app, "items_name_fts", "Plan"), "Plan.dpage")

		page.Set("deleted", "")
		if err := app.Save(page); err != nil {
			t.Fatal(err)
		}
		assertFound(t, match(t, app, "items_fts", "annual"), "Plan.dpage")
		assertFound(t, match(t, app, "items_name_fts", "Plan"), "Plan.dpage")
	})

	t.Run("hidden items are never indexed", func(t *testing.T) {
		junk := core.NewRecord(page.Collection())
		junk.Set("workspace", ws.Id)
		junk.Set("name", "._Secretname")
		junk.Set("type", "file")
		junk.Set("hidden", true)
		if err := app.Save(junk); err != nil {
			t.Fatal(err)
		}
		assertFound(t, match(t, app, "items_name_fts", "Secretname"))

		junk.Set("hidden", false)
		if err := app.Save(junk); err != nil {
			t.Fatal(err)
		}
		assertFound(t, match(t, app, "items_name_fts", "Secretname"), "._Secretname")

		junk.Set("hidden", true)
		if err := app.Save(junk); err != nil {
			t.Fatal(err)
		}
		assertFound(t, match(t, app, "items_name_fts", "Secretname"))
	})

	t.Run("deleting an item removes it from the index", func(t *testing.T) {
		if err := app.Delete(page); err != nil {
			t.Fatal(err)
		}
		assertFound(t, match(t, app, "items_fts", "annual"))
		assertFound(t, match(t, app, "items_name_fts", "Plan"))
	})

	t.Run("deleting an already soft-deleted item is safe", func(t *testing.T) {
		gone := testutil.CreateItem(t, app, ws, "", "gone.txt", "file")
		gone.Set("deleted", "2026-10-09T10:00:00Z")
		if err := app.Save(gone); err != nil {
			t.Fatal(err)
		}
		if err := app.Delete(gone); err != nil {
			t.Fatal(err)
		}
		// The indexes hold exactly the visible items, trashed or not: purged and hidden ones must not leave rows behind.
		for _, table := range []string{"items_fts", "items_name_fts"} {
			var indexed, live int
			if err := app.DB().NewQuery("SELECT COUNT(*) FROM " + table + "_docsize").Row(&indexed); err != nil {
				t.Fatal(err)
			}
			if err := app.DB().NewQuery("SELECT COUNT(*) FROM items WHERE hidden = 0").Row(&live); err != nil {
				t.Fatal(err)
			}
			if indexed != live {
				t.Errorf("%s indexes %d rows, but %d items are visible", table, indexed, live)
			}
		}
	})
}

func TestTrigramFindsSubstrings(t *testing.T) {
	app := testutil.NewApp(t)
	user := testutil.CreateUser(t, app, "a@example.com")
	ws := testutil.CreateWorkspace(t, app, user, "Team")
	testutil.CreateItem(t, app, ws, "", "Invoice-2026.pdf", "file")
	testutil.CreateItem(t, app, ws, "", "Holiday.jpg", "file")

	assertFound(t, match(t, app, "items_name_fts", "voice"), "Invoice-2026.pdf")
	assertFound(t, match(t, app, "items_name_fts", "INVOICE"), "Invoice-2026.pdf")
	assertFound(t, match(t, app, "items_name_fts", `"2026"`), "Invoice-2026.pdf")
}

func TestTasksFTS(t *testing.T) {
	app := testutil.NewApp(t)
	user := testutil.CreateUser(t, app, "a@example.com")
	ws := testutil.CreateWorkspace(t, app, user, "Team")
	list := testutil.CreateItem(t, app, ws, "", "Inbox.dtasks", "tasks")

	col, err := app.FindCollectionByNameOrId("tasks")
	if err != nil {
		t.Fatal(err)
	}
	task := core.NewRecord(col)
	task.Set("workspace", ws.Id)
	task.Set("list", list.Id)
	task.Set("title", "Buy groceries")
	task.Set("description", "milk and bread")
	if err := app.Save(task); err != nil {
		t.Fatal(err)
	}

	search := func(q string) []string {
		var ids []string
		err := app.DB().NewQuery("SELECT t.id FROM tasks_fts f JOIN tasks t ON t.rowid = f.rowid WHERE tasks_fts MATCH {:q}").Bind(dbx.Params{"q": q}).Column(&ids)
		if err != nil {
			t.Fatal(err)
		}
		return ids
	}

	if got := search("grocery"); len(got) != 1 || got[0] != task.Id { // porter stemming: groceries -> grocery
		t.Fatalf("title search found %v", got)
	}
	if got := search("bread"); len(got) != 1 {
		t.Fatalf("description search found %v", got)
	}

	task.Set("title", "Call mom")
	if err := app.Save(task); err != nil {
		t.Fatal(err)
	}
	if got := search("grocery"); len(got) != 0 {
		t.Fatalf("stale entry after update: %v", got)
	}
	if got := search("mom"); len(got) != 1 {
		t.Fatalf("updated title not found: %v", got)
	}

	if err := app.Delete(task); err != nil {
		t.Fatal(err)
	}
	if got := search("mom"); len(got) != 0 {
		t.Fatalf("stale entry after delete: %v", got)
	}
}

func TestItemsFTSStemsPlurals(t *testing.T) {
	app := testutil.NewApp(t)
	user := testutil.CreateUser(t, app, "a@example.com")
	ws := testutil.CreateWorkspace(t, app, user, "Team")
	page := testutil.CreateItem(t, app, ws, "", "Notes.dpage", "page")
	page.Set("docText", "test fixture for the invoice run")
	if err := app.Save(page); err != nil {
		t.Fatal(err)
	}
	t.Run("a fresh database matches the singular for a plural query and back", func(t *testing.T) {
		assertFound(t, match(t, app, "items_fts", `"fixtures"*`), "Notes.dpage")
		assertFound(t, match(t, app, "items_fts", `"invoicing"*`), "Notes.dpage")
	})
	t.Run("rebuilding an unstemmed index keeps every visible item", func(t *testing.T) {
		for _, s := range []string{
			`DROP TABLE items_fts`,
			`CREATE VIRTUAL TABLE items_fts USING fts5(name, docText, excerpt, content='items', content_rowid='rowid', tokenize='unicode61')`,
			`INSERT INTO items_fts(rowid, name, docText, excerpt) SELECT rowid, name, docText, excerpt FROM items WHERE hidden = 0`,
		} {
			if _, err := app.DB().NewQuery(s).Execute(); err != nil {
				t.Fatal(err)
			}
		}
		assertFound(t, match(t, app, "items_fts", `"fixtures"*`))
		if err := migrations.RunFTSPorter(app); err != nil {
			t.Fatal(err)
		}
		assertFound(t, match(t, app, "items_fts", `"fixtures"*`), "Notes.dpage")
		if err := migrations.RunFTSPorter(app); err != nil { // idempotent
			t.Fatal(err)
		}
	})
}
