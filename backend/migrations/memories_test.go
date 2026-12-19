// @file memories_test.go
// @description Migration 023b: the memories collection and the On this day index exist once (also when run twice), and "this day in earlier years" is a seek on idx_items_media_md_local.
package migrations_test

import (
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/testutil"
	"drift/migrations"
)

func TestMemoriesMigration(t *testing.T) {
	app := testutil.NewApp(t)
	for i := 0; i < 2; i++ {
		if err := migrations.RunMemories(app); err != nil {
			t.Fatal(err)
		}
	}
	for _, name := range []string{"idx_items_media_md_local", "idx_memories_key"} {
		var n int
		if err := app.DB().NewQuery("SELECT COUNT(*) FROM sqlite_master WHERE name = {:n}").Bind(dbx.Params{"n": name}).Row(&n); err != nil || n != 1 {
			t.Errorf("%s count = %d (%v)", name, n, err)
		}
	}
	c, err := app.FindCollectionByNameOrId("memories")
	if err != nil {
		t.Fatal(err)
	}
	for _, f := range []string{"workspace", "kind", "key", "title", "kicker", "startAt", "endAt", "rules", "cover", "itemCount", "score", "hiddenBy", "created"} {
		if c.Fields.GetByName(f) == nil {
			t.Errorf("memories.%s missing", f)
		}
	}
}

func TestOnThisDayQuerySeeksTheExpressionIndex(t *testing.T) {
	app := testutil.NewApp(t)
	plan := testutil.ExplainPlan(t, app, `SELECT id, takenLocal, thumbHash, mime FROM items
		WHERE workspace = {:ws} AND type = 'file' AND (mime LIKE 'image/%' OR mime LIKE 'video/%') AND deleted = '' AND hidden = 0
			AND substr(takenLocal, 6, 5) IN ({:a}, {:b}, {:c})`, dbx.Params{"ws": "w", "a": "10-12", "b": "10-13", "c": "10-14"})
	if !strings.Contains(plan, "idx_items_media_md_local") || !strings.Contains(plan, "workspace=?") || !strings.Contains(plan, "<expr>=?") {
		t.Errorf("expected a seek on idx_items_media_md_local (workspace and the MM-DD expression):\n%s", plan)
	}
	if strings.Contains(plan, "SCAN items") {
		t.Errorf("table scan:\n%s", plan)
	}
}

func TestMemoryRuleQueriesSeekTheMediaIndex(t *testing.T) {
	app := testutil.NewApp(t)
	params := dbx.Params{"ws": "w", "from": "2026-05-01 00:00:00.000Z", "to": "2026-06-01 00:00:00.000Z", "afterTaken": "2026-05-02 00:00:00.000Z", "afterID": "a"}
	for name, query := range map[string]string{
		"month count": `SELECT COUNT(*) FROM items INDEXED BY idx_items_media_local WHERE workspace = {:ws} AND type = 'file' AND (mime LIKE 'image/%' OR mime LIKE 'video/%') AND deleted = '' AND takenLocal >= {:from} AND takenLocal < {:to}`,
		"story page":  `SELECT id FROM items WHERE workspace = {:ws} AND type = 'file' AND (mime LIKE 'image/%' OR mime LIKE 'video/%') AND deleted = '' AND hidden = 0 AND takenLocal >= {:from} AND takenLocal < {:to} AND (takenLocal, id) > ({:afterTaken}, {:afterID}) ORDER BY takenLocal, id LIMIT 120`,
	} {
		plan := testutil.ExplainPlan(t, app, query, params)
		if !strings.Contains(plan, "idx_items_media_local") || !strings.Contains(plan, "takenLocal>?") || strings.Contains(plan, "SCAN items") || strings.Contains(plan, "TEMP B-TREE") {
			t.Errorf("%s: expected a range seek on idx_items_media_local without a sort:\n%s", name, plan)
		}
	}
}
