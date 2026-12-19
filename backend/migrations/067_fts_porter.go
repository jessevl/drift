// @file 067_fts_porter.go
// @description Migration 067: items_fts is rebuilt with the porter stemmer on top of unicode61, so "invoices" finds "invoice" and "fixtures" finds "fixture" in names and document text (tasks_fts has had it from the start). The triggers of 005 keep the table as before; the rebuild indexes every visible (hidden = 0) item.
// Used by: the migration runner, internal/search. Idempotent (skipped once the table is porter); there is no down migration.
package migrations

import (
	"fmt"
	"strings"

	"ganigeorgiev.com/pocketbase/pocketbase/core"

	m "ganigeorgiev.com/pocketbase/pocketbase/migrations"
)

func init() {
	m.Register(RunFTSPorter, nil)
}

// RunFTSPorter applies migration 067.
func RunFTSPorter(app core.App) error {
	db := app.DB()
	var def string
	if err := db.NewQuery(`SELECT COALESCE((SELECT sql FROM sqlite_master WHERE name = 'items_fts'), '')`).Row(&def); err != nil {
		return fmt.Errorf("read items_fts: %w", err)
	}
	if def == "" || strings.Contains(def, "porter") {
		return nil
	}
	for _, s := range []string{
		`DROP TABLE items_fts`,
		`CREATE VIRTUAL TABLE items_fts USING fts5(
			name, docText, excerpt,
			content='items', content_rowid='rowid', tokenize='porter unicode61'
		)`,
		`INSERT INTO items_fts(rowid, name, docText, excerpt) SELECT rowid, name, docText, excerpt FROM items WHERE hidden = 0`,
	} {
		if _, err := db.NewQuery(s).Execute(); err != nil {
			return fmt.Errorf("rebuild items_fts: %w", err)
		}
	}
	return nil
}
