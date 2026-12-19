// @file 026_wopi.go
// @description Migration 026: adds `wopi_locks` (the document editor's file locks and the editing-session version they track) and `wopi_sessions` (who has a file open in the editor).
// Used by: internal/officelock. Idempotent; there is no down migration.
//
// Both collections have nil API rules: only the server reads or writes them. A lock row is one per item (unique
// index), so taking a lock is an upsert guarded by the index. `sessionVersion` and `sessionStart` remember the
// version row the current editing session writes into, so a long session produces one version.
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
		users, err := app.FindCollectionByNameOrId("users")
		if err != nil {
			return err
		}
		if _, err := app.FindCollectionByNameOrId("wopi_locks"); err != nil {
			c := core.NewBaseCollection("wopi_locks")
			c.Fields.Add(
				&core.AutodateField{Name: "created", OnCreate: true},
				&core.RelationField{Name: "item", CollectionId: items.Id, Required: true, MaxSelect: 1, CascadeDelete: true},
				&core.TextField{Name: "lock", Required: true, Max: 1024},
				&core.RelationField{Name: "owner", CollectionId: users.Id, Required: true, MaxSelect: 1, CascadeDelete: true},
				&core.DateField{Name: "expires"},
				&core.TextField{Name: "sessionVersion", Max: 15},
				&core.DateField{Name: "sessionStart"},
			)
			c.AddIndex("idx_wopi_locks_item", true, "item", "")
			if err := app.Save(c); err != nil {
				return err
			}
		}
		if _, err := app.FindCollectionByNameOrId("wopi_sessions"); err != nil {
			c := core.NewBaseCollection("wopi_sessions")
			c.Fields.Add(
				&core.RelationField{Name: "item", CollectionId: items.Id, Required: true, MaxSelect: 1, CascadeDelete: true},
				&core.RelationField{Name: "user", CollectionId: users.Id, Required: true, MaxSelect: 1, CascadeDelete: true},
				&core.DateField{Name: "ping"},
			)
			c.AddIndex("idx_wopi_sessions_item_user", true, "item, user", "")
			return app.Save(c)
		}
		return nil
	}, nil)
}
