// @file 014_folders_first_indexes.go
// @description Puts the plain-folder flag (a folder without an index page) into the name, updated and size listing indexes, so every sort lists plain folders first, page folders among the files, and still seeks.
// Used by: items.ListChildren (the `updated` and `size` sorts read folders and other items as two index range scans). Idempotent; there is no down migration.
//
// PocketBase's index parser mangles expression columns, so these indexes are created with raw SQL and removed from the
// collection's own index list first (a later save of `items` would otherwise recreate the old shape).
package migrations

import (
	"fmt"

	"ganigeorgiev.com/pocketbase/pocketbase/core"

	m "ganigeorgiev.com/pocketbase/pocketbase/migrations"
)

var foldersFirstStatements = []string{
	`DROP INDEX IF EXISTS idx_items_list_name`,
	`DROP INDEX IF EXISTS idx_items_list_updated`,
	`DROP INDEX IF EXISTS idx_items_list_size`,
	`CREATE INDEX IF NOT EXISTS idx_items_list_name ON items (workspace, parent, (type = 'folder' AND "index" = '') DESC, name COLLATE NOCASE, id)`,
	`CREATE INDEX IF NOT EXISTS idx_items_list_updated ON items (workspace, parent, (type = 'folder' AND "index" = '') DESC, updated, id)`,
	`CREATE INDEX IF NOT EXISTS idx_items_list_size ON items (workspace, parent, (type = 'folder' AND "index" = '') DESC, size, id)`,
}

func init() {
	m.Register(RunFoldersFirstIndexes, nil)
}

// RunFoldersFirstIndexes applies migration 014; it is idempotent.
func RunFoldersFirstIndexes(app core.App) error {
	items, err := app.FindCollectionByNameOrId("items")
	if err != nil {
		return err
	}
	if items.GetIndex("idx_items_list_updated") != "" || items.GetIndex("idx_items_list_size") != "" {
		items.RemoveIndex("idx_items_list_updated")
		items.RemoveIndex("idx_items_list_size")
		if err := app.Save(items); err != nil {
			return fmt.Errorf("release the listing indexes: %w", err)
		}
	}
	for _, sql := range foldersFirstStatements {
		if _, err := app.DB().NewQuery(sql).Execute(); err != nil {
			return fmt.Errorf("folders-first listing indexes: %w", err)
		}
	}
	return nil
}
