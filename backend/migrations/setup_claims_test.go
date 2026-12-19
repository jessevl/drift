// @file setup_claims_test.go
// @description Migration 037a: the setup_claims table exists after the migration runs twice and holds one row per link hash.
package migrations_test

import (
	"testing"

	"drift/internal/testutil"
	"drift/migrations"
)

func TestSetupClaimsMigration(t *testing.T) {
	app := testutil.NewApp(t)
	for i := 0; i < 2; i++ {
		if err := migrations.RunSetupClaims(app); err != nil {
			t.Fatal(err)
		}
	}
	insert := `INSERT INTO setup_claims (tokenHash, userId, expiresAt) VALUES ('h', 'u', 1000)`
	if _, err := app.DB().NewQuery(insert).Execute(); err != nil {
		t.Fatal(err)
	}
	if _, err := app.DB().NewQuery(insert).Execute(); err == nil {
		t.Error("a second row for the same link hash was accepted")
	}
}
