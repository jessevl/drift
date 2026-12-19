// @file owner_test.go
// @description Migration 038: `users.owner` exists and is hidden after the migration runs twice; the backfill picks the user of a used setup claim, else the earliest user, and only when nobody is owner yet.
package migrations_test

import (
	"testing"

	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/testutil"
	"drift/migrations"
)

func ownerEmails(t *testing.T, app core.App) []string {
	t.Helper()
	rows, err := app.FindAllRecords("users", nil)
	if err != nil {
		t.Fatal(err)
	}
	var out []string
	for _, r := range rows {
		if r.GetBool("owner") {
			out = append(out, r.Email())
		}
	}
	return out
}

func addUser(t *testing.T, app core.App, email string) *core.Record {
	t.Helper()
	u := testutil.CreateUser(t, app, email)
	if _, err := app.DB().NewQuery(`UPDATE users SET owner = 0`).Execute(); err != nil { // no hooks in this app: a database from before the migration
		t.Fatal(err)
	}
	return u
}

func TestOwnerMigrationFieldAndBackfill(t *testing.T) {
	t.Run("field is hidden", func(t *testing.T) {
		app := testutil.NewApp(t)
		for i := 0; i < 2; i++ {
			if err := migrations.RunOwner(app); err != nil {
				t.Fatal(err)
			}
		}
		col, _ := app.FindCollectionByNameOrId("users")
		if f := col.Fields.GetByName("owner"); f == nil || !f.GetHidden() {
			t.Fatal("users.owner missing or not hidden")
		}
	})
	t.Run("the user of a used claim", func(t *testing.T) {
		app := testutil.NewApp(t)
		addUser(t, app, "earliest@example.com")
		claimed := addUser(t, app, "claimed@example.com")
		if _, err := app.DB().NewQuery(`INSERT INTO setup_claims (tokenHash, userId, expiresAt, usedAt) VALUES ('h', {:u}, 9, 5)`).Bind(map[string]any{"u": claimed.Id}).Execute(); err != nil {
			t.Fatal(err)
		}
		for i := 0; i < 2; i++ {
			if err := migrations.RunOwner(app); err != nil {
				t.Fatal(err)
			}
		}
		if got := ownerEmails(t, app); len(got) != 1 || got[0] != "claimed@example.com" {
			t.Fatalf("owners = %v", got)
		}
	})
	t.Run("the earliest user without a claim", func(t *testing.T) {
		app := testutil.NewApp(t)
		addUser(t, app, "earliest@example.com")
		addUser(t, app, "later@example.com")
		for i := 0; i < 2; i++ {
			if err := migrations.RunOwner(app); err != nil {
				t.Fatal(err)
			}
		}
		if got := ownerEmails(t, app); len(got) != 1 || got[0] != "earliest@example.com" {
			t.Fatalf("owners = %v", got)
		}
	})
	t.Run("an existing owner stays", func(t *testing.T) {
		app := testutil.NewApp(t)
		addUser(t, app, "earliest@example.com")
		later := addUser(t, app, "later@example.com")
		if _, err := app.DB().NewQuery(`UPDATE users SET owner = 1 WHERE id = {:i}`).Bind(map[string]any{"i": later.Id}).Execute(); err != nil {
			t.Fatal(err)
		}
		if err := migrations.RunOwner(app); err != nil {
			t.Fatal(err)
		}
		if got := ownerEmails(t, app); len(got) != 1 || got[0] != "later@example.com" {
			t.Fatalf("owners = %v", got)
		}
	})
}
