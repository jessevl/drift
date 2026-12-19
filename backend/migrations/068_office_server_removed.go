// @file 068_office_server_removed.go
// @description Migration 068: the document server (Euro-Office/ONLYOFFICE over WOPI) is gone, so its stored traces go. The lock and presence tables the built-in editor keeps using are renamed from `wopi_locks`/`wopi_sessions` to `office_locks`/`office_sessions` (with their indexes); locks the document server held are deleted, since nothing can save under them or release them; and the workspace setting that chose between the two editors (`settings.office`) is removed.
// Used by: internal/officelock and internal/office (the renamed tables). Idempotent; there is no down migration.
//
// A built-in editor's live lock (id starting with officelock.IDPrefix) survives the rename, so a page that was
// editing during the upgrade keeps its hold after a restart.
package migrations

import (
	"fmt"

	"ganigeorgiev.com/pocketbase/pocketbase/core"

	m "ganigeorgiev.com/pocketbase/pocketbase/migrations"

	"drift/internal/officelock"
)

func init() {
	m.Register(RunOfficeServerRemoved, nil)
}

// officeRenames are the editor's tables: old name, new name, the old and new unique index and its columns.
var officeRenames = []struct{ from, to, oldIndex, newIndex, columns string }{
	{"wopi_locks", "office_locks", "idx_wopi_locks_item", "idx_office_locks_item", "item"},
	{"wopi_sessions", "office_sessions", "idx_wopi_sessions_item_user", "idx_office_sessions_item_user", "item, user"},
}

// RunOfficeServerRemoved applies migration 068; it is idempotent (the test runs it twice).
func RunOfficeServerRemoved(app core.App) error {
	return app.RunInTransaction(func(tx core.App) error {
		for _, r := range officeRenames {
			c, err := tx.FindCollectionByNameOrId(r.from)
			if err != nil {
				continue // already renamed
			}
			if _, err := tx.FindCollectionByNameOrId(r.to); err == nil {
				// Both exist only when migration 026 ran again after this one and made an empty table: drop it.
				if err := tx.Delete(c); err != nil {
					return fmt.Errorf("drop the re-created %s: %w", r.from, err)
				}
				continue
			}
			c.Name = r.to
			c.RemoveIndex(r.oldIndex)
			c.AddIndex(r.newIndex, true, r.columns, "")
			if err := tx.Save(c); err != nil {
				return fmt.Errorf("rename %s to %s: %w", r.from, r.to, err)
			}
		}
		// The document server's locks: its ids are anything that is not the built-in editor's.
		if _, err := tx.DB().NewQuery("DELETE FROM office_locks WHERE substr(lock, 1, {:n}) != {:prefix}").
			Bind(map[string]any{"n": len(officelock.IDPrefix), "prefix": officelock.IDPrefix}).Execute(); err != nil {
			return fmt.Errorf("remove the document server's locks: %w", err)
		}
		if _, err := tx.DB().NewQuery(`UPDATE workspaces SET settings = json_remove(settings, '$.office')
			WHERE json_valid(settings) AND json_type(settings, '$.office') IS NOT NULL`).Execute(); err != nil {
			return fmt.Errorf("remove the editor choice from workspace settings: %w", err)
		}
		return nil
	})
}
