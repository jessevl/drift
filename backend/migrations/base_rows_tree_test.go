// @file base_rows_tree_test.go
// @description Migration 044i: `base_rows.treeKey` exists after the migration runs twice, the backfill writes depth-first keys (sub-rows under their parents, trashed rows too, orphans and cycles as top-level rows), and a tree page walks `idx_base_rows_tree` in order.
package migrations_test

import (
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/testutil"
	"drift/migrations"
)

func TestBaseRowsTreeMigration(t *testing.T) {
	app := testutil.NewApp(t)
	owner := testutil.CreateUser(t, app, "owner@example.com")
	ws := testutil.CreateWorkspace(t, app, owner, "Team")
	base := testutil.CreateItem(t, app, ws, "", "A.dbase", "base")
	insert := func(id, order, parent, deleted string) {
		t.Helper()
		_, err := app.DB().NewQuery(`INSERT INTO base_rows (id, created, updated, workspace, base, "order", parentRow, data, deleted) VALUES ({:id}, '', '', {:ws}, {:b}, {:o}, {:p}, '{}', {:d})`).
			Bind(dbx.Params{"id": id, "ws": ws.Id, "b": base.Id, "o": order, "p": parent, "d": deleted}).Execute()
		if err != nil {
			t.Fatal(err)
		}
	}
	insert("rowaaaaaaaaaaa1", "V1", "", "")
	insert("rowaaaaaaaaaaa2", "V1", "rowaaaaaaaaaaa1", "2026-01-01")
	insert("rowaaaaaaaaaaa3", "V2", "rowaaaaaaaaaaa2", "")
	insert("rowaaaaaaaaaaa4", "V3", "missingaaaaaaaa", "")
	insert("rowaaaaaaaaaaa5", "V4", "rowaaaaaaaaaaa6", "")
	insert("rowaaaaaaaaaaa6", "V5", "rowaaaaaaaaaaa5", "")

	for i := 0; i < 2; i++ { // idempotent
		if err := migrations.RunBaseRowsTree(app); err != nil {
			t.Fatal(err)
		}
	}
	key := func(id string) string {
		var k string
		if err := app.DB().NewQuery("SELECT treeKey FROM base_rows WHERE id = {:id}").Bind(dbx.Params{"id": id}).Row(&k); err != nil {
			t.Fatal(err)
		}
		return k
	}
	want := map[string]string{
		"rowaaaaaaaaaaa1": "V1.rowaaaaaaaaaaa1",
		"rowaaaaaaaaaaa2": "V1.rowaaaaaaaaaaa1/V1.rowaaaaaaaaaaa2",
		"rowaaaaaaaaaaa3": "V1.rowaaaaaaaaaaa1/V1.rowaaaaaaaaaaa2/V2.rowaaaaaaaaaaa3",
		"rowaaaaaaaaaaa4": "V3.rowaaaaaaaaaaa4",
	}
	for id, k := range want {
		if got := key(id); got != k {
			t.Errorf("%s: %q, want %q", id, got, k)
		}
	}
	// A cycle of parents breaks at one row, which starts a tree of its own: both rows get a key.
	if k5, k6 := key("rowaaaaaaaaaaa5"), key("rowaaaaaaaaaaa6"); k5 == "" || k6 == "" || !(strings.HasPrefix(k5, k6+"/") || strings.HasPrefix(k6, k5+"/")) {
		t.Errorf("cycle: %q %q", k5, k6)
	}

	plan := testutil.ExplainPlan(t, app, "SELECT id FROM base_rows AS r INDEXED BY idx_base_rows_tree WHERE r.base = {:b} AND r.deleted = '' AND r.treeKey > {:k} ORDER BY r.treeKey LIMIT 200", dbx.Params{"b": base.Id, "k": "V1"})
	if !strings.Contains(plan, "idx_base_rows_tree") || strings.Contains(plan, "TEMP B-TREE") {
		t.Errorf("plan: %s", plan)
	}
}
