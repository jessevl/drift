// @file base_rows_fts_test.go
// @description Migration 034a: the trigram index over base row search text is created and backfilled once, and its triggers follow inserts, updates and deletes.
package migrations_test

import (
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/testutil"
	"drift/migrations"
)

func TestBaseRowsFTSMigration(t *testing.T) {
	app := testutil.NewApp(t)
	owner := testutil.CreateUser(t, app, "owner@example.com")
	ws := testutil.CreateWorkspace(t, app, owner, "Team")
	base := testutil.CreateItem(t, app, ws, "", "Rows.dbase", "base")
	exec := func(q string, p dbx.Params) {
		t.Helper()
		if _, err := app.DB().NewQuery(q).Bind(p).Execute(); err != nil {
			t.Fatal(err)
		}
	}
	insert := func(id, search string) {
		exec(`INSERT INTO base_rows (id, created, updated, workspace, base, "order", data, search, deleted) VALUES ({:id}, '', '', {:ws}, {:b}, {:id}, '{}', {:s}, '')`,
			dbx.Params{"id": id, "ws": ws.Id, "b": base.Id, "s": search})
	}
	found := func(text string) int {
		t.Helper()
		var n int
		if err := app.DB().NewQuery(`SELECT COUNT(*) FROM base_rows_fts WHERE base_rows_fts MATCH {:q}`).Bind(dbx.Params{"q": `"` + text + `"`}).Row(&n); err != nil {
			t.Fatal(err)
		}
		return n
	}

	// A row written before the migration exists has search text and no index entry.
	for _, name := range []string{"base_rows_fts_ai", "base_rows_fts_ad", "base_rows_fts_au"} {
		exec("DROP TRIGGER "+name, nil)
	}
	exec("DROP TABLE base_rows_fts", nil)
	insert("rowaaaaaaaaaaa1", "walnut bread")
	for i := 0; i < 2; i++ { // idempotent
		if err := migrations.RunBaseRowsFTS(app); err != nil {
			t.Fatal(err)
		}
	}
	if found("alnut") != 1 {
		t.Error("the backfill did not index the existing row")
	}

	insert("rowaaaaaaaaaaa2", "maple syrup")
	if found("maple s") != 1 {
		t.Error("an insert is not indexed")
	}
	exec("UPDATE base_rows SET search = 'oat milk' WHERE id = 'rowaaaaaaaaaaa2'", nil)
	if found("maple") != 0 || found("at mil") != 1 {
		t.Error("an update did not move the row in the index")
	}
	exec("DELETE FROM base_rows WHERE id = 'rowaaaaaaaaaaa2'", nil)
	if found("oat milk") != 0 {
		t.Error("a delete left the row in the index")
	}
}
