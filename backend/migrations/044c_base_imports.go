// @file 044c_base_imports.go
// @description Migration 044c: `base_imports`, one row per import of a base (who, when, the file, what it created, updated and left unchanged, and the fields and options it added, so "Undo import" takes them away again), and `base_import_prev`, the cell values an import that updates records replaced, so its undo puts them back.
// Used by: the migration runner, internal/bases (import, recent imports, undo import). Idempotent; there is no down migration.
//
// Both are plain tables with composite keys (like base_links): the batch id is the import's own id, and rows of
// `base_import_prev` exist only for records an update changed. Purging a base deletes its rows of both.
package migrations

import (
	"fmt"

	"ganigeorgiev.com/pocketbase/pocketbase/core"

	m "ganigeorgiev.com/pocketbase/pocketbase/migrations"
)

func init() {
	m.Register(RunBaseImports, nil)
}

// RunBaseImports applies migration 044c; it is idempotent (the test runs it twice).
func RunBaseImports(app core.App) error {
	for _, stmt := range []string{
		`CREATE TABLE IF NOT EXISTS base_imports (
			base       TEXT NOT NULL,
			batch      TEXT NOT NULL,
			actor      TEXT NOT NULL DEFAULT '',
			created    TEXT NOT NULL,
			name       TEXT NOT NULL DEFAULT '',
			mode       TEXT NOT NULL DEFAULT 'add',
			keyField   TEXT NOT NULL DEFAULT '',
			createdRows   INTEGER NOT NULL DEFAULT 0,
			updatedRows   INTEGER NOT NULL DEFAULT 0,
			unchangedRows INTEGER NOT NULL DEFAULT 0,
			added      TEXT NOT NULL DEFAULT '',
			createdBase INTEGER NOT NULL DEFAULT 0,
			undone     TEXT NOT NULL DEFAULT '',
			PRIMARY KEY (base, batch)
		) WITHOUT ROWID`,
		`CREATE INDEX IF NOT EXISTS idx_base_imports_created ON base_imports (base, created)`,
		`CREATE TABLE IF NOT EXISTS base_import_prev (
			base   TEXT NOT NULL,
			batch  TEXT NOT NULL,
			row    TEXT NOT NULL,
			before TEXT NOT NULL,
			after  TEXT NOT NULL,
			PRIMARY KEY (base, batch, row)
		) WITHOUT ROWID`,
	} {
		if _, err := app.DB().NewQuery(stmt).Execute(); err != nil {
			return fmt.Errorf("create the import tables: %w", err)
		}
	}
	return nil
}
