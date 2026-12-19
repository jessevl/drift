// @file 030a_last_edited_by.go
// @description Migration 030a: `items.lastEditedBy`, the user who last changed an item's content or name, with a backfill from the activity log.
// Used by: the item hooks, the upload, base and task write paths, the listings. Idempotent; there is no down migration.
//
// `updatedBy` also moves for deletes and thumbnail writes, so it cannot answer "edited by". The column is written by
// the server only. The backfill takes the actor of the latest created, uploaded, renamed, edited or versioned row of each item;
// items without such a row keep an empty value and show no editor.
package migrations

import (
	"fmt"

	"ganigeorgiev.com/pocketbase/pocketbase/core"

	m "ganigeorgiev.com/pocketbase/pocketbase/migrations"
)

func init() {
	m.Register(RunLastEditedBy, nil)
}

// RunLastEditedBy applies migration 030a; it is idempotent (the test runs it twice).
func RunLastEditedBy(app core.App) error {
	items, err := app.FindCollectionByNameOrId("items")
	if err != nil {
		return err
	}
	if items.Fields.GetByName("lastEditedBy") != nil {
		return nil
	}
	users, err := app.FindCollectionByNameOrId("users")
	if err != nil {
		return err
	}
	items.Fields.Add(&core.RelationField{Name: "lastEditedBy", CollectionId: users.Id, MaxSelect: 1})
	if err := app.Save(items); err != nil {
		return fmt.Errorf("add items.lastEditedBy: %w", err)
	}
	// The latest row per item wins; rowid breaks ties between rows written in the same millisecond.
	_, err = app.DB().NewQuery(`UPDATE items SET lastEditedBy = (
			SELECT a.actor FROM activity a
			WHERE a.item = items.id AND a.actor != '' AND a.action IN ('created', 'renamed', 'edited', 'versioned', 'uploaded')
			ORDER BY a.created DESC, a.rowid DESC LIMIT 1)
		WHERE EXISTS (SELECT 1 FROM activity a WHERE a.item = items.id AND a.actor != '' AND a.action IN ('created', 'renamed', 'edited', 'versioned', 'uploaded'))`).Execute()
	if err != nil {
		return fmt.Errorf("backfill items.lastEditedBy: %w", err)
	}
	return nil
}
