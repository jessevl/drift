// @file 070_compass_facts_removed.go
// @description Migration 070: "Looks like, by AI" is gone, so the `ai_facts` table of migration 069 (a document's kind, sender, amount and suggested name) is dropped, with its index. A stored "facts" switch is ignored. Idempotent: a second run finds nothing.
// Used by: PocketBase's migration runner.
package migrations

import (
	"fmt"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	m "ganigeorgiev.com/pocketbase/pocketbase/migrations"
)

func init() {
	m.Register(RunCompassFactsRemoved, nil)
}

// RunCompassFactsRemoved applies migration 070.
func RunCompassFactsRemoved(app core.App) error {
	for _, s := range []string{
		`DROP INDEX IF EXISTS idx_ai_facts_workspace`,
		`DROP TABLE IF EXISTS ai_facts`,
	} {
		if _, err := app.DB().NewQuery(s).Execute(); err != nil {
			return fmt.Errorf("drop ai_facts: %w", err)
		}
	}
	return nil
}
