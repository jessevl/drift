// @file listing_touch.go
// @description Tells cached listings that background work changed a listed field of the files holding a blob (a thumbnail arrived, dates were extracted).
// Used by: the thumbnail and extraction jobs, through internal/server.
//
// These jobs write with SQL and leave `updated` alone (a thumbnail must not reorder a list sorted by modification time), so
// neither the listing validator nor the folder's realtime topic would notice. The folder gets a listing epoch bump
// (a revalidating client then sees a new ETag) and a debounced `folders/<id>` event (an open client revalidates).
package items

import (
	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/realtime"
)

// BlobItemsChanged marks the folders of the live files whose current version is the blob as changed.
func BlobItemsChanged(app core.App, sha string) {
	var rows []struct {
		Workspace string `db:"workspace"`
		Parent    string `db:"parent"`
	}
	err := app.DB().NewQuery(`SELECT DISTINCT i.workspace AS workspace, i.parent AS parent
		FROM blobs b JOIN file_versions v ON v.blob = b.id JOIN items i ON i.id = v.item AND i.currentVersion = v.id
		WHERE b.sha256 = {:sha} AND i.deleted = ''`).Bind(dbx.Params{"sha": sha}).All(&rows)
	if err != nil {
		app.Logger().Warn("listing touch failed", "sha", sha, "error", err)
		return
	}
	byWorkspace := map[string][]string{}
	for _, r := range rows {
		byWorkspace[r.Workspace] = append(byWorkspace[r.Workspace], r.Parent)
	}
	for ws, parents := range byWorkspace {
		TouchListings(ws, parents...)
		realtime.NotifyFolders(app, ws, parents...) // no structure signal: nothing moved
	}
}
