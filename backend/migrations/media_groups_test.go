// @file media_groups_test.go
// @description Migrations 041a and 041b: the hash column, the band table with its index and purge trigger, the dismissed pairs, the group columns and index (each once, also when run twice), the query plans of the similar-photo and group queries, and the month counters skipping hidden members.
package migrations_test

import (
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/testutil"
	"drift/migrations"
)

func TestAnalyzeAndGroupMigrations(t *testing.T) {
	app := testutil.NewApp(t)
	for i := 0; i < 2; i++ {
		if err := migrations.RunAnalyze(app); err != nil {
			t.Fatal(err)
		}
		if err := migrations.RunMediaGroups(app); err != nil {
			t.Fatal(err)
		}
	}
	count := func(q string) int {
		var n int
		if err := app.DB().NewQuery(q).Row(&n); err != nil {
			t.Fatal(err)
		}
		return n
	}
	for _, col := range []string{"phash", "mediaGroup", "timelineHidden"} {
		if n := count("SELECT COUNT(*) FROM pragma_table_xinfo('items') WHERE name = '" + col + "'"); n != 1 {
			t.Errorf("items.%s exists %d times", col, n)
		}
	}
	for _, name := range []string{"idx_media_phash_band", "idx_items_group", "media_phash", "dupe_dismissed", "media_phash_ad"} {
		if n := count("SELECT COUNT(*) FROM sqlite_master WHERE name = '" + name + "'"); n != 1 {
			t.Errorf("%s exists %d times", name, n)
		}
	}
}

func TestPhotoGroupQueryPlans(t *testing.T) {
	app := testutil.NewApp(t)
	for _, c := range []struct {
		name, query, index, seek string
		noSort                   bool
	}{
		{
			name: "band candidates of one photo: its own bands by primary key, then the band index",
			query: `SELECT i.id FROM media_phash p1
				JOIN media_phash p2 ON p2.workspace = p1.workspace AND p2.band = p1.band AND p2.value = p1.value
				JOIN items i ON i.id = p2.item
				WHERE p1.item = {:id} AND p2.item != {:id} AND i.deleted = '' AND i.type = 'file' AND i.phash IS NOT NULL LIMIT 2000`,
			index: "idx_media_phash_band", seek: "workspace=? AND band=? AND value=?",
		},
		{
			name: "hashed photos newest first, after a position",
			query: `SELECT i.id, i.phash FROM items i WHERE i.workspace = {:ws} AND i.type = 'file' AND (i.mime LIKE 'image/%' OR i.mime LIKE 'video/%') AND i.deleted = '' AND i.phash IS NOT NULL
				AND (i.takenLocal, i.id) < ({:key}, {:id}) ORDER BY i.takenLocal DESC, i.id DESC LIMIT 500`,
			index: "idx_items_media_local", seek: "workspace=?", noSort: true,
		},
		{
			name:  "members of a media group",
			query: `SELECT id FROM items WHERE workspace = {:ws} AND mediaGroup = {:key} AND mediaGroup != '' AND type = 'file' AND deleted = '' ORDER BY takenLocal, id LIMIT 500`,
			index: "idx_items_group", seek: "workspace=? AND mediaGroup=?",
		},
		{
			name:  "dismissed pairs of a workspace",
			query: `SELECT a, b FROM dupe_dismissed WHERE workspace = {:ws}`,
			index: "PRIMARY KEY", seek: "workspace=?",
		},
	} {
		t.Run(c.name, func(t *testing.T) {
			plan := testutil.ExplainPlan(t, app, c.query, planParams)
			if !strings.Contains(plan, c.index) || !strings.Contains(plan, c.seek) {
				t.Errorf("expected %s searched with (%s):\n%s", c.index, c.seek, plan)
			}
			if strings.Contains(plan, "SCAN items") || strings.Contains(plan, "SCAN p") {
				t.Errorf("plan contains a table scan:\n%s", plan)
			}
			if c.noSort && strings.Contains(plan, "TEMP B-TREE") {
				t.Errorf("plan needs a sort pass:\n%s", plan)
			}
		})
	}
}

func TestHiddenMembersLeaveTheMonthCountersByDelta(t *testing.T) {
	app := testutil.NewApp(t)
	user := testutil.CreateUser(t, app, "owner@example.com")
	ws := testutil.CreateWorkspace(t, app, user, "Photos")
	rec := testutil.CreateItem(t, app, ws, "", "a.mov", "file")
	exec := func(q string) {
		t.Helper()
		if _, err := app.DB().NewQuery(q).Bind(dbx.Params{"id": rec.Id}).Execute(); err != nil {
			t.Fatal(err)
		}
	}
	videos := func() int {
		var n int
		if err := app.DB().NewQuery("SELECT COALESCE(SUM(n), 0) FROM media_months WHERE cls = 'video'").Row(&n); err != nil {
			t.Fatal(err)
		}
		return n
	}
	exec("UPDATE items SET mime = 'video/quicktime', takenAt = '2026-06-01 10:00:00.000Z' WHERE id = {:id}")
	if videos() != 1 {
		t.Fatalf("videos = %d", videos())
	}
	exec("UPDATE items SET timelineHidden = 1 WHERE id = {:id}")
	if videos() != 0 {
		t.Errorf("hidden video still counted: %d", videos())
	}
	exec("UPDATE items SET timelineHidden = 0 WHERE id = {:id}")
	if videos() != 1 {
		t.Errorf("visible again, counted %d", videos())
	}
}
