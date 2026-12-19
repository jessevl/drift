// @file media_months_test.go
// @description Migration 022: the counter table and its triggers exist once when the migration runs twice, and the backfill of an existing workspace equals what the triggers would have kept.
package migrations_test

import (
	"fmt"
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/testutil"
	"drift/migrations"
)

func TestMediaMonthsMigrationBackfillsAndIsIdempotent(t *testing.T) {
	app := testutil.NewApp(t)
	user := testutil.CreateUser(t, app, "owner@example.com")
	ws := testutil.CreateWorkspace(t, app, user, "Photos")
	for i := 0; i < 9; i++ {
		rec := testutil.CreateItem(t, app, ws, "", fmt.Sprintf("p%d.jpg", i), "file")
		if _, err := app.DB().NewQuery("UPDATE items SET size = {:s} WHERE id = {:id}").Bind(dbx.Params{"s": 1000 * (i + 1), "id": rec.Id}).Execute(); err != nil {
			t.Fatal(err)
		}
		mime := []string{"image/jpeg", "video/mp4", "image/png"}[i%3]
		if _, err := app.DB().NewQuery("UPDATE items SET mime = {:m}, takenAt = {:t} WHERE id = {:id}").
			Bind(dbx.Params{"m": mime, "t": fmt.Sprintf("2026-%02d-05 10:00:00.000Z", 1+i%3), "id": rec.Id}).Execute(); err != nil {
			t.Fatal(err)
		}
	}
	dump := func() string {
		var rows []struct {
			Key string `db:"k"`
		}
		if err := app.DB().NewQuery("SELECT workspace || cls || month || n || bytes || cover || coverKey AS k FROM media_months ORDER BY 1").All(&rows); err != nil {
			t.Fatal(err)
		}
		return fmt.Sprint(rows)
	}
	kept := dump()
	if kept == "[]" {
		t.Fatal("the triggers kept no counters")
	}

	// A database from before migration 029: the table has no `bytes`. The migration adds it and sums the sizes.
	if _, err := app.DB().NewQuery("DROP TABLE media_months").Execute(); err != nil {
		t.Fatal(err)
	}
	if _, err := app.DB().NewQuery(`CREATE TABLE media_months (workspace TEXT NOT NULL, month TEXT NOT NULL, cls TEXT NOT NULL,
		n INTEGER NOT NULL, cover TEXT NOT NULL, coverKey TEXT NOT NULL, PRIMARY KEY (workspace, month, cls)) WITHOUT ROWID`).Execute(); err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 2; i++ {
		if err := migrations.RunMediaMonthsBytes(app); err != nil {
			t.Fatal(err)
		}
	}
	if got := dump(); got != kept {
		t.Errorf("bytes backfill differs from the trigger-kept counters:\n%s\n%s", got, kept)
	}

	// A database from before the migration: no table. Running the migration builds it from the items.
	if _, err := app.DB().NewQuery("DROP TABLE media_months").Execute(); err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 2; i++ {
		if err := migrations.RunMediaMonths(app); err != nil {
			t.Fatal(err)
		}
	}
	if got := dump(); got != kept {
		t.Errorf("backfill differs from the trigger-kept counters:\n%s\n%s", got, kept)
	}
	var n int
	if err := app.DB().NewQuery("SELECT COUNT(*) FROM sqlite_master WHERE type = 'trigger' AND name LIKE 'media_months_%'").Row(&n); err != nil || n != 9 {
		t.Errorf("counter triggers = %d (%v), want 9", n, err)
	}
}
