// @file 035d_child_counts.go
// @description Migration 035d: `items.childCount` (live, visible direct children of a folder), `workspaces.rootCount` (the same for the workspace root), and the listing indexes of the Created and Kind sorts, with a backfill of both counters.
// Used by: the counters in items/counters.go (deltas on create, move, trash, restore), the listings, the Drive's name hints and the root's item count. Idempotent; there is no down migration.
//
// The Kind sort orders by (type, name), so its index keeps the folders-first flag in front like the other listing
// indexes (see 014); raw SQL because PocketBase's index parser mangles expression columns.
package migrations

import (
	"fmt"
	"strings"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/types"

	m "ganigeorgiev.com/pocketbase/pocketbase/migrations"
)

var childCountIndexes = []string{
	`CREATE INDEX IF NOT EXISTS idx_items_list_created ON items (workspace, parent, (type = 'folder' AND "index" = '') DESC, created, id)`,
	`CREATE INDEX IF NOT EXISTS idx_items_list_kind ON items (workspace, parent, (type = 'folder' AND "index" = '') DESC, type, name COLLATE NOCASE, id)`,
}

func init() {
	m.Register(RunChildCounts, nil)
}

// RunChildCounts applies migration 035d; it is idempotent (the test runs it twice).
func RunChildCounts(app core.App) error {
	items, err := app.FindCollectionByNameOrId("items")
	if err != nil {
		return err
	}
	fresh := items.Fields.GetByName("childCount") == nil
	if fresh {
		items.Fields.Add(&core.NumberField{Name: "childCount", OnlyInt: true})
		if err := app.Save(items); err != nil {
			return fmt.Errorf("add items.childCount: %w", err)
		}
	}
	ws, err := app.FindCollectionByNameOrId("workspaces")
	if err != nil {
		return err
	}
	freshRoot := ws.Fields.GetByName("rootCount") == nil
	if freshRoot {
		ws.Fields.Add(&core.NumberField{Name: "rootCount", OnlyInt: true, Min: types.Pointer(0.0)})
		if ws.UpdateRule != nil && !strings.Contains(*ws.UpdateRule, "rootCount") { // only the server writes it
			rule := strings.Replace(*ws.UpdateRule, "@request.body.storageUsed:isset = false &&",
				"@request.body.storageUsed:isset = false &&\n\t\t\t@request.body.rootCount:isset = false &&", 1)
			ws.UpdateRule = &rule
		}
		if err := app.Save(ws); err != nil {
			return fmt.Errorf("add workspaces.rootCount: %w", err)
		}
	}
	for _, sql := range childCountIndexes {
		if _, err := app.DB().NewQuery(sql).Execute(); err != nil {
			return fmt.Errorf("listing indexes for the created and kind sorts: %w", err)
		}
	}
	if fresh {
		// The subselect seeks idx_items_list_name (workspace, parent, ...).
		if _, err := app.DB().NewQuery(`UPDATE items SET childCount = (
				SELECT COUNT(*) FROM items c WHERE c.workspace = items.workspace AND c.parent = items.id AND c.deleted = '' AND c.hidden = 0)
			WHERE type = 'folder'`).Execute(); err != nil {
			return fmt.Errorf("backfill items.childCount: %w", err)
		}
	}
	if freshRoot {
		if _, err := app.DB().NewQuery(`UPDATE workspaces SET rootCount = (
				SELECT COUNT(*) FROM items c WHERE c.workspace = workspaces.id AND c.parent = '' AND c.deleted = '' AND c.hidden = 0)`).Execute(); err != nil {
			return fmt.Errorf("backfill workspaces.rootCount: %w", err)
		}
	}
	return nil
}
