// @file drop_pinned_test.go
// @description Migration 015: user_item_state loses its pinned field, also when the migration runs twice, and keeps its other fields.
package migrations_test

import (
	"testing"

	"drift/internal/testutil"
	"drift/migrations"
)

func TestDropPinnedMigration(t *testing.T) {
	app := testutil.NewApp(t)
	for i := 0; i < 2; i++ {
		if err := migrations.RunDropPinned(app); err != nil {
			t.Fatal(err)
		}
	}
	state, err := app.FindCollectionByNameOrId("user_item_state")
	if err != nil {
		t.Fatal(err)
	}
	if state.Fields.GetByName("pinned") != nil {
		t.Error("user_item_state still has a pinned field")
	}
	for _, name := range []string{"user", "item", "starred", "offline", "lastOpened"} {
		if state.Fields.GetByName(name) == nil {
			t.Errorf("user_item_state lost %s", name)
		}
	}
}
