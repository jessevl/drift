// @file rate_limits_test.go
// @description Migration 032f: the rate_limits table exists after the migration runs twice and accepts one row per bucket and key.
package migrations_test

import (
	"testing"

	"drift/internal/testutil"
	"drift/migrations"
)

func TestRateLimitsMigration(t *testing.T) {
	app := testutil.NewApp(t)
	for i := 0; i < 2; i++ {
		if err := migrations.RunRateLimits(app); err != nil {
			t.Fatal(err)
		}
	}
	insert := `INSERT INTO rate_limits (bucket, key, windowStart, count) VALUES ('auth', 'ip:1.2.3.4', 1000, 3)`
	if _, err := app.DB().NewQuery(insert).Execute(); err != nil {
		t.Fatal(err)
	}
	if _, err := app.DB().NewQuery(insert).Execute(); err == nil {
		t.Error("a second row for the same bucket and key was accepted")
	}
}
