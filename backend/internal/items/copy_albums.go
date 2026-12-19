// @file copy_albums.go
// @description Copying an album copies its photo list: one `INSERT ... SELECT` per album, so a 100,000-photo album is one statement.
// Used by: copy.go (copyTree).
package items

import (
	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

// copyAlbumItems gives each copied album its own album_items rows (the photos are referenced, never copied).
func copyAlbumItems(tx core.App, albums map[string]string, actor, stamp string) error {
	for src, dst := range albums {
		_, err := tx.DB().NewQuery(`INSERT INTO album_items (id, created, workspace, album, item, "order", addedBy)
			SELECT substr(lower(hex(randomblob(8))), 1, 15), {:stamp}, workspace, {:dst}, item, "order", {:actor}
			FROM album_items WHERE album = {:src}`).
			Bind(dbx.Params{"stamp": stamp, "dst": dst, "actor": actor, "src": src}).Execute()
		if err != nil {
			return err
		}
	}
	return nil
}
