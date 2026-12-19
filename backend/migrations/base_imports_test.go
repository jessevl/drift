// @file base_imports_test.go
// @description Migration 044c: the import tables exist after the migration runs twice, keep one row per base and batch, and the listing of a base's imports seeks its index.
package migrations_test

import (
	"strings"
	"testing"

	"drift/internal/testutil"
	"drift/migrations"
)

func TestBaseImportsMigration(t *testing.T) {
	app := testutil.NewApp(t)
	for i := 0; i < 2; i++ {
		if err := migrations.RunBaseImports(app); err != nil {
			t.Fatal(err)
		}
	}
	insert := `INSERT INTO base_imports (base, batch, created) VALUES ('b1', 'abcdefgh', '2026-01-01')`
	if _, err := app.DB().NewQuery(insert).Execute(); err != nil {
		t.Fatal(err)
	}
	if _, err := app.DB().NewQuery(insert).Execute(); err == nil {
		t.Error("a second row for the same base and batch was accepted")
	}
	prev := `INSERT INTO base_import_prev (base, batch, row, before, after) VALUES ('b1', 'abcdefgh', 'r1', '{}', '{}')`
	if _, err := app.DB().NewQuery(prev).Execute(); err != nil {
		t.Fatal(err)
	}
	var plan []struct {
		Detail string `db:"detail"`
	}
	if err := app.DB().NewQuery("EXPLAIN QUERY PLAN SELECT batch FROM base_imports WHERE base = 'b1' ORDER BY created DESC LIMIT 20").All(&plan); err != nil {
		t.Fatal(err)
	}
	text := ""
	for _, r := range plan {
		text += r.Detail + "\n"
	}
	if !strings.Contains(text, "idx_base_imports_created") || strings.Contains(text, "TEMP B-TREE") {
		t.Errorf("the listing does not use its index:\n%s", text)
	}
}
