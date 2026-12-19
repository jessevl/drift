// @file 034a_base_rows_fts.go
// @description Migration 034a: `base_rows_fts`, a trigram FTS5 index over the search text of base rows, and the triggers that keep it current.
// Used by: the migration runner, internal/bases (row search). Idempotent; there is no down migration.
//
// The row search box of a base used `instr(r.search, text)`, a scan of the search text of every row of the base. The
// trigram tokenizer matches any substring of three or more characters from the index (the same shape as `items_name_fts`
// for names); shorter texts still use the scan. It is an external-content table over `base_rows.search`, which the row
// write path fills with the lower-cased text of a row's textual cells. Update triggers fire only when `search` changed,
// because every cell write rewrites the row. Trashed rows stay indexed (the query filters on `deleted`), and rows leave
// the index when they are purged.
package migrations

import (
	"fmt"

	m "ganigeorgiev.com/pocketbase/pocketbase/migrations"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

func init() {
	m.Register(RunBaseRowsFTS, nil)
}

var baseRowsFTSTriggers = []string{
	`CREATE TRIGGER IF NOT EXISTS base_rows_fts_ai AFTER INSERT ON base_rows
	WHEN NEW.search IS NOT NULL AND NEW.search != '' BEGIN
		INSERT INTO base_rows_fts(rowid, search) VALUES (NEW.rowid, NEW.search);
	END`,
	`CREATE TRIGGER IF NOT EXISTS base_rows_fts_ad AFTER DELETE ON base_rows
	WHEN OLD.search IS NOT NULL AND OLD.search != '' BEGIN
		INSERT INTO base_rows_fts(base_rows_fts, rowid, search) VALUES ('delete', OLD.rowid, OLD.search);
	END`,
	`CREATE TRIGGER IF NOT EXISTS base_rows_fts_au AFTER UPDATE OF search ON base_rows
	WHEN OLD.search IS NOT NEW.search BEGIN
		INSERT INTO base_rows_fts(base_rows_fts, rowid, search) SELECT 'delete', OLD.rowid, OLD.search WHERE OLD.search IS NOT NULL AND OLD.search != '';
		INSERT INTO base_rows_fts(rowid, search) SELECT NEW.rowid, NEW.search WHERE NEW.search IS NOT NULL AND NEW.search != '';
	END`,
}

// RunBaseRowsFTS applies migration 034a; it is idempotent (the test runs it twice).
func RunBaseRowsFTS(app core.App) error {
	var exists int
	if err := app.DB().NewQuery("SELECT COUNT(*) FROM sqlite_master WHERE name = 'base_rows_fts'").Row(&exists); err != nil {
		return err
	}
	if exists == 0 {
		if _, err := app.DB().NewQuery(`CREATE VIRTUAL TABLE base_rows_fts USING fts5(
			search,
			content='base_rows', content_rowid='rowid', tokenize='trigram'
		)`).Execute(); err != nil {
			return fmt.Errorf("create base_rows_fts: %w", err)
		}
		// Rows written before this migration have search text and no index entry.
		if _, err := app.DB().NewQuery(`INSERT INTO base_rows_fts(base_rows_fts) VALUES ('rebuild')`).Execute(); err != nil {
			return fmt.Errorf("backfill base_rows_fts: %w", err)
		}
	}
	for _, stmt := range baseRowsFTSTriggers {
		if _, err := app.DB().NewQuery(stmt).Execute(); err != nil {
			return fmt.Errorf("base_rows_fts trigger: %w", err)
		}
	}
	return nil
}
