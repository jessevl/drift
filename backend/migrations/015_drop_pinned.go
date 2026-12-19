// @file 015_drop_pinned.go
// @description Drops `user_item_state.pinned`, a column nothing uses. Existing values are discarded.
// Used by: the migration runner. Idempotent; there is no down migration.
package migrations

import (
	"fmt"

	"ganigeorgiev.com/pocketbase/pocketbase/core"

	m "ganigeorgiev.com/pocketbase/pocketbase/migrations"
)

func init() {
	m.Register(RunDropPinned, nil)
}

// RunDropPinned applies migration 015; it is idempotent (the test runs it twice).
func RunDropPinned(app core.App) error {
	state, err := app.FindCollectionByNameOrId("user_item_state")
	if err != nil {
		return err
	}
	if state.Fields.GetByName("pinned") == nil {
		return nil
	}
	state.Fields.RemoveByName("pinned")
	if err := app.Save(state); err != nil {
		return fmt.Errorf("drop the pinned field: %w", err)
	}
	return nil
}
