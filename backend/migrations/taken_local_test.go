// @file taken_local_test.go
// @description Migration 040a: `takenOffset` and the generated `takenLocal` exist once (also when run twice), the local time is takenAt plus the offset (takenAt itself while unknown), a change of offset moves the month counter by a delta, and the local-time timeline is a seek on idx_items_media_local.
package migrations_test

import (
	"fmt"
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/testutil"
	"drift/migrations"
)

func TestTakenLocalMigration(t *testing.T) {
	app := testutil.NewApp(t)
	for i := 0; i < 2; i++ {
		if err := migrations.RunTakenLocal(app); err != nil {
			t.Fatal(err)
		}
	}
	for _, name := range []string{"idx_items_media_local", "idx_items_screens_local", "idx_items_media_md_local"} {
		var n int
		if err := app.DB().NewQuery("SELECT COUNT(*) FROM sqlite_master WHERE name = {:n}").Bind(dbx.Params{"n": name}).Row(&n); err != nil || n != 1 {
			t.Errorf("%s count = %d (%v)", name, n, err)
		}
	}
	user := testutil.CreateUser(t, app, "owner@example.com")
	ws := testutil.CreateWorkspace(t, app, user, "Photos")
	rec := testutil.CreateItem(t, app, ws, "", "a.jpg", "file")
	set := func(offset any, taken string) string {
		t.Helper()
		if _, err := app.DB().NewQuery("UPDATE items SET mime = 'image/jpeg', takenAt = {:t}, takenOffset = {:o} WHERE id = {:id}").
			Bind(dbx.Params{"t": taken, "o": offset, "id": rec.Id}).Execute(); err != nil {
			t.Fatal(err)
		}
		var local string
		if err := app.DB().NewQuery("SELECT takenLocal FROM items WHERE id = {:id}").Bind(dbx.Params{"id": rec.Id}).Row(&local); err != nil {
			t.Fatal(err)
		}
		return local
	}
	for _, c := range []struct {
		offset any
		taken  string
		want   string
	}{
		{nil, "2026-06-01 23:30:00.123Z", "2026-06-01 23:30:00.123Z"},
		{60, "2026-06-01 23:30:00.123Z", "2026-06-02 00:30:00.123Z"},
		{-570, "2026-06-01 03:00:00.000Z", "2026-05-31 17:30:00.000Z"},
		{540, "", ""},
	} {
		if got := set(c.offset, c.taken); got != c.want {
			t.Errorf("takenAt %q offset %v: takenLocal = %q, want %q", c.taken, c.offset, got, c.want)
		}
	}

	// Learning an offset moves the photo to its local month by a delta on the counters.
	set(nil, "2026-06-30 23:30:00.000Z")
	months := func() string {
		var rows []struct {
			M string `db:"month"`
		}
		if err := app.DB().NewQuery("SELECT month FROM media_months WHERE cls = 'photo' ORDER BY month").All(&rows); err != nil {
			t.Fatal(err)
		}
		return fmt.Sprint(rows)
	}
	if got := months(); got != "[{2026-06}]" {
		t.Fatalf("months before = %s", got)
	}
	set(60, "2026-06-30 23:30:00.000Z")
	if got := months(); got != "[{2026-07}]" {
		t.Errorf("months after the offset = %s", got)
	}
}

func TestLocalTimelineSeeksTheLocalIndex(t *testing.T) {
	app := testutil.NewApp(t)
	plan := testutil.ExplainPlan(t, app, `SELECT id FROM items WHERE workspace = {:ws} AND type = 'file' AND (mime LIKE 'image/%' OR mime LIKE 'video/%') AND deleted = '' AND hidden = 0
		AND (takenLocal, id) < ({:key}, {:id}) ORDER BY takenLocal DESC, id DESC LIMIT 121`, dbx.Params{"ws": "w", "key": "2026-06-01", "id": "a"})
	if !strings.Contains(plan, "idx_items_media_local") || !strings.Contains(plan, "workspace=?") || strings.Contains(plan, "TEMP B-TREE") || strings.Contains(plan, "SCAN items") {
		t.Errorf("expected an ordered seek on idx_items_media_local:\n%s", plan)
	}
}
