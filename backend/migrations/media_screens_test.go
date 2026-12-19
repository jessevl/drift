// @file media_screens_test.go
// @description Migration 017: the screenshot index exists once, also when the migration runs twice.
package migrations_test

import (
	"testing"

	"drift/internal/testutil"
	"drift/migrations"
)

func TestMediaScreensMigration(t *testing.T) {
	app := testutil.NewApp(t)
	for i := 0; i < 2; i++ {
		if err := migrations.RunMediaScreens(app); err != nil {
			t.Fatal(err)
		}
	}
	var n int
	if err := app.DB().NewQuery("SELECT COUNT(*) FROM sqlite_master WHERE name = 'idx_items_screens'").Row(&n); err != nil || n != 1 {
		t.Errorf("idx_items_screens count = %d (%v)", n, err)
	}
}
