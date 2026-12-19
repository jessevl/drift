// @file 040b_packs_geocache.go
// @description Migration 040b: the tables `packs` (which optional data packs are installed, and their state) and `geo_cache` (the answers of an administrator-set street-name service, one per ~100 m cell).
// Used by: the migration runner, internal/packs, internal/places. Idempotent; there is no down migration.
//
// The "b" suffix is for parallel work: another branch uses 040a. A pack row is one pack by name; its files live under
// pb_data/packs/<name>/<version>/. geo_cache is keyed by the rounded coordinate (three decimals, about 111 m).
package migrations

import (
	"fmt"

	"ganigeorgiev.com/pocketbase/pocketbase/core"

	m "ganigeorgiev.com/pocketbase/pocketbase/migrations"
)

func init() {
	m.Register(RunPacksGeoCache, nil)
}

// RunPacksGeoCache applies migration 040b; it is idempotent (the test runs it twice).
func RunPacksGeoCache(app core.App) error {
	stmts := []string{
		`CREATE TABLE IF NOT EXISTS packs (
			name        TEXT PRIMARY KEY,
			version     TEXT NOT NULL DEFAULT '',
			state       TEXT NOT NULL DEFAULT 'installing',
			options     TEXT NOT NULL DEFAULT '',
			bytes       INTEGER NOT NULL DEFAULT 0,
			error       TEXT NOT NULL DEFAULT '',
			job         TEXT NOT NULL DEFAULT '',
			installedAt TEXT NOT NULL DEFAULT '',
			updated     TEXT NOT NULL DEFAULT ''
		) WITHOUT ROWID`,
		`CREATE TABLE IF NOT EXISTS geo_cache (
			cell    TEXT PRIMARY KEY,
			data    TEXT NOT NULL DEFAULT '',
			source  TEXT NOT NULL DEFAULT '',
			fetched TEXT NOT NULL DEFAULT ''
		) WITHOUT ROWID`,
	}
	for _, s := range stmts {
		if _, err := app.DB().NewQuery(s).Execute(); err != nil {
			return fmt.Errorf("migration 040b: %w", err)
		}
	}
	return nil
}
