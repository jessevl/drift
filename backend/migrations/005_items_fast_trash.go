// @file 005_items_fast_trash.go
// @description Makes trashing a large subtree cheap: the listing and type indexes do not carry `deleted`, and the FTS tables keep trashed items.
// Used by: the delete budget (100k descendants in 2 s). Idempotent; there is no down migration.
//
// Soft delete writes `deleted` on every row of a subtree. SQLite only touches the indexes whose key columns change, so
// indexes without `deleted` cost nothing on that write; their queries keep `deleted = ”` as a filter on the rows they
// read, which only skips the items trashed one by one inside a live folder. The FTS triggers of 003 delete and re-add
// the text of every trashed row (tokenizing whole documents); here they gate on `hidden` only, so trash and restore
// leave the FTS tables alone and the search queries filter `deleted = ”` themselves. Purging still removes the rows.
// idx_items_type is dropped: without `deleted` it would be a prefix of idx_items_type_mime and idx_items_sync.
package migrations

import (
	"fmt"
	"strings"

	"ganigeorgiev.com/pocketbase/pocketbase/core"

	m "ganigeorgiev.com/pocketbase/pocketbase/migrations"
)

// fastTrashStatements replace the FTS triggers of 003 and the expression index of 002.
var fastTrashStatements = []string{
	`DROP INDEX IF EXISTS idx_items_list_name`,
	`CREATE INDEX IF NOT EXISTS idx_items_list_name ON items (workspace, parent, type = 'folder' DESC, name COLLATE NOCASE, id)`,

	`DROP TRIGGER IF EXISTS items_fts_ai`,
	`CREATE TRIGGER items_fts_ai AFTER INSERT ON items
	WHEN NEW.hidden = 0 BEGIN
		INSERT INTO items_fts(rowid, name, docText, excerpt) VALUES (NEW.rowid, NEW.name, NEW.docText, NEW.excerpt);
		INSERT INTO items_name_fts(rowid, name) VALUES (NEW.rowid, NEW.name);
	END`,
	`DROP TRIGGER IF EXISTS items_fts_ad`,
	`CREATE TRIGGER items_fts_ad AFTER DELETE ON items
	WHEN OLD.hidden = 0 BEGIN
		INSERT INTO items_fts(items_fts, rowid, name, docText, excerpt) VALUES ('delete', OLD.rowid, OLD.name, OLD.docText, OLD.excerpt);
		INSERT INTO items_name_fts(items_name_fts, rowid, name) VALUES ('delete', OLD.rowid, OLD.name);
	END`,
	`DROP TRIGGER IF EXISTS items_fts_au`,
	`CREATE TRIGGER items_fts_au AFTER UPDATE OF name, docText, excerpt, hidden ON items
	WHEN OLD.name IS NOT NEW.name OR OLD.docText IS NOT NEW.docText OR OLD.excerpt IS NOT NEW.excerpt
		OR OLD.hidden IS NOT NEW.hidden BEGIN
		INSERT INTO items_fts(items_fts, rowid, name, docText, excerpt)
			SELECT 'delete', OLD.rowid, OLD.name, OLD.docText, OLD.excerpt WHERE OLD.hidden = 0;
		INSERT INTO items_name_fts(items_name_fts, rowid, name)
			SELECT 'delete', OLD.rowid, OLD.name WHERE OLD.hidden = 0;
		INSERT INTO items_fts(rowid, name, docText, excerpt)
			SELECT NEW.rowid, NEW.name, NEW.docText, NEW.excerpt WHERE NEW.hidden = 0;
		INSERT INTO items_name_fts(rowid, name)
			SELECT NEW.rowid, NEW.name WHERE NEW.hidden = 0;
	END`,
}

// backfillTrash adds the trashed, visible items that the 003 triggers had left out of the FTS tables.
var backfillTrash = []string{
	`INSERT INTO items_fts(rowid, name, docText, excerpt) SELECT rowid, name, docText, excerpt FROM items WHERE deleted != '' AND hidden = 0`,
	`INSERT INTO items_name_fts(rowid, name) SELECT rowid, name FROM items WHERE deleted != '' AND hidden = 0`,
}

func init() {
	m.Register(func(app core.App) error {
		items, err := app.FindCollectionByNameOrId("items")
		if err != nil {
			return err
		}
		// Skipped when the managed indexes already have their new shape (a re-run).
		if strings.Contains(items.GetIndex("idx_items_list_updated"), "deleted") {
			items.RemoveIndex("idx_items_type")
			items.RemoveIndex("idx_items_list_updated")
			items.RemoveIndex("idx_items_list_size")
			items.RemoveIndex("idx_items_type_mime")
			items.AddIndex("idx_items_list_updated", false, "workspace, parent, updated, id", "")
			items.AddIndex("idx_items_list_size", false, "workspace, parent, size, id", "")
			items.AddIndex("idx_items_type_mime", false, "workspace, type, mime", "")
			if err := app.Save(items); err != nil {
				return fmt.Errorf("reshape item indexes: %w", err)
			}
			for _, sql := range backfillTrash {
				if _, err := app.DB().NewQuery(sql).Execute(); err != nil {
					return fmt.Errorf("backfill trash into FTS: %w", err)
				}
			}
		}
		for _, sql := range fastTrashStatements {
			if _, err := app.DB().NewQuery(sql).Execute(); err != nil {
				return fmt.Errorf("fast trash schema: %w", err)
			}
		}
		return nil
	}, nil)
}
