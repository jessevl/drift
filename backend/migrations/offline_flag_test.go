// @file offline_flag_test.go
// @description Migration 013: the offline flag and its partial index exist after the migration runs, also when it runs twice.
package migrations_test

import (
	"strings"
	"testing"

	"drift/internal/testutil"
	"drift/migrations"
)

func TestOfflineFlagMigration(t *testing.T) {
	app := testutil.NewApp(t)
	for i := 0; i < 2; i++ {
		if err := migrations.RunOfflineFlag(app); err != nil {
			t.Fatal(err)
		}
	}
	state, err := app.FindCollectionByNameOrId("user_item_state")
	if err != nil {
		t.Fatal(err)
	}
	if state.Fields.GetByName("offline") == nil {
		t.Error("user_item_state has no offline field")
	}
	var sql string
	if err := app.DB().NewQuery("SELECT sql FROM sqlite_master WHERE name = 'idx_uis_offline'").Row(&sql); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(sql, "offline = 1") {
		t.Errorf("the offline index is not partial: %s", sql)
	}
}
