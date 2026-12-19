// @file photo_folders_test.go
// @description Migration 047 (Photos folders): the tables and counter triggers exist once when it runs twice, the backfill resolves the default Photos folder of an existing workspace and recounts the months inside it only, a photo moved into or out of the folder by plain SQL moves the counters by a delta, and the scoped timeline query still seeks the media index without a sort.
package migrations_test

import (
	"fmt"
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/photoscope"
	"drift/internal/testutil"
	"drift/migrations"
)

func TestPhotoFoldersMigrationBackfillsTheDefaultFolder(t *testing.T) {
	testutil.UseRealPhotoScope(t)
	app := testutil.NewApp(t)
	user := testutil.CreateUser(t, app, "owner@example.com")
	ws := testutil.CreateWorkspace(t, app, user, "Team")
	exec := func(q string, p dbx.Params) {
		t.Helper()
		if _, err := app.DB().NewQuery(q).Bind(p).Execute(); err != nil {
			t.Fatal(err)
		}
	}
	// The state before the migration: photos everywhere, counters counting all of them, none of the new tables.
	exec("DELETE FROM photo_scopes", nil)
	folder := testutil.CreateItem(t, app, ws, "", "photos", "folder") // any case
	exec("UPDATE items SET path = '/' WHERE id = {:id}", dbx.Params{"id": folder.Id})
	inside := func(i int) { // a photo in the folder, one outside
		for _, parent := range []string{folder.Id, ""} {
			rec := testutil.CreateItem(t, app, ws, parent, fmt.Sprintf("p%d-%d.jpg", i, len(parent)), "file")
			path := "/"
			if parent != "" {
				path = "/" + folder.Id + "/"
			}
			exec("UPDATE items SET mime = 'image/jpeg', takenAt = '2026-09-10 10:00:00.000Z', path = {:p} WHERE id = {:id}", dbx.Params{"p": path, "id": rec.Id})
		}
	}
	for i := 0; i < 3; i++ {
		inside(i)
	}
	exec("DROP TABLE photo_scopes", nil)
	exec("DROP TABLE photo_settings", nil)
	exec("DELETE FROM media_months", nil)

	for i := 0; i < 2; i++ {
		if err := migrations.RunPhotoFolders(app); err != nil {
			t.Fatal(err)
		}
	}
	count := func(q string, p dbx.Params) int {
		t.Helper()
		var n int
		if err := app.DB().NewQuery(q).Bind(p).Row(&n); err != nil {
			t.Fatal(err)
		}
		return n
	}
	if n := count("SELECT COUNT(*) FROM photo_scopes WHERE workspace = {:ws} AND prefix = {:p}", dbx.Params{"ws": ws.Id, "p": "/" + folder.Id + "/"}); n != 1 {
		t.Errorf("resolved scopes = %d, want the default folder once", n)
	}
	total := "SELECT COALESCE(SUM(n), 0) FROM media_months WHERE workspace = {:ws} AND cls = 'photo'"
	if n := count(total, dbx.Params{"ws": ws.Id}); n != 3 {
		t.Errorf("backfilled photos = %d, want the 3 inside the folder", n)
	}
	if n := count("SELECT COUNT(*) FROM sqlite_master WHERE type = 'trigger' AND name LIKE 'media_months_%'", nil); n != 9 {
		t.Errorf("counter triggers = %d, want 9", n)
	}

	// A move by plain SQL (no hook): the triggers see the path change and apply a delta.
	var outsideID string
	if err := app.DB().NewQuery("SELECT id FROM items WHERE workspace = {:ws} AND type = 'file' AND path = '/' LIMIT 1").Bind(dbx.Params{"ws": ws.Id}).Row(&outsideID); err != nil {
		t.Fatal(err)
	}
	exec("UPDATE items SET path = {:p} WHERE id = {:id}", dbx.Params{"p": "/" + folder.Id + "/", "id": outsideID})
	if n := count(total, dbx.Params{"ws": ws.Id}); n != 4 {
		t.Errorf("after a photo moved in: %d, want 4", n)
	}
	exec("UPDATE items SET path = '/' WHERE id = {:id}", dbx.Params{"id": outsideID})
	if n := count(total, dbx.Params{"ws": ws.Id}); n != 3 {
		t.Errorf("after it moved out: %d, want 3", n)
	}
}

func TestScopedTimelineQueryKeepsTheMediaIndex(t *testing.T) {
	app := testutil.NewApp(t)
	plan := testutil.ExplainPlan(t, app, `SELECT id FROM items WHERE workspace={:ws} AND type = 'file' AND (mime LIKE 'image/%' OR mime LIKE 'video/%') AND deleted = ''
		AND hidden = 0 AND timelineHidden = 0 AND `+photoscope.Condition("items")+` ORDER BY takenLocal DESC LIMIT 50`, dbx.Params{"ws": "w"})
	if !strings.Contains(plan, "idx_items_media_local") || !strings.Contains(plan, "workspace=?") {
		t.Errorf("the timeline lost its index:\n%s", plan)
	}
	if strings.Contains(plan, "TEMP B-TREE") {
		t.Errorf("the timeline sorts:\n%s", plan)
	}
	if !strings.Contains(plan, "SEARCH ps") || !strings.Contains(plan, "PRIMARY KEY (workspace=?") {
		t.Errorf("the scope lookup is not a primary-key search:\n%s", plan)
	}
}
