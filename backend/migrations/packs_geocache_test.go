// @file packs_geocache_test.go
// @description Migration 040b: packs and geo_cache exist after the migration runs twice and key one row per pack and per cell.
package migrations_test

import (
	"testing"

	"drift/internal/testutil"
	"drift/migrations"
)

func TestPacksGeoCacheMigration(t *testing.T) {
	app := testutil.NewApp(t)
	for i := 0; i < 2; i++ {
		if err := migrations.RunPacksGeoCache(app); err != nil {
			t.Fatal(err)
		}
	}
	for _, insert := range []string{
		`INSERT INTO packs (name, version) VALUES ('places', '1')`,
		`INSERT INTO geo_cache (cell, data) VALUES ('38722,-9139', '{}')`,
	} {
		if _, err := app.DB().NewQuery(insert).Execute(); err != nil {
			t.Fatal(err)
		}
		if _, err := app.DB().NewQuery(insert).Execute(); err == nil {
			t.Errorf("a second row was accepted: %s", insert)
		}
	}
}

func TestPacksDigestsMigration(t *testing.T) {
	app := testutil.NewApp(t)
	for i := 0; i < 2; i++ {
		if err := migrations.RunPacksDigests(app); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := app.DB().NewQuery(`INSERT INTO packs (name, version, digests) VALUES ('x', '1', '{"a":"b"}')`).Execute(); err != nil {
		t.Fatal(err)
	}
}

func TestFacesNightDefaultMigration(t *testing.T) {
	app := testutil.NewApp(t)
	if _, err := app.DB().NewQuery(`INSERT INTO face_settings (workspace, enabled, nightOnly) VALUES ('w1', 1, 1)`).Execute(); err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 2; i++ {
		if err := migrations.RunFacesNightDefault(app); err != nil {
			t.Fatal(err)
		}
	}
	var n int
	if err := app.DB().NewQuery(`SELECT nightOnly FROM face_settings WHERE workspace = 'w1'`).Row(&n); err != nil || n != 0 {
		t.Fatalf("nightOnly = %d (%v)", n, err)
	}
}
