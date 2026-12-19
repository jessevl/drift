// @file 041b_media_groups.go
// @description Migration 041b: `items.mediaGroup` (`live:<id>` or `burst:<id>`), `items.timelineHidden` (the members the timeline folds away) and the index that finds a group's members; the month counters learn to skip hidden members.
// Used by: internal/mediagroup (pairing), internal/items (timeline, tiles), internal/mediamonths, internal/memories. Idempotent; there is no down migration.
//
// Both are columns, not meta keys, because the timeline query and the month counters must filter on them in SQL.
// Added with plain SQL (PocketBase ignores columns it has no field for). The counter triggers are re-created so that a
// member that turns hidden (or visible) moves the month counters by a delta, whichever code path wrote it.
package migrations

import (
	"fmt"
	"strings"

	"ganigeorgiev.com/pocketbase/pocketbase/core"

	m "ganigeorgiev.com/pocketbase/pocketbase/migrations"

	"drift/internal/mediamonths"
)

func init() {
	m.Register(RunMediaGroups, nil)
}

// EnsureMediaGroups adds the two columns when missing. Migrations that build SQL on `timelineHidden` call it first.
func EnsureMediaGroups(app core.App) error {
	db := app.DB()
	for _, c := range []struct{ name, def string }{
		{"mediaGroup", "TEXT NOT NULL DEFAULT ''"},
		{"timelineHidden", "INTEGER NOT NULL DEFAULT 0"},
	} {
		var n int
		if err := db.NewQuery("SELECT COUNT(*) FROM pragma_table_xinfo('items') WHERE name = {:n}").Bind(map[string]any{"n": c.name}).Row(&n); err != nil {
			return err
		}
		if n == 0 {
			if _, err := db.NewQuery("ALTER TABLE items ADD COLUMN " + c.name + " " + c.def).Execute(); err != nil {
				return fmt.Errorf("add items.%s: %w", c.name, err)
			}
		}
	}
	return nil
}

// RunMediaGroups applies migration 041b; it is idempotent (the test runs it twice).
func RunMediaGroups(app core.App) error {
	if err := EnsureMediaGroups(app); err != nil {
		return err
	}
	items, err := app.FindCollectionByNameOrId("items")
	if err != nil {
		return err
	}
	if !strings.Contains(items.GetIndex("idx_items_group"), "idx_items_group") {
		items.AddIndex("idx_items_group", false, "workspace, mediaGroup", "mediaGroup != ''")
		if err := app.Save(items); err != nil {
			return fmt.Errorf("mediaGroup index: %w", err)
		}
	}
	for _, s := range mediamonths.TriggerStatements() {
		if _, err := app.DB().NewQuery(s).Execute(); err != nil {
			return fmt.Errorf("media_months triggers: %w", err)
		}
	}
	return nil
}
