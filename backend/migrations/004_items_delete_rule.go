// @file 004_items_delete_rule.go
// @description Locks deletion of items through the generic record API: deleting goes through DELETE /api/items/{id} (trash) and the purge endpoints.
// Used by: internal/items. Idempotent; there is no down migration.
package migrations

import (
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	m "ganigeorgiev.com/pocketbase/pocketbase/migrations"
)

func init() {
	m.Register(func(app core.App) error {
		items, err := app.FindCollectionByNameOrId("items")
		if err != nil {
			return err
		}
		if items.DeleteRule == nil {
			return nil
		}
		items.DeleteRule = nil
		return app.Save(items)
	}, nil)
}
