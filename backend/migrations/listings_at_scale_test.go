// @file listings_at_scale_test.go
// @description Migration 012: the roots-only trash index, the media index with `id`, the shared blobs index, and the `takenAt` backfill, all idempotent.
package migrations_test

import (
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/testutil"
	"drift/migrations"
)

func TestListingsAtScaleMigration(t *testing.T) {
	app := testutil.NewApp(t)
	user := testutil.CreateUser(t, app, "a@example.com")
	ws := testutil.CreateWorkspace(t, app, user, "Team")

	photo := testutil.CreateItem(t, app, ws, "", "old.jpg", "file")
	doc := testutil.CreateItem(t, app, ws, "", "old.pdf", "file")
	for id, mime := range map[string]string{photo.Id: "image/jpeg", doc.Id: "application/pdf"} {
		if _, err := app.DB().NewQuery("UPDATE items SET mime = {:m}, takenAt = '' WHERE id = {:id}").Bind(dbx.Params{"m": mime, "id": id}).Execute(); err != nil {
			t.Fatal(err)
		}
	}
	for i := 0; i < 2; i++ { // idempotent
		if err := migrations.RunListingsAtScale(app); err != nil {
			t.Fatal(err)
		}
	}

	for table, want := range map[string][]string{
		"items": {"idx_items_trash_roots", "deletedRoot", "idx_items_media"},
		"blobs": {"idx_blobs_shared", "refCount"},
	} {
		var sql string
		if err := app.DB().NewQuery("SELECT group_concat(sql, ' ') FROM sqlite_master WHERE type = 'index' AND tbl_name = {:t}").Bind(dbx.Params{"t": table}).Row(&sql); err != nil {
			t.Fatal(err)
		}
		for _, w := range want {
			if !strings.Contains(sql, w) {
				t.Errorf("%s indexes lack %q: %s", table, w, sql)
			}
		}
	}
	var media string
	_ = app.DB().NewQuery("SELECT sql FROM sqlite_master WHERE name = 'idx_items_media'").Row(&media)
	if !strings.Contains(media, "`id`") {
		t.Errorf("the media index lacks id: %s", media)
	}

	taken := func(id string) (v string) {
		_ = app.DB().NewQuery("SELECT takenAt FROM items WHERE id = {:id}").Bind(dbx.Params{"id": id}).Row(&v)
		return
	}
	if taken(photo.Id) == "" {
		t.Error("a photo without a capture date keeps none")
	}
	if taken(doc.Id) != "" {
		t.Error("a document got a capture date")
	}
}
