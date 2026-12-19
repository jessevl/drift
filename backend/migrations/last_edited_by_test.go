// @file last_edited_by_test.go
// @description Migration 030a: items gain lastEditedBy once when the migration runs twice, and the backfill takes the actor of the latest content row of each item.
package migrations_test

import (
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/testutil"
	"drift/migrations"
)

func TestLastEditedByMigration(t *testing.T) {
	app := testutil.NewApp(t)
	items, err := app.FindCollectionByNameOrId("items")
	if err != nil {
		t.Fatal(err)
	}
	// Return to the state before the migration: no field, activity from two people.
	items.Fields.RemoveByName("lastEditedBy")
	if err := app.Save(items); err != nil {
		t.Fatal(err)
	}
	now := "2026-10-01 10:00:00.000Z"
	later := "2026-10-01 11:00:00.000Z"
	for _, id := range []string{"itemaaaaaaaaaaa", "itembbbbbbbbbbb"} {
		if _, err := app.DB().NewQuery(`INSERT INTO items (id, workspace, type, parent, name, path, created, updated) VALUES ({:id}, 'w', 'page', '', {:id}, '/', {:t}, {:t})`).
			Bind(dbx.Params{"id": id, "t": now}).Execute(); err != nil {
			t.Fatal(err)
		}
	}
	rows := []struct{ id, item, actor, action, at string }{
		{"act1aaaaaaaaaaa", "itemaaaaaaaaaaa", "usermara0000000", "created", now},
		{"act2aaaaaaaaaaa", "itemaaaaaaaaaaa", "userleo0000000a", "edited", later},
		{"act3aaaaaaaaaaa", "itemaaaaaaaaaaa", "usermara0000000", "moved", "2026-10-01 12:00:00.000Z"},
	}
	for _, r := range rows {
		if _, err := app.DB().NewQuery(`INSERT INTO activity (id, created, workspace, item, actor, action) VALUES ({:id}, {:at}, 'w', {:item}, {:actor}, {:action})`).
			Bind(dbx.Params{"id": r.id, "at": r.at, "item": r.item, "actor": r.actor, "action": r.action}).Execute(); err != nil {
			t.Fatal(err)
		}
	}
	for i := 0; i < 2; i++ {
		if err := migrations.RunLastEditedBy(app); err != nil {
			t.Fatal(err)
		}
	}
	got := func(id string) string {
		var v string
		if err := app.DB().NewQuery("SELECT COALESCE(lastEditedBy, '') FROM items WHERE id = {:id}").Bind(dbx.Params{"id": id}).Row(&v); err != nil {
			t.Fatal(err)
		}
		return v
	}
	if v := got("itemaaaaaaaaaaa"); v != "userleo0000000a" {
		t.Errorf("backfill took %q, want the latest editor (moves do not count)", v)
	}
	if v := got("itembbbbbbbbbbb"); v != "" {
		t.Errorf("an item without activity got %q", v)
	}
}
