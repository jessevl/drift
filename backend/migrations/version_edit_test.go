// @file version_edit_test.go
// @description Migration 040e: file_versions gains meta and editBase once when the migration runs twice, existing rows read an empty editBase, and the retention pin's lookup seeks the partial index.
package migrations_test

import (
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/testutil"
	"drift/migrations"
)

func TestVersionEditMigration(t *testing.T) {
	app := testutil.NewApp(t)
	c, err := app.FindCollectionByNameOrId("file_versions")
	if err != nil {
		t.Fatal(err)
	}
	// Return to the state before the migration, with one version row already there.
	c.RemoveIndex("idx_file_versions_edit_base")
	c.Fields.RemoveByName("meta")
	c.Fields.RemoveByName("editBase")
	if err := app.Save(c); err != nil {
		t.Fatal(err)
	}
	if _, err := app.DB().NewQuery(`INSERT INTO file_versions (id, item, blob, created) VALUES ('verold000000000', 'item00000000000', 'blob00000000000', '2026-01-01 00:00:00.000Z')`).Execute(); err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 2; i++ {
		if err := migrations.RunVersionEdit(app); err != nil {
			t.Fatal(err)
		}
	}
	c, err = app.FindCollectionByNameOrId("file_versions")
	if err != nil {
		t.Fatal(err)
	}
	if c.Fields.GetByName("meta") == nil || c.Fields.GetByName("editBase") == nil {
		t.Fatal("meta or editBase is missing")
	}
	if c.GetIndex("idx_file_versions_edit_base") == "" {
		t.Fatal("the editBase index is missing")
	}
	var base string
	if err := app.DB().NewQuery("SELECT editBase FROM file_versions WHERE id = 'verold000000000'").Row(&base); err != nil || base != "" {
		t.Fatalf("an existing version reads editBase %q (%v), want ''", base, err)
	}
}

func TestEditBasePinUsesIndex(t *testing.T) {
	app := testutil.NewApp(t)
	plan := testutil.ExplainPlan(t, app, `SELECT 1 FROM file_versions p WHERE p.editBase = {:id} AND p.editBase != ''`, dbx.Params{"id": "v"})
	if !strings.Contains(plan, "idx_file_versions_edit_base") || !strings.Contains(plan, "editBase=?") {
		t.Errorf("the pin lookup does not seek idx_file_versions_edit_base:\n%s", plan)
	}
}
