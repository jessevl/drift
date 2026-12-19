// @file album_zip.go
// @description POST /api/albums/{id}/download: streams the live photos of a manual album as one zip named after the album, through the same streaming writer as the selection download (nothing is staged on disk).
// Used by: download.go (RegisterRoutes).
//
// The members are listed straight from `album_items` in album order (one query, no id list in the request, so an
// album of tens of thousands of photos needs no 5,000-id limit), and every photo is a top-level file of the archive;
// names that clash get " (2)" style suffixes. Memory stays flat while the archive is written: files are copied in batches
// and never held whole. The plan keeps one small row per photo (about 150 bytes), which is the only thing that grows.
// A smart album has no stored members and is refused.
package export

import (
	"database/sql"
	"errors"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"

	"drift/internal/albumdoc"
	"drift/internal/types"
	"drift/internal/workspaces"
)

func albumDownload(e *core.RequestEvent, blobs Blobs) error {
	var album struct {
		ID        string `db:"id"`
		Workspace string `db:"workspace"`
		Name      string `db:"name"`
		Doc       string `db:"doc"`
	}
	err := e.App.DB().NewQuery("SELECT id, workspace, name, COALESCE(CAST(doc AS TEXT), '') AS doc FROM items WHERE id = {:id} AND type = 'album' AND deleted = ''").
		Bind(dbx.Params{"id": e.Request.PathValue("id")}).One(&album)
	if errors.Is(err, sql.ErrNoRows) {
		return router.NewNotFoundError("Album not found", nil)
	}
	if err != nil {
		return err
	}
	if _, err := workspaces.RequireMember(e, album.Workspace, workspaces.RoleMember); err != nil {
		return err
	}
	if doc, err := albumdoc.Parse([]byte(album.Doc)); err != nil || doc.Kind != albumdoc.KindManual {
		return router.NewBadRequestError("Only an album you filled by hand can be downloaded", nil)
	}
	var roots []zipRoot
	err = e.App.DB().NewQuery("SELECT i.id AS id, i.workspace AS workspace, i.parent AS parent, i.type AS type, i.name AS name, i.path AS path, i.`index` AS `index`" + `
		FROM album_items a JOIN items i ON i.id = a.item
		WHERE a.album = {:album} AND i.deleted = '' AND i.type = 'file' ORDER BY a.` + "`order`" + `, i.id`).
		Bind(dbx.Params{"album": album.ID}).All(&roots)
	if err != nil {
		return err
	}
	if len(roots) == 0 {
		return router.NewBadRequestError("The album has no photos to download", nil)
	}
	return streamZipNamed(e, blobs, roots, SanitizeFilename(types.DisplayName(album.Name))+".zip")
}
