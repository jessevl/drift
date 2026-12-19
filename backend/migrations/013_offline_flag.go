// @file 013_offline_flag.go
// @description Adds `user_item_state.offline`, the per-user "available offline" mark on files and folders, with a partial index of the marked rows.
// Used by: POST /api/items/{id}/state, GET /api/me/offline and GET /api/items/{id}/offline-files. Idempotent; there is no down migration.
//
// The flag lives next to star and pin, never on `items`, so marking something for offline use raises no realtime event for other people.
package migrations

import (
	"fmt"
	"strings"

	"ganigeorgiev.com/pocketbase/pocketbase/core"

	m "ganigeorgiev.com/pocketbase/pocketbase/migrations"
)

func init() {
	m.Register(RunOfflineFlag, nil)
}

// RunOfflineFlag applies migration 013; it is idempotent (the test runs it twice).
func RunOfflineFlag(app core.App) error {
	state, err := app.FindCollectionByNameOrId("user_item_state")
	if err != nil {
		return err
	}
	changed := false
	if state.Fields.GetByName("offline") == nil {
		state.Fields.Add(&core.BoolField{Name: "offline"})
		changed = true
	}
	if !strings.Contains(state.GetIndex("idx_uis_offline"), "offline") {
		state.AddIndex("idx_uis_offline", false, "user, item", "offline = 1")
		changed = true
	}
	if !changed {
		return nil
	}
	if err := app.Save(state); err != nil {
		return fmt.Errorf("add the offline flag: %w", err)
	}
	return nil
}
