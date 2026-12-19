// @file photo_gps_test.go
// @description Migration 023a: the GPS columns and index exist once (also when run twice), and the near-a-place and trip queries are answered by a seek on idx_items_gps.
package migrations_test

import (
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/testutil"
	"drift/migrations"
)

func TestPhotoGPSMigration(t *testing.T) {
	app := testutil.NewApp(t)
	for i := 0; i < 2; i++ {
		if err := migrations.RunPhotoGPS(app); err != nil {
			t.Fatal(err)
		}
	}
	var n int
	if err := app.DB().NewQuery("SELECT COUNT(*) FROM sqlite_master WHERE name = 'idx_items_gps'").Row(&n); err != nil || n != 1 {
		t.Errorf("idx_items_gps count = %d (%v)", n, err)
	}
	items, _ := app.FindCollectionByNameOrId("items")
	if items.Fields.GetByName("lat") == nil || items.Fields.GetByName("lon") == nil {
		t.Error("lat and lon fields missing")
	}
}

func TestGPSQueriesSeekTheIndex(t *testing.T) {
	app := testutil.NewApp(t)
	params := dbx.Params{"ws": "w", "minLat": 38.0, "maxLat": 39.0, "minLon": -10.0, "maxLon": -8.0}
	for name, query := range map[string]string{
		"bounding box":                    `SELECT id, lat, lon, takenAt FROM items WHERE workspace = {:ws} AND ` + "(lat != 0 OR lon != 0)" + ` AND deleted = '' AND lat BETWEEN {:minLat} AND {:maxLat} AND lon BETWEEN {:minLon} AND {:maxLon}`,
		"across the antimeridian":         `SELECT id FROM items WHERE workspace = {:ws} AND ` + "(lat != 0 OR lon != 0)" + ` AND deleted = '' AND lat BETWEEN {:minLat} AND {:maxLat} AND (lon >= {:minLon} OR lon <= {:maxLon})`,
		"trip clustering (all geotagged)": `SELECT id, takenAt, lat, lon FROM items WHERE workspace = {:ws} AND ` + "(lat != 0 OR lon != 0)" + ` AND deleted = ''`,
	} {
		plan := testutil.ExplainPlan(t, app, query, params)
		if !strings.Contains(plan, "idx_items_gps") || !strings.Contains(plan, "workspace=?") || strings.Contains(plan, "SCAN items") {
			t.Errorf("%s: expected a seek on idx_items_gps:\n%s", name, plan)
		}
	}
	plan := testutil.ExplainPlan(t, app, `SELECT id FROM items WHERE workspace = {:ws} AND (lat != 0 OR lon != 0) AND deleted = '' AND lat BETWEEN {:minLat} AND {:maxLat} AND lon BETWEEN {:minLon} AND {:maxLon}`, params)
	if !strings.Contains(plan, "lat>? AND lat<?") && !strings.Contains(plan, "lat>?") {
		t.Errorf("the latitude range should be part of the seek:\n%s", plan)
	}
}
