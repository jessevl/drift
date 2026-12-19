// @file 028a_bases_import_batch.go
// @description Migration 028a: adds `batch` to `base_rows` (the id of the import that created the row) with a partial index, so "Undo import" finds an import's rows without a scan (step 31g).
// Used by: internal/bases (import, undo import). Idempotent; there is no down migration.
package migrations

import (
	"fmt"

	"ganigeorgiev.com/pocketbase/pocketbase/core"

	m "ganigeorgiev.com/pocketbase/pocketbase/migrations"
)

func init() {
	m.Register(RunBasesImportBatch, nil)
}

// RunBasesImportBatch applies migration 028a; it is idempotent (the test runs it twice).
func RunBasesImportBatch(app core.App) error {
	rows, err := app.FindCollectionByNameOrId("base_rows")
	if err != nil {
		return fmt.Errorf("find base_rows: %w", err)
	}
	if rows.Fields.GetByName("batch") != nil {
		return nil
	}
	rows.Fields.Add(&core.TextField{Name: "batch", Max: 15})
	rows.AddIndex("idx_base_rows_batch", false, "base, batch", "batch != ''")
	if err := app.Save(rows); err != nil {
		return fmt.Errorf("add base_rows.batch: %w", err)
	}
	return nil
}
