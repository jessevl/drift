// @file drive_test.go
// @description Tests the drive seeder at small scale: exact item count, counters equal a recount, full-text index filled, trigger restored, deterministic output.
package seed_test

import (
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/items"
	"drift/internal/search"
	"drift/internal/seed"
	"drift/internal/testutil"
)

func TestSeedDriveBuildsAConsistentTree(t *testing.T) {
	app := newApp(t)
	user := testutil.CreateUser(t, app, "seed@example.com")
	ws := personalWorkspace(t, app, user)

	var before int
	_ = app.DB().NewQuery("SELECT COUNT(*) FROM items WHERE workspace = {:ws}").Bind(dbx.Params{"ws": ws}).Row(&before)

	stats, err := seed.SeedDrive(app, seed.DriveOptions{Workspace: ws, Items: 3000, WideFolder: 400, BigSubtree: 700, Depth: 4, Seed: 7}, nil)
	if err != nil {
		t.Fatal(err)
	}
	if stats.Items != 3000 {
		t.Errorf("inserted %d items, want 3000", stats.Items)
	}
	var after int
	_ = app.DB().NewQuery("SELECT COUNT(*) FROM items WHERE workspace = {:ws}").Bind(dbx.Params{"ws": ws}).Row(&after)
	if after-before != 3000 {
		t.Errorf("rows added = %d, want 3000", after-before)
	}

	// The wide and big folders have exactly the requested number of descendants.
	count := func(folderName string) int {
		var n int
		err := app.DB().NewQuery(`SELECT COUNT(*) FROM items c WHERE c.workspace = {:ws} AND c.path LIKE (SELECT path || id || '/%' FROM items WHERE workspace = {:ws} AND name = {:n} AND parent = '')`).
			Bind(dbx.Params{"ws": ws, "n": folderName}).Row(&n)
		if err != nil {
			t.Fatal(err)
		}
		return n
	}
	if n := count(seed.WideFolderName); n != 400 {
		t.Errorf("wide folder has %d descendants, want 400", n)
	}
	if n := count(seed.BigFolderName); n != 700 {
		t.Errorf("big folder has %d descendants, want 700", n)
	}

	// Photos and videos are dated across several months, and the shared blobs know how many files use them.
	var media, dated, months int
	_ = app.DB().NewQuery(`SELECT COUNT(*), SUM(takenAt != ''), COUNT(DISTINCT substr(takenAt, 1, 7)) FROM items
		WHERE workspace = {:ws} AND type = 'file' AND (mime LIKE 'image/%' OR mime LIKE 'video/%')`).Bind(dbx.Params{"ws": ws}).Row(&media, &dated, &months)
	if media == 0 || dated != media || months < 12 {
		t.Errorf("media = %d, dated = %d, months = %d", media, dated, months)
	}
	var wrong int
	_ = app.DB().NewQuery(`SELECT COUNT(*) FROM blobs b WHERE b.workspace = {:ws} AND b.refCount != (SELECT COUNT(*) FROM file_versions v WHERE v.blob = b.id)`).
		Bind(dbx.Params{"ws": ws}).Row(&wrong)
	if wrong != 0 {
		t.Errorf("%d blobs have a wrong refCount", wrong)
	}

	// Counters were recounted.
	if bad, err := items.CheckCounters(app, ws); err != nil || len(bad) != 0 {
		t.Fatalf("counters: %v %+v", err, bad[:min(len(bad), 3)])
	}
	var wideSize int64
	_ = app.DB().NewQuery("SELECT size FROM items WHERE workspace = {:ws} AND name = {:n}").Bind(dbx.Params{"ws": ws, "n": seed.WideFolderName}).Row(&wideSize)
	if wideSize <= 0 {
		t.Errorf("wide folder size = %d", wideSize)
	}

	// Search finds seeded names through the index that was filled in bulk.
	var sample string
	_ = app.DB().NewQuery("SELECT name FROM items WHERE workspace = {:ws} AND type = 'file' AND name LIKE 'Invoice%' LIMIT 1").Bind(dbx.Params{"ws": ws}).Row(&sample)
	if sample == "" {
		t.Skip("no Invoice file in this seed")
	}
	res, err := search.Run(app, search.Params{Query: sample, Workspace: ws, Limit: 5})
	if err != nil || len(res.Items) == 0 || res.Items[0].Name != sample {
		t.Errorf("search for %q: %v %+v", sample, err, res.Items)
	}

	// Every visible row is in both indexes (trashed ones too, since migration 005), and the insert trigger is back: a new item is indexed too.
	var rows, inName int
	_ = app.DB().NewQuery("SELECT COUNT(*) FROM items WHERE hidden = 0").Row(&rows)
	_ = app.DB().NewQuery("SELECT COUNT(*) FROM items_name_fts_docsize").Row(&inName)
	if rows != inName {
		t.Errorf("items_name_fts has %d rows for %d visible items", inName, rows)
	}
	testutil.CreateItem(t, app, mustWorkspace(t, app, ws), "", "Trigger check.dpage", "page")
	res, err = search.Run(app, search.Params{Query: "Trigger check", Workspace: ws, Limit: 5})
	if err != nil || len(res.Items) == 0 {
		t.Errorf("an item created after seeding is not indexed: %v", err)
	}
}

func TestSeedDriveIsDeterministic(t *testing.T) {
	names := func() string {
		app := newApp(t)
		user := testutil.CreateUser(t, app, "seed@example.com")
		ws := personalWorkspace(t, app, user)
		if _, err := seed.SeedDrive(app, seed.DriveOptions{Workspace: ws, Items: 500, WideFolder: 50, BigSubtree: 100, Seed: 42}, nil); err != nil {
			t.Fatal(err)
		}
		var list []string
		if err := app.DB().NewQuery("SELECT name FROM items WHERE workspace = {:ws} AND system = '' ORDER BY name, path").Bind(dbx.Params{"ws": ws}).Column(&list); err != nil {
			t.Fatal(err)
		}
		return strings.Join(list, "|")
	}
	if a, b := names(), names(); a != b {
		t.Error("the same seed produced different trees")
	}
}

func TestSeedDriveNeedsAWorkspace(t *testing.T) {
	app := newApp(t)
	if _, err := seed.SeedDrive(app, seed.DriveOptions{}, nil); err == nil {
		t.Error("no workspace accepted")
	}
	if _, err := seed.SeedDrive(app, seed.DriveOptions{Workspace: "doesnotexist1234"}, nil); err == nil {
		t.Error("unknown workspace accepted")
	}
}
