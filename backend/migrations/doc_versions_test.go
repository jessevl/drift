// @file doc_versions_test.go
// @description Migration 018: the activity action select gains `edited` and the history tables exist, also when the migration runs twice.
package migrations_test

import (
	"slices"
	"testing"

	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/testutil"
	"drift/migrations"
)

func TestDocVersionsMigration(t *testing.T) {
	app := testutil.NewApp(t)
	for i := 0; i < 2; i++ {
		if err := migrations.RunDocVersions(app); err != nil {
			t.Fatal(err)
		}
	}
	c, err := app.FindCollectionByNameOrId("activity")
	if err != nil {
		t.Fatal(err)
	}
	action, ok := c.Fields.GetByName("action").(*core.SelectField)
	if !ok || !slices.Contains(action.Values, "edited") {
		t.Fatal("activity.action lacks edited")
	}
	for _, name := range []string{"doc_versions", "doc_version_assets"} {
		col, err := app.FindCollectionByNameOrId(name)
		if err != nil {
			t.Fatalf("%s missing: %v", name, err)
		}
		if col.ListRule != nil || col.ViewRule != nil || col.CreateRule != nil || col.UpdateRule != nil || col.DeleteRule != nil {
			t.Errorf("%s must be server-only", name)
		}
	}
}
