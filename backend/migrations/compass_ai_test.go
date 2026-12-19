// @file compass_ai_test.go
// @description Migration 069: the Compass tables exist after the migration runs twice, keys hold, and the background run's lookups use their indexes.
package migrations_test

import (
	"strings"
	"testing"

	"drift/internal/testutil"
	"drift/migrations"
)

func TestCompassAIMigration(t *testing.T) {
	app := testutil.NewApp(t)
	for i := 0; i < 2; i++ {
		if err := migrations.RunCompassAI(app); err != nil {
			t.Fatal(err)
		}
	}
	for _, insert := range []string{
		`INSERT INTO ai_done (item, space, workspace) VALUES ('i1', 'text', 'w')`,
	} {
		if _, err := app.DB().NewQuery(insert).Execute(); err != nil {
			t.Fatal(err)
		}
		if _, err := app.DB().NewQuery(insert).Execute(); err == nil {
			t.Errorf("a second row was accepted: %s", insert)
		}
	}
	if _, err := app.DB().NewQuery(`INSERT INTO ai_vectors (workspace, item, space, vec) VALUES ('w', 'i1', 'image', x'00')`).Execute(); err != nil {
		t.Fatal(err)
	}
	for query, index := range map[string]string{
		`SELECT item, chunk, vec FROM ai_vectors WHERE workspace = 'w' AND space = 'text'`: "idx_ai_vectors_space",
		`SELECT id FROM ai_vectors WHERE item = 'i1' AND space = 'image'`:                  "idx_ai_vectors_item",
	} {
		plan := testutil.ExplainPlan(t, app, query, nil)
		if !strings.Contains(plan, index) {
			t.Errorf("%s: plan %q does not use %s", query, plan, index)
		}
	}
}

func TestCompassFactsRemovedMigration(t *testing.T) {
	app := testutil.NewApp(t)
	if err := migrations.RunCompassAI(app); err != nil { // older databases still have the table
		t.Fatal(err)
	}
	for i := 0; i < 2; i++ {
		if err := migrations.RunCompassFactsRemoved(app); err != nil {
			t.Fatal(err)
		}
	}
	var n int
	if err := app.DB().NewQuery(`SELECT COUNT(*) FROM sqlite_master WHERE name IN ('ai_facts', 'idx_ai_facts_workspace')`).Row(&n); err != nil || n != 0 {
		t.Fatalf("ai_facts is still there: %d %v", n, err)
	}
	if err := app.DB().NewQuery(`SELECT COUNT(*) FROM sqlite_master WHERE name = 'ai_vectors'`).Row(&n); err != nil || n != 1 {
		t.Fatalf("ai_vectors went too: %d %v", n, err)
	}
}
