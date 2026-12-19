// @file 029_media_months_bytes.go
// @description Migration 029: the `bytes` column of `media_months` (total size of the live, visible photos and videos of a month and class, for the Photos status line), its backfill, and the triggers that now keep it by deltas.
// Used by: the migration runner, internal/items (BuildMediaSummary). Idempotent; there is no down migration.
//
// A database created after migration 022 gained the column there, so this one only re-creates the triggers (which now
// read `size`). A database from before adds the column and rebuilds the counters once from the items, because the
// backfill is the only way to learn the sizes of existing photos.
package migrations

import (
	"fmt"

	"ganigeorgiev.com/pocketbase/pocketbase/core"

	m "ganigeorgiev.com/pocketbase/pocketbase/migrations"

	"drift/internal/mediamonths"
)

func init() {
	m.Register(RunMediaMonthsBytes, nil)
}

// RunMediaMonthsBytes applies migration 029; it is idempotent (the test runs it twice).
func RunMediaMonthsBytes(app core.App) error {
	if err := EnsureTakenLocal(app); err != nil {
		return err
	}
	if err := EnsureMediaGroups(app); err != nil {
		return err
	}
	db := app.DB()
	var has int
	if err := db.NewQuery("SELECT COUNT(*) FROM pragma_table_info('media_months') WHERE name = 'bytes'").Row(&has); err != nil {
		return err
	}
	if has == 0 {
		if _, err := db.NewQuery("ALTER TABLE media_months ADD COLUMN bytes INTEGER NOT NULL DEFAULT 0").Execute(); err != nil {
			return fmt.Errorf("add media_months.bytes: %w", err)
		}
		for _, s := range mediamonths.BackfillStatements() {
			if _, err := db.NewQuery(s).Execute(); err != nil {
				return fmt.Errorf("backfill media_months.bytes: %w", err)
			}
		}
	}
	for _, s := range mediamonths.TriggerStatements() {
		if _, err := db.NewQuery(s).Execute(); err != nil {
			return fmt.Errorf("media_months triggers: %w", err)
		}
	}
	return nil
}
