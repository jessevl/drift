// @file 060_name_sort.go
// @description Migration 060: natural name order. Adds items.nameSort (the folded name with digit runs padded, see namekey.Natural), keeps it with triggers, backfills it, and moves the name and kind listing indexes onto it so f2 lists before f10 on the same index plan.
// Used by: the migration runner, internal/items (listing). Idempotent; there is no down migration.
package migrations

import (
	"fmt"

	"ganigeorgiev.com/pocketbase/pocketbase/core"

	m "ganigeorgiev.com/pocketbase/pocketbase/migrations"

	"drift/internal/namekey"
)

func init() {
	m.Register(RunNameSort, nil)
}

var nameSortTriggers = []string{
	`CREATE TRIGGER IF NOT EXISTS items_namesort_ai AFTER INSERT ON items
		WHEN NEW.nameSort != ` + namekey.SortFunc + `(NEW.name)
		BEGIN UPDATE items SET nameSort = ` + namekey.SortFunc + `(NEW.name) WHERE id = NEW.id; END`,
	`CREATE TRIGGER IF NOT EXISTS items_namesort_au AFTER UPDATE OF name ON items
		WHEN NEW.nameSort != ` + namekey.SortFunc + `(NEW.name)
		BEGIN UPDATE items SET nameSort = ` + namekey.SortFunc + `(NEW.name) WHERE id = NEW.id; END`,
}

// RunNameSort applies migration 060; it is idempotent.
func RunNameSort(app core.App) error {
	items, err := app.FindCollectionByNameOrId("items")
	if err != nil {
		return err
	}
	if items.Fields.GetByName("nameSort") == nil {
		items.Fields.Add(&core.TextField{Name: "nameSort", Max: 1000, Hidden: true})
		if err := app.Save(items); err != nil {
			return fmt.Errorf("add items.nameSort: %w", err)
		}
	}
	db := app.DB()
	if _, err := db.NewQuery(`UPDATE items SET nameSort = ` + namekey.SortFunc + `(name) WHERE nameSort != ` + namekey.SortFunc + `(name)`).Execute(); err != nil {
		return fmt.Errorf("backfill nameSort: %w", err)
	}
	for _, s := range nameSortTriggers {
		if _, err := db.NewQuery(s).Execute(); err != nil {
			return fmt.Errorf("create nameSort trigger: %w", err)
		}
	}
	// The listing indexes (raw SQL: PocketBase's parser mangles expression columns) order by nameSort instead of NOCASE names.
	for _, s := range []string{
		`DROP INDEX IF EXISTS idx_items_list_name`,
		`CREATE INDEX idx_items_list_name ON items (workspace, parent, (type = 'folder' AND "index" = '') DESC, nameSort, id)`,
		`DROP INDEX IF EXISTS idx_items_list_kind`,
		`CREATE INDEX idx_items_list_kind ON items (workspace, parent, (type = 'folder' AND "index" = '') DESC, type, nameSort, id)`,
	} {
		if _, err := db.NewQuery(s).Execute(); err != nil {
			return fmt.Errorf("name sort indexes: %w", err)
		}
	}
	return nil
}
