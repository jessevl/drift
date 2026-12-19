// @file 043f_packs_digests.go
// @description Migration 043f: the column `packs.digests`, a JSON object of file name to the SHA-256 Drift computed for it at install (pinned files match their manifest; upstream files that change daily record what was actually downloaded).
// Used by: the migration runner, internal/packs. Idempotent; there is no down migration.
package migrations

import (
	"fmt"

	"ganigeorgiev.com/pocketbase/pocketbase/core"

	m "ganigeorgiev.com/pocketbase/pocketbase/migrations"
)

func init() {
	m.Register(RunPacksDigests, nil)
}

// RunPacksDigests applies migration 043f; it is idempotent (the column is only added when missing).
func RunPacksDigests(app core.App) error {
	var n int
	if err := app.DB().NewQuery(`SELECT COUNT(*) FROM pragma_table_info('packs') WHERE name = 'digests'`).Row(&n); err != nil {
		return fmt.Errorf("migration 043f: %w", err)
	}
	if n > 0 {
		return nil
	}
	if _, err := app.DB().NewQuery(`ALTER TABLE packs ADD COLUMN digests TEXT NOT NULL DEFAULT ''`).Execute(); err != nil {
		return fmt.Errorf("migration 043f: %w", err)
	}
	return nil
}
