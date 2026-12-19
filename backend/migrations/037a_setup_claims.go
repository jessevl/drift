// @file 037a_setup_claims.go
// @description Migration 037a: the table `setup_claims` that holds the one-time claim link Yard asks for (DRIFT_SETUP_TOKEN).
// Used by: the migration runner, internal/setup. Idempotent; there is no down migration.
//
// A row exists only once the claim is spent: its presence IS "spent". The link's secret is never stored, only its
// SHA-256, so the table cannot be used to sign in.
package migrations

import (
	"fmt"

	"ganigeorgiev.com/pocketbase/pocketbase/core"

	m "ganigeorgiev.com/pocketbase/pocketbase/migrations"
)

func init() {
	m.Register(RunSetupClaims, nil)
}

// RunSetupClaims applies migration 037a; it is idempotent (the test runs it twice).
func RunSetupClaims(app core.App) error {
	if _, err := app.DB().NewQuery(`CREATE TABLE IF NOT EXISTS setup_claims (
		tokenHash TEXT NOT NULL PRIMARY KEY,
		userId    TEXT NOT NULL,
		expiresAt INTEGER NOT NULL,
		usedAt    INTEGER NOT NULL DEFAULT 0
	) WITHOUT ROWID`).Execute(); err != nil {
		return fmt.Errorf("create setup_claims: %w", err)
	}
	return nil
}
