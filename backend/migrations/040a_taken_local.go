// @file 040a_taken_local.go
// @description Migration 040a: `items.takenOffset` (minutes east of UTC where the photo was taken, NULL when unknown), the generated column `items.takenLocal` (the local capture time) and the partial indexes that serve the timeline, screenshots and On this day in local time.
// Used by: internal/extract (writes takenOffset), internal/items (timeline), internal/mediamonths, internal/memories, internal/albums. Idempotent; there is no down migration.
//
// `takenAt` keeps one meaning (true UTC when the offset is known, the wall clock labelled UTC otherwise). `takenLocal`
// is `takenAt + takenOffset` in the same text format, or `takenAt` itself while the offset is unknown, so existing rows
// are unchanged until the `media-tz` backfill learns their offset. It is a VIRTUAL generated column: nothing to keep
// consistent, and SQLite indexes it like any column. The column is added with plain SQL (PocketBase number fields are
// NOT NULL DEFAULT 0, which cannot say "unknown"); PocketBase ignores columns it has no field for.
package migrations

import (
	"fmt"
	"strings"

	"ganigeorgiev.com/pocketbase/pocketbase/core"

	m "ganigeorgiev.com/pocketbase/pocketbase/migrations"
)

func init() {
	m.Register(RunTakenLocal, nil)
}

// MediaLocalCondition is the WHERE of idx_items_media_local and idx_items_media_md_local (the same as idx_items_media).
const MediaLocalCondition = "type = 'file' AND (mime LIKE 'image/%' OR mime LIKE 'video/%') AND deleted = ''"

// EnsureTakenLocal adds the two columns when missing. Migrations that build SQL on `takenLocal` call it first.
func EnsureTakenLocal(app core.App) error {
	db := app.DB()
	has := func(col string) (bool, error) {
		var n int
		err := db.NewQuery("SELECT COUNT(*) FROM pragma_table_xinfo('items') WHERE name = {:n}").Bind(map[string]any{"n": col}).Row(&n)
		return n > 0, err
	}
	if ok, err := has("takenOffset"); err != nil {
		return err
	} else if !ok {
		if _, err := db.NewQuery("ALTER TABLE items ADD COLUMN takenOffset INTEGER").Execute(); err != nil {
			return fmt.Errorf("add items.takenOffset: %w", err)
		}
	}
	if ok, err := has("takenLocal"); err != nil {
		return err
	} else if !ok {
		if _, err := db.NewQuery(`ALTER TABLE items ADD COLUMN takenLocal TEXT GENERATED ALWAYS AS (
			CASE WHEN takenOffset IS NULL OR takenAt IS NULL OR takenAt = '' THEN takenAt
			ELSE strftime('%Y-%m-%d %H:%M:%f', takenAt, takenOffset || ' minutes') || 'Z' END) VIRTUAL`).Execute(); err != nil {
			return fmt.Errorf("add items.takenLocal: %w", err)
		}
	}
	return nil
}

// RunTakenLocal applies migration 040a; it is idempotent (the test runs it twice).
func RunTakenLocal(app core.App) error {
	if err := EnsureTakenLocal(app); err != nil {
		return err
	}
	items, err := app.FindCollectionByNameOrId("items")
	if err != nil {
		return err
	}
	changed := false
	if strings.Contains(items.GetIndex("idx_items_media_md"), "media_md") { // replaced by idx_items_media_md_local
		items.RemoveIndex("idx_items_media_md")
		changed = true
	}
	for _, ix := range []struct{ name, columns, where string }{
		{"idx_items_media_local", "workspace, takenLocal, id", MediaLocalCondition},
		{"idx_items_screens_local", "workspace, takenLocal, id", "type = 'file' AND mime LIKE 'image/%' AND deleted = '' AND json_extract(meta, '$.screenshot') = 1"},
		{"idx_items_media_md_local", "workspace, substr(takenLocal, 6, 5), takenLocal", MediaLocalCondition},
	} {
		if !strings.Contains(items.GetIndex(ix.name), ix.name[len("idx_items_"):]) {
			items.AddIndex(ix.name, false, ix.columns, ix.where)
			changed = true
		}
	}
	if changed {
		if err := app.Save(items); err != nil {
			return fmt.Errorf("takenLocal indexes: %w", err)
		}
	}
	return nil
}
