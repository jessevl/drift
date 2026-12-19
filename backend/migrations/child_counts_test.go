// @file child_counts_test.go
// @description Migration 035d: childCount and rootCount appear once when the migration runs twice, the backfill counts only live, visible children, and the Created and Kind listing indexes exist.
package migrations_test

import (
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/testutil"
	"drift/migrations"
)

func TestChildCountsMigration(t *testing.T) {
	app := testutil.NewApp(t)
	items, err := app.FindCollectionByNameOrId("items")
	if err != nil {
		t.Fatal(err)
	}
	ws, err := app.FindCollectionByNameOrId("workspaces")
	if err != nil {
		t.Fatal(err)
	}
	// Return to the state before the migration.
	items.Fields.RemoveByName("childCount")
	ws.Fields.RemoveByName("rootCount")
	if err := app.Save(items); err != nil {
		t.Fatal(err)
	}
	if err := app.Save(ws); err != nil {
		t.Fatal(err)
	}
	for _, sql := range []string{`DROP INDEX IF EXISTS idx_items_list_created`, `DROP INDEX IF EXISTS idx_items_list_kind`} {
		if _, err := app.DB().NewQuery(sql).Execute(); err != nil {
			t.Fatal(err)
		}
	}

	now := "2026-10-01 10:00:00.000Z"
	if _, err := app.DB().NewQuery(`INSERT INTO workspaces (id, name, created, updated) VALUES ('wsaaaaaaaaaaaaa', 'W', {:t}, {:t})`).Bind(dbx.Params{"t": now}).Execute(); err != nil {
		t.Fatal(err)
	}
	insert := func(id, typ, parent, deleted string, hidden int) {
		t.Helper()
		if _, err := app.DB().NewQuery(`INSERT INTO items (id, workspace, type, parent, name, path, deleted, hidden, created, updated)
			VALUES ({:id}, 'wsaaaaaaaaaaaaa', {:type}, {:parent}, {:id}, '/', {:deleted}, {:hidden}, {:t}, {:t})`).
			Bind(dbx.Params{"id": id, "type": typ, "parent": parent, "deleted": deleted, "hidden": hidden, "t": now}).Execute(); err != nil {
			t.Fatal(err)
		}
	}
	insert("folderaaaaaaaaa", "folder", "", "", 0)
	insert("childaaaaaaaaaa", "file", "folderaaaaaaaaa", "", 0)
	insert("childbbbbbbbbbb", "page", "folderaaaaaaaaa", "", 0)
	insert("junkaaaaaaaaaaa", "file", "folderaaaaaaaaa", "", 1)           // hidden
	insert("trashaaaaaaaaaa", "file", "folderaaaaaaaaa", "2026-10-02", 0) // in the trash
	insert("rootfileaaaaaaa", "file", "", "", 0)

	for i := 0; i < 2; i++ {
		if err := migrations.RunChildCounts(app); err != nil {
			t.Fatal(err)
		}
	}

	var got struct {
		Child int `db:"c"`
		Root  int `db:"r"`
	}
	if err := app.DB().NewQuery(`SELECT (SELECT childCount FROM items WHERE id = 'folderaaaaaaaaa') AS c, (SELECT rootCount FROM workspaces WHERE id = 'wsaaaaaaaaaaaaa') AS r`).One(&got); err != nil {
		t.Fatal(err)
	}
	if got.Child != 2 {
		t.Errorf("childCount = %d, want 2 (hidden and trashed rows do not count)", got.Child)
	}
	if got.Root != 2 {
		t.Errorf("rootCount = %d, want 2", got.Root)
	}
	for _, idx := range []string{"idx_items_list_created", "idx_items_list_kind"} {
		var n int
		if err := app.DB().NewQuery(`SELECT COUNT(*) FROM sqlite_master WHERE type = 'index' AND name = {:n}`).Bind(dbx.Params{"n": idx}).Row(&n); err != nil || n != 1 {
			t.Errorf("index %s: %d (%v), want 1", idx, n, err)
		}
	}
}
