// @file 022_media_months.go
// @description Migration 022: the per-month photo counters behind GET /api/media/summary (table `media_months`), the triggers that keep them by deltas, and their one-time backfill.
// Used by: the migration runner, internal/items (BuildMediaSummary). Idempotent; there is no down migration.
//
// The SQL lives in internal/mediamonths, next to the trash and restore deltas that complete the triggers; its header
// explains who keeps the table exact and why.
package migrations

import (
	"fmt"

	"ganigeorgiev.com/pocketbase/pocketbase/core"

	m "ganigeorgiev.com/pocketbase/pocketbase/migrations"

	"drift/internal/mediamonths"
)

func init() {
	m.Register(RunMediaMonths, nil)
}

// RunMediaMonths applies migration 022; it is idempotent (the test runs it twice). The backfill runs only when the
// table is new, because from then on the triggers keep it exact.
func RunMediaMonths(app core.App) error {
	if err := EnsureTakenLocal(app); err != nil { // the month SQL reads the local capture time
		return err
	}
	if err := EnsureMediaGroups(app); err != nil { // and so does the visibility condition
		return err
	}
	db := app.DB()
	var exists int
	if err := db.NewQuery("SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = 'media_months'").Row(&exists); err != nil {
		return err
	}
	if _, err := db.NewQuery(`CREATE TABLE IF NOT EXISTS media_months (
		workspace TEXT NOT NULL,
		month     TEXT NOT NULL,
		cls       TEXT NOT NULL,
		n         INTEGER NOT NULL,
		bytes     INTEGER NOT NULL DEFAULT 0,
		cover     TEXT NOT NULL,
		coverKey  TEXT NOT NULL,
		PRIMARY KEY (workspace, month, cls)
	) WITHOUT ROWID`).Execute(); err != nil {
		return fmt.Errorf("create media_months: %w", err)
	}
	if exists == 0 {
		for _, s := range mediamonths.BackfillStatements() {
			if _, err := db.NewQuery(s).Execute(); err != nil {
				return fmt.Errorf("backfill media_months: %w", err)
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
