// @file bases_perf_test.go
// @description Migration 044a: the index registry table, the row search index rebuilt with the base id (backfilled once, triggers follow inserts, updates and deletes, a match is scoped to one base) and case-sensitive text hot indexes dropped.
package migrations_test

import (
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/testutil"
	"drift/migrations"
)

func TestBasesPerfMigration(t *testing.T) {
	app := testutil.NewApp(t)
	owner := testutil.CreateUser(t, app, "owner@example.com")
	ws := testutil.CreateWorkspace(t, app, owner, "Team")
	baseA := testutil.CreateItem(t, app, ws, "", "A.dbase", "base")
	baseB := testutil.CreateItem(t, app, ws, "", "B.dbase", "base")
	exec := func(q string, p dbx.Params) {
		t.Helper()
		if _, err := app.DB().NewQuery(q).Bind(p).Execute(); err != nil {
			t.Fatal(err)
		}
	}
	insert := func(id, base, search string) {
		exec(`INSERT INTO base_rows (id, created, updated, workspace, base, "order", data, search, deleted) VALUES ({:id}, '', '', {:ws}, {:b}, {:id}, '{}', {:s}, '')`,
			dbx.Params{"id": id, "ws": ws.Id, "b": base, "s": search})
	}
	found := func(base, text string) int {
		t.Helper()
		var n int
		q := `base : "` + base + `" AND search : "` + text + `"`
		if err := app.DB().NewQuery(`SELECT COUNT(*) FROM base_rows_fts WHERE base_rows_fts MATCH {:q}`).Bind(dbx.Params{"q": q}).Row(&n); err != nil {
			t.Fatal(err)
		}
		return n
	}

	// The search index as migration 034a made it (no base column), with a row in it, and a text index with case.
	if err := migrations.RunBaseRowsFTS(app); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"base_rows_fts_ai", "base_rows_fts_ad", "base_rows_fts_au"} {
		exec("DROP TRIGGER "+name, nil)
	}
	exec("DROP TABLE base_rows_fts", nil)
	if err := migrations.RunBaseRowsFTS(app); err != nil {
		t.Fatal(err)
	}
	insert("rowaaaaaaaaaaa1", baseA.Id, "walnut bread")
	insert("rowaaaaaaaaaaa2", baseB.Id, "walnut cake")
	exec(`UPDATE items SET doc = '{"fields":{"f_name":{"id":"f_name","type":"text"},"f_qty":{"id":"f_qty","type":"number"}}}' WHERE id = {:id}`, dbx.Params{"id": baseA.Id})
	exec(`CREATE INDEX idx_br_`+baseA.Id+`_f_name ON base_rows (json_extract(data, '$."f_name"'), "order", id) WHERE base = '`+baseA.Id+`' AND deleted = ''`, nil)
	exec(`CREATE INDEX idx_br_`+baseA.Id+`_f_qty ON base_rows (json_extract(data, '$."f_qty"'), "order", id) WHERE base = '`+baseA.Id+`' AND deleted = ''`, nil)

	for i := 0; i < 2; i++ { // idempotent
		if err := migrations.RunBasesPerf(app); err != nil {
			t.Fatal(err)
		}
	}
	if found(baseA.Id, "walnut") != 1 || found(baseB.Id, "walnut") != 1 || found(baseA.Id, "cake") != 0 {
		t.Error("the rebuilt index does not scope a match to one base")
	}
	insert("rowaaaaaaaaaaa3", baseA.Id, "maple syrup")
	if found(baseA.Id, "maple s") != 1 || found(baseB.Id, "maple") != 0 {
		t.Error("an insert is not indexed under its base")
	}
	exec("UPDATE base_rows SET search = 'oat milk' WHERE id = 'rowaaaaaaaaaaa3'", nil)
	if found(baseA.Id, "maple") != 0 || found(baseA.Id, "at mil") != 1 {
		t.Error("an update did not move the row in the index")
	}
	exec("DELETE FROM base_rows WHERE id = 'rowaaaaaaaaaaa3'", nil)
	if found(baseA.Id, "oat milk") != 0 {
		t.Error("a delete left the row in the index")
	}

	var names []string
	if err := app.DB().NewQuery("SELECT name FROM sqlite_master WHERE type = 'index' AND name LIKE 'idx_br_%'").Column(&names); err != nil {
		t.Fatal(err)
	}
	if strings.Join(names, ",") != "idx_br_"+baseA.Id+"_f_qty" {
		t.Errorf("hot indexes after the migration = %v (the text one goes, the number one stays)", names)
	}

	exec("INSERT INTO base_index_usage (base, target, uses, state) VALUES ('b1', 'f_x', 2, '')", nil)
	exec("INSERT INTO base_index_usage (base, target, uses, state) VALUES ('b1', '~f_x>f_y', 1, 'queued') ON CONFLICT (base, target) DO UPDATE SET uses = excluded.uses", nil)
	var n int
	if err := app.DB().NewQuery("SELECT COUNT(*) FROM base_index_usage WHERE base = 'b1'").Row(&n); err != nil || n != 2 {
		t.Errorf("registry rows = %d, %v", n, err)
	}
}
