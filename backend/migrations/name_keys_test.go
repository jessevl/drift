// @file name_keys_test.go
// @description Tests migration 035e: the nameKey column and triggers, the backfill that renames names which collide under Unicode folding, and idempotency.
package migrations_test

import (
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/testutil"
	"drift/migrations"
)

func TestNameKeysBackfillResolvesCollisions(t *testing.T) {
	app := testutil.NewApp(t)
	user := testutil.CreateUser(t, app, "a@example.com")
	ws := testutil.CreateWorkspace(t, app, user, "Team")
	exec := func(q string, p dbx.Params) {
		t.Helper()
		if _, err := app.DB().NewQuery(q).Bind(p).Execute(); err != nil {
			t.Fatal(err)
		}
	}

	// Put the database back into its pre-035e shape: no triggers, no unique key index, keys empty.
	exec("DROP TRIGGER items_namekey_ai", nil)
	exec("DROP TRIGGER items_namekey_au", nil)
	exec("DROP INDEX "+migrations.NameKeyIndex, nil)
	insert := func(id, name, created string, deleted string) {
		exec(`INSERT INTO items (id, created, updated, workspace, type, parent, name, nameKey, path, deleted, deletedRoot)
			VALUES ({:id}, {:c}, {:c}, {:ws}, 'file', '', {:n}, '', {:p}, {:d}, '')`,
			dbx.Params{"id": id, "c": created, "ws": ws.Id, "n": name, "p": "/" + id + "/", "d": deleted})
	}
	insert("older0000000001", "Straße.txt", "2026-01-01 00:00:00.000Z", "")
	insert("newer0000000001", "STRASSE.txt", "2026-01-02 00:00:00.000Z", "")
	insert("newer0000000002", "strasse.txt", "2026-01-03 00:00:00.000Z", "")
	insert("trash0000000001", "STRASSE.txt", "2026-01-04 00:00:00.000Z", "2026-02-01T00:00:00.000Z")

	if err := migrations.RunNameKeys(app); err != nil {
		t.Fatal(err)
	}

	name := func(id string) string {
		var n string
		if err := app.DB().NewQuery("SELECT name FROM items WHERE id = {:id}").Bind(dbx.Params{"id": id}).Row(&n); err != nil {
			t.Fatal(err)
		}
		return n
	}
	for id, want := range map[string]string{
		"older0000000001": "Straße.txt",
		"newer0000000001": "STRASSE (2).txt",
		"newer0000000002": "strasse (3).txt",
		"trash0000000001": "STRASSE.txt", // trashed items release their names and are left alone
	} {
		if got := name(id); got != want {
			t.Errorf("%s = %q, want %q", id, got, want)
		}
	}

	// The triggers are back: a raw insert gets its key and a clash is refused.
	insert("later0000000001", "Other.txt", "2026-02-01 00:00:00.000Z", "")
	var key string
	if err := app.DB().NewQuery("SELECT nameKey FROM items WHERE id = 'later0000000001'").Row(&key); err != nil || key != "other.txt" {
		t.Errorf("trigger key = %q (%v)", key, err)
	}
	exec("UPDATE items SET name = 'OTHER.TXT' WHERE id = 'later0000000001'", nil)
	if _, err := app.DB().NewQuery(`UPDATE items SET name = 'strasse.TXT' WHERE id = 'later0000000001'`).Execute(); err == nil {
		t.Error("renaming onto a folded duplicate was accepted")
	}

	// Running it again changes nothing.
	if err := migrations.RunNameKeys(app); err != nil {
		t.Fatal(err)
	}
	if got := name("newer0000000002"); got != "strasse (3).txt" {
		t.Errorf("second run renamed again: %q", got)
	}
}
