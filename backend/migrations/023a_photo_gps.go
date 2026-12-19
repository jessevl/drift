// @file 023a_photo_gps.go
// @description Migration 023a: `lat` and `lon` on items (WGS84, written by the extraction job) and the partial index `idx_items_gps` behind near-a-place queries and trip detection.
// Used by: internal/extract (writes), internal/items (near queries), internal/memories (trips). Idempotent; there is no down migration.
//
// PocketBase number columns are `NOT NULL DEFAULT 0`, so "no position" is (0, 0) rather than NULL; extraction rejects a
// real (0, 0) reading anyway (it is what devices write without a fix). The index therefore holds the rows where either
// coordinate is not zero, and queries repeat that condition verbatim so SQLite can use it.
package migrations

import (
	"strings"

	"ganigeorgiev.com/pocketbase/pocketbase/core"

	m "ganigeorgiev.com/pocketbase/pocketbase/migrations"
)

func init() {
	m.Register(RunPhotoGPS, nil)
}

// GPSIndexCondition is the WHERE of idx_items_gps; queries that should use the index contain it verbatim.
const GPSIndexCondition = "(lat != 0 OR lon != 0) AND deleted = ''"

// RunPhotoGPS applies migration 023a; it is idempotent (the test runs it twice).
func RunPhotoGPS(app core.App) error {
	c, err := app.FindCollectionByNameOrId("items")
	if err != nil {
		return err
	}
	if c.Fields.GetByName("lat") == nil {
		minLat, maxLat, minLon, maxLon := -90.0, 90.0, -180.0, 180.0
		c.Fields.Add(
			&core.NumberField{Name: "lat", Min: &minLat, Max: &maxLat},
			&core.NumberField{Name: "lon", Min: &minLon, Max: &maxLon},
		)
	}
	if !strings.Contains(c.GetIndex("idx_items_gps"), "gps") {
		c.AddIndex("idx_items_gps", false, "workspace, lat, lon", GPSIndexCondition)
	}
	return app.Save(c)
}
