// @file 017_media_screens.go
// @description Migration 017: the partial index `idx_items_screens` behind the Photos Screenshots filter (images whose `meta.screenshot` is 1).
// Used by: the migration runner, internal/items (ListMedia). Idempotent; there is no down migration.
//
// The condition is repeated verbatim by the query, as it is for `idx_items_media`; `id` is the last column so a page
// is read straight off the index in either direction with no sort.
package migrations

import (
	"strings"

	"ganigeorgiev.com/pocketbase/pocketbase/core"

	m "ganigeorgiev.com/pocketbase/pocketbase/migrations"
)

func init() {
	m.Register(RunMediaScreens, nil)
}

// RunMediaScreens applies migration 017; it is idempotent (the test runs it twice).
func RunMediaScreens(app core.App) error {
	c, err := app.FindCollectionByNameOrId("items")
	if err != nil {
		return err
	}
	if strings.Contains(c.GetIndex("idx_items_screens"), "screens") {
		return nil
	}
	c.AddIndex("idx_items_screens", false, "workspace, takenAt, id",
		"type = 'file' AND mime LIKE 'image/%' AND deleted = '' AND json_extract(meta, '$.screenshot') = 1")
	return app.Save(c)
}
