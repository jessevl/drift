// @file 043h_faces_unassigned_index.go
// @description Migration 043h: the index behind the "Not yet named" list of People, `faces (workspace, person, quality DESC, created DESC, id DESC)`: unassigned faces (no person) come out best quality first, then newest, and a keyset page seeks past the last row it showed.
// Used by: the migration runner, internal/faces. Idempotent; there is no down migration.
package migrations

import (
	"fmt"

	"ganigeorgiev.com/pocketbase/pocketbase/core"

	m "ganigeorgiev.com/pocketbase/pocketbase/migrations"
)

func init() {
	m.Register(RunFacesUnassignedIndex, nil)
}

// RunFacesUnassignedIndex applies migration 043h.
func RunFacesUnassignedIndex(app core.App) error {
	if _, err := app.DB().NewQuery(`CREATE INDEX IF NOT EXISTS idx_faces_unassigned ON faces (workspace, person, quality DESC, created DESC, id DESC)`).Execute(); err != nil {
		return fmt.Errorf("migration 043h: %w", err)
	}
	return nil
}
