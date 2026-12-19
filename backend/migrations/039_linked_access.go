// @file 039_linked_access.go
// @description Migration 039: the table `linked_access`, which workspace members an owner chose to see each linked folder (DRIFT_LINKED).
// Used by: the migration runner, internal/linked. Idempotent; there is no down migration.
//
// One row per (workspace, folder, user). No rows means owners only. Folder is the linked folder's name as configured,
// lower-cased by the writer, so renaming it in the environment drops the choice rather than leaking it to someone else.
package migrations

import (
	"fmt"

	"ganigeorgiev.com/pocketbase/pocketbase/core"

	m "ganigeorgiev.com/pocketbase/pocketbase/migrations"
)

func init() {
	m.Register(RunLinkedAccess, nil)
}

// RunLinkedAccess applies migration 039; it is idempotent (the test runs it twice).
func RunLinkedAccess(app core.App) error {
	if _, err := app.DB().NewQuery(`CREATE TABLE IF NOT EXISTS linked_access (
		workspace TEXT NOT NULL,
		folder    TEXT NOT NULL,
		user      TEXT NOT NULL,
		PRIMARY KEY (workspace, folder, user)
	) WITHOUT ROWID`).Execute(); err != nil {
		return fmt.Errorf("create linked_access: %w", err)
	}
	return nil
}
