// @file 069a_ai_failures.go
// @description Migration 069a: `ai_failures`, the inputs Compass could not handle, per item and task (`faces`, `image`, `text`): the stamp and model they failed at, how many times, and the last error. The background runs skip an item once it failed for good (rejected, or failed three times) at its current stamp and model, so one bad photo or page neither stalls a workspace nor is sent again every run; a new version, an edit or a new model tries again.
// Used by: internal/compass (failures.go), internal/faces (the scan), internal/items (the purge removes the rows of purged items). Idempotent; there is no down migration.
package migrations

import (
	"fmt"

	"ganigeorgiev.com/pocketbase/pocketbase/core"

	m "ganigeorgiev.com/pocketbase/pocketbase/migrations"
)

func init() {
	m.Register(RunAIFailures, nil)
}

// RunAIFailures applies migration 069a; it is idempotent (the test runs it twice).
func RunAIFailures(app core.App) error {
	for _, s := range []string{
		`CREATE TABLE IF NOT EXISTS ai_failures (
			item       TEXT NOT NULL,
			task       TEXT NOT NULL,
			workspace  TEXT NOT NULL,
			stamp      TEXT NOT NULL DEFAULT '',
			model      TEXT NOT NULL DEFAULT '',
			attempts   INTEGER NOT NULL DEFAULT 0,
			error      TEXT NOT NULL DEFAULT '',
			updated    TEXT NOT NULL DEFAULT '',
			PRIMARY KEY (item, task)
		)`,
		`CREATE INDEX IF NOT EXISTS idx_ai_failures_workspace ON ai_failures (workspace, task)`,
	} {
		if _, err := app.DB().NewQuery(s).Execute(); err != nil {
			return fmt.Errorf("ai failures table: %w", err)
		}
	}
	return nil
}
