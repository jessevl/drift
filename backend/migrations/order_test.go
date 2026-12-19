// @file order_test.go
// @description Migration order tests: the Drift migrations sort by file name with no duplicate step, run in that order on a fresh database, and apply cleanly on top of the schema main had before the photo work (everything before 040a), ending with the same schema as a fresh database.
package migrations_test

import (
	"os"
	"sort"
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tests"

	"drift/internal/testutil"
)

// driftMigrations returns the registered migrations that belong to Drift (digit-prefixed files), in run order.
func driftMigrations() []*core.Migration {
	var out []*core.Migration
	for _, m := range core.AppMigrations.Items() {
		if len(m.File) > 3 && m.File[0] == '0' && strings.HasSuffix(m.File, ".go") {
			out = append(out, m)
		}
	}
	return out
}

func TestMigrationFilesSortAndDoNotCollide(t *testing.T) {
	var names []string
	for _, m := range driftMigrations() {
		names = append(names, m.File)
	}
	if len(names) < 40 {
		t.Fatalf("expected the Drift migrations, found %v", names)
	}
	if !sort.StringsAreSorted(names) {
		t.Fatalf("migrations are not in file-name order: %v", names)
	}
	// Every file's step is its first three digits plus an optional letter: 040a, 040b, 040e ... Two files may not share one.
	seen := map[string]string{}
	for _, n := range names {
		step := strings.SplitN(n, "_", 2)[0]
		if other, dup := seen[step]; dup {
			t.Fatalf("migration step %s is used twice: %s and %s", step, other, n)
		}
		seen[step] = n
	}
	// The photo steps run after the owner and linked-access steps they build on, and in this order.
	want := []string{"039", "040a", "040b", "040e", "041a", "041b", "043a"}
	last := -1
	for _, step := range want {
		var at = -1
		for i, n := range names {
			if strings.HasPrefix(n, step+"_") {
				at = i
			}
		}
		if at < 0 {
			t.Fatalf("migration %s is missing", step)
		}
		if at <= last {
			t.Fatalf("migration %s runs out of order", step)
		}
		last = at
	}
}

// A fresh database records the Drift migrations in the order they ran.
func TestFreshDatabaseAppliesMigrationsInOrder(t *testing.T) {
	app := testutil.NewApp(t)
	var rows []struct {
		File string `db:"file"`
	}
	if err := app.DB().NewQuery("SELECT file FROM _migrations WHERE file GLOB '0*' ORDER BY applied, file").All(&rows); err != nil {
		t.Fatal(err)
	}
	var got, want []string
	for _, r := range rows {
		got = append(got, r.File)
	}
	for _, m := range driftMigrations() {
		want = append(want, m.File)
	}
	if strings.Join(got, ",") != strings.Join(want, ",") {
		t.Fatalf("applied order differs from file order:\napplied: %v\nfiles:   %v", got, want)
	}
}

// The database main shipped (migrations before 040a, with data in it) is upgraded by the photo migrations to the
// schema a fresh database gets.
func TestPhotoMigrationsUpgradeMainsSchema(t *testing.T) {
	var photo []*core.Migration
	saved := map[*core.Migration]func(core.App) error{}
	for _, m := range driftMigrations() {
		if m.File >= "040a" {
			photo = append(photo, m)
			saved[m] = m.Up
			m.Up = func(core.App) error { return nil }
		}
	}
	restore := func() {
		for m, up := range saved {
			m.Up = up
		}
	}
	defer restore()
	if len(photo) == 0 {
		t.Fatal("no photo migrations found")
	}

	dir, err := os.MkdirTemp("", "drift-upgrade-*")
	if err != nil {
		t.Fatal(err)
	}
	app, err := tests.NewTestAppWithConfig(core.BaseAppConfig{DataDir: dir, EncryptionEnv: "pb_test_env"})
	if err != nil {
		t.Fatal(err)
	}
	defer app.Cleanup()
	if !sqliteNames(t, app, "table", "items")["items"] {
		t.Fatal("items table missing on the old schema")
	}
	if sqliteNames(t, app, "table", "faces")["faces"] {
		t.Fatal("the old schema must not have the faces table yet")
	}

	user := testutil.CreateUser(t, app, "upgrade@example.com")
	ws := testutil.CreateWorkspace(t, app, user, "Upgrade")
	testutil.CreateItem(t, app, ws, "", "old.jpg", "file")

	restore()
	if _, err := app.DB().NewQuery("DELETE FROM _migrations WHERE file >= '040a' AND file < '1'").Execute(); err != nil {
		t.Fatal(err)
	}
	if err := app.RunAllMigrations(); err != nil {
		t.Fatalf("upgrading main's schema: %v", err)
	}
	if _, err := app.FindFirstRecordByFilter("items", "name = 'old.jpg'"); err != nil {
		t.Fatalf("data lost in the upgrade: %v", err)
	}
	fresh := schemaSnapshot(t, testutil.NewApp(t))
	if upgraded := schemaSnapshot(t, app); !equal(fresh, upgraded) {
		t.Fatalf("upgraded schema differs from a fresh one:\nfresh:    %v\nupgraded: %v", fresh, upgraded)
	}
}
