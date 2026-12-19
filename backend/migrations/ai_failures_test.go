// @file ai_failures_test.go
// @description Migration 069a: the failures table exists after the migration runs twice, its key holds, and the lookups use their indexes.
package migrations_test

import (
	"strings"
	"testing"

	"drift/internal/testutil"
	"drift/migrations"
)

func TestAIFailuresMigration(t *testing.T) {
	app := testutil.NewApp(t)
	for i := 0; i < 2; i++ {
		if err := migrations.RunAIFailures(app); err != nil {
			t.Fatal(err)
		}
	}
	insert := `INSERT INTO ai_failures (item, task, workspace) VALUES ('i1', 'faces', 'w')`
	if _, err := app.DB().NewQuery(insert).Execute(); err != nil {
		t.Fatal(err)
	}
	if _, err := app.DB().NewQuery(insert).Execute(); err == nil {
		t.Error("a second row for the same item and task was accepted")
	}
	for query, index := range map[string]string{
		`SELECT attempts FROM ai_failures WHERE item = 'i1' AND task = 'faces'`: "sqlite_autoindex_ai_failures_1",
		`DELETE FROM ai_failures WHERE workspace = 'w' AND task = 'faces'`:      "idx_ai_failures_workspace",
	} {
		plan := testutil.ExplainPlan(t, app, query, nil)
		if !strings.Contains(plan, index) {
			t.Errorf("%s: plan %q does not use %s", query, plan, index)
		}
	}
}
