// @file export_test.go
// @description Exposes the extension rename of migration 010 to the external migration tests, which run on a database that is already migrated.
package migrations

import "ganigeorgiev.com/pocketbase/pocketbase/core"

// RunDExtensions applies migration 010 again to the current rows.
func RunDExtensions(app core.App) error {
	return app.RunInTransaction(func(tx core.App) error {
		for _, r := range dExtensionRenames {
			if err := renameExtension(tx, r); err != nil {
				return err
			}
		}
		return nil
	})
}
