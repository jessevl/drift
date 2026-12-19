// @file 023c_albums.go
// @description Migration 023c: the `album` item type and the server-only `album_items` collection that holds the photos of manual albums.
// Used by: internal/albums. Idempotent; there is no down migration.
//
// `album_items` has no access rules: it is written through the album endpoints only and read through the album endpoint,
// never listed, synced or sent in realtime payloads (an album can hold 100,000 photos). Both relations cascade, so
// deleting an album or purging a photo removes its rows; trashing a photo keeps them (the photo drops out of the album
// view while it is in the trash and returns on restore).
package migrations

import (
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	m "ganigeorgiev.com/pocketbase/pocketbase/migrations"
)

func init() {
	m.Register(RunAlbums, nil)
}

// RunAlbums applies migration 023c; it is idempotent (the test runs it twice).
func RunAlbums(app core.App) error {
	if err := addItemSelectValues(app, "album"); err != nil {
		return err
	}
	if _, err := app.FindCollectionByNameOrId("album_items"); err == nil {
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
	users, err := app.FindCollectionByNameOrId("users")
	if err != nil {
		return err
	}
	c := core.NewBaseCollection("album_items")
	c.Fields.Add(
		&core.AutodateField{Name: "created", OnCreate: true},
		&core.RelationField{Name: "workspace", CollectionId: workspaces.Id, Required: true, MaxSelect: 1, CascadeDelete: true},
		&core.RelationField{Name: "album", CollectionId: items.Id, Required: true, MaxSelect: 1, CascadeDelete: true},
		&core.RelationField{Name: "item", CollectionId: items.Id, Required: true, MaxSelect: 1, CascadeDelete: true},
		&core.NumberField{Name: "order"},
		&core.RelationField{Name: "addedBy", CollectionId: users.Id, MaxSelect: 1},
	)
	c.AddIndex("idx_album_items_unique", true, "album, item", "")
	c.AddIndex("idx_album_items_order", false, "album, `order`, item", "")
	c.AddIndex("idx_album_items_item", false, "workspace, item", "")
	return app.Save(c)
}
