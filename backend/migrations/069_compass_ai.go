// @file 069_compass_ai.go
// @description Migration 069: what Compass (the suite's AI companion service) worked out, kept with Drift's own records. `ai_facts` holds a document's "Looks like" line (kind, sender, date, amount, a suggested name) for the file version it was read from; `ai_vectors` the float16 vectors of search by meaning (text space, chunks of names and text) and by picture (image space, one per photo version); `ai_done` which item was embedded at which stamp with which model, so the background run only reads what changed.
// Used by: internal/compass, internal/items (the purge removes the rows of purged items). Idempotent; there is no down migration.
//
// None of these tables is a PocketBase collection: nothing here is synced, in realtime payloads or in the export. The rows
// can always be made again from the files, so they are disposable in the sense that a restore without them only costs
// background work.
package migrations

import (
	"fmt"

	"ganigeorgiev.com/pocketbase/pocketbase/core"

	m "ganigeorgiev.com/pocketbase/pocketbase/migrations"
)

func init() {
	m.Register(RunCompassAI, nil)
}

// RunCompassAI applies migration 069; it is idempotent (the test runs it twice).
func RunCompassAI(app core.App) error {
	for _, s := range []string{
		`CREATE TABLE IF NOT EXISTS ai_facts (
			item       TEXT PRIMARY KEY,
			workspace  TEXT NOT NULL,
			version    TEXT NOT NULL DEFAULT '',
			model      TEXT NOT NULL DEFAULT '',
			kind       TEXT NOT NULL DEFAULT '',
			line       TEXT NOT NULL DEFAULT '',
			sender     TEXT NOT NULL DEFAULT '',
			date       TEXT NOT NULL DEFAULT '',
			amount     REAL,
			currency   TEXT NOT NULL DEFAULT '',
			suggested  TEXT NOT NULL DEFAULT '',
			failed     INTEGER NOT NULL DEFAULT 0,
			created    TEXT NOT NULL DEFAULT ''
		)`,
		`CREATE INDEX IF NOT EXISTS idx_ai_facts_workspace ON ai_facts (workspace)`,
		`CREATE TABLE IF NOT EXISTS ai_vectors (
			id         INTEGER PRIMARY KEY AUTOINCREMENT,
			workspace  TEXT NOT NULL,
			item       TEXT NOT NULL,
			space      TEXT NOT NULL,
			chunk      INTEGER NOT NULL DEFAULT 0,
			model      TEXT NOT NULL DEFAULT '',
			snippet    TEXT NOT NULL DEFAULT '',
			vec        BLOB NOT NULL
		)`,
		`CREATE INDEX IF NOT EXISTS idx_ai_vectors_space ON ai_vectors (workspace, space)`,
		`CREATE INDEX IF NOT EXISTS idx_ai_vectors_item ON ai_vectors (item, space)`,
		`CREATE TABLE IF NOT EXISTS ai_done (
			item       TEXT NOT NULL,
			space      TEXT NOT NULL,
			workspace  TEXT NOT NULL,
			stamp      TEXT NOT NULL DEFAULT '',
			model      TEXT NOT NULL DEFAULT '',
			PRIMARY KEY (item, space)
		)`,
		`CREATE INDEX IF NOT EXISTS idx_ai_done_workspace ON ai_done (workspace, space)`,
	} {
		if _, err := app.DB().NewQuery(s).Execute(); err != nil {
			return fmt.Errorf("compass ai tables: %w", err)
		}
	}
	return nil
}
