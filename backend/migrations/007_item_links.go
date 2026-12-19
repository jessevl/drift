// @file 007_item_links.go
// @description The links index: which items link to or embed which, derived from native documents on every save.
// Used by: internal/items (derived fields), backlinks (side panel) and the embed "Delete file too" check. Idempotent; there is no down migration.
//
// `item_links` holds one row per (source, target): the source is the item whose document links or embeds the target.
// `target` is a plain id, not a relation, so a link to an item that was purged or never synced does not block anything;
// readers filter on live items. Rows go with their source (cascade). Clients never read or write the table: it has no
// access rules, and it is not part of listings or realtime payloads.
package migrations

import (
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	m "ganigeorgiev.com/pocketbase/pocketbase/migrations"
)

func init() {
	m.Register(func(app core.App) error {
		if _, err := app.FindCollectionByNameOrId("item_links"); err == nil {
			return nil
		}
		workspaces, err := app.FindCollectionByNameOrId("workspaces")
		if err != nil {
			return err
		}
		items, err := app.FindCollectionByNameOrId("items")
		if err != nil {
			return err
		}
		c := core.NewBaseCollection("item_links")
		c.Fields.Add(
			&core.RelationField{Name: "workspace", CollectionId: workspaces.Id, Required: true, MaxSelect: 1, CascadeDelete: true},
			&core.RelationField{Name: "source", CollectionId: items.Id, Required: true, MaxSelect: 1, CascadeDelete: true},
			&core.TextField{Name: "target", Required: true, Max: 64},
		)
		c.AddIndex("idx_item_links_unique", true, "source, target", "")
		c.AddIndex("idx_item_links_target", false, "target", "")
		return app.Save(c)
	}, nil)
}
