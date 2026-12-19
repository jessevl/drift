// @file 043g_faces_night_default.go
// @description Migration 043g: "Only analyse at night" is off by default (a catch-up that waits for 01:00 looks stalled). Rows that still have the old default are switched off once.
// Used by: the migration runner, internal/faces. Idempotent; there is no down migration.
//
// People shipped on this branch only, so no one has had the chance to choose the option deliberately yet.
package migrations

import (
	"fmt"

	"ganigeorgiev.com/pocketbase/pocketbase/core"

	m "ganigeorgiev.com/pocketbase/pocketbase/migrations"
)

func init() {
	m.Register(RunFacesNightDefault, nil)
}

// RunFacesNightDefault applies migration 043g.
func RunFacesNightDefault(app core.App) error {
	if _, err := app.DB().NewQuery(`UPDATE face_settings SET nightOnly = 0 WHERE nightOnly = 1`).Execute(); err != nil {
		return fmt.Errorf("migration 043g: %w", err)
	}
	return nil
}
