// @file linked_access_test.go
// @description Migration 039: linked_access exists after the migration runs twice and holds one row per workspace, folder and user.
package migrations_test

import (
	"testing"

	"drift/internal/testutil"
	"drift/migrations"
)

func TestLinkedAccessMigration(t *testing.T) {
	app := testutil.NewApp(t)
	for i := 0; i < 2; i++ {
		if err := migrations.RunLinkedAccess(app); err != nil {
			t.Fatal(err)
		}
	}
	insert := `INSERT INTO linked_access (workspace, folder, user) VALUES ('w', 'media', 'u')`
	if _, err := app.DB().NewQuery(insert).Execute(); err != nil {
		t.Fatal(err)
	}
	if _, err := app.DB().NewQuery(insert).Execute(); err == nil {
		t.Error("a second row for the same workspace, folder and user was accepted")
	}
}
