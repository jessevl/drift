// @file form_links_test.go
// @description Migration 044e: shares gains formView once when the migration runs twice, and an existing link reads an empty form view (an ordinary link).
package migrations_test

import (
	"testing"

	"drift/internal/testutil"
	"drift/migrations"
)

func TestFormLinksMigration(t *testing.T) {
	app := testutil.NewApp(t)
	c, err := app.FindCollectionByNameOrId("shares")
	if err != nil {
		t.Fatal(err)
	}
	// Return to the state before the migration, with one link already there.
	c.Fields.RemoveByName("formView")
	if err := app.Save(c); err != nil {
		t.Fatal(err)
	}
	if _, err := app.DB().NewQuery(`INSERT INTO shares (id, workspace, item, tokenHash, created) VALUES ('shareold0000000', 'ws0000000000000', 'item00000000000', 'hash', '2026-01-01 00:00:00.000Z')`).Execute(); err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 2; i++ {
		if err := migrations.RunFormLinks(app); err != nil {
			t.Fatal(err)
		}
	}
	c, err = app.FindCollectionByNameOrId("shares")
	if err != nil {
		t.Fatal(err)
	}
	if c.Fields.GetByName("formView") == nil {
		t.Fatal("formView is missing")
	}
	var view string
	if err := app.DB().NewQuery("SELECT formView FROM shares WHERE id = 'shareold0000000'").Row(&view); err != nil || view != "" {
		t.Fatalf("an existing link reads formView %q (%v), want ''", view, err)
	}
}
