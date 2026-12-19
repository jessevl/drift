// @file offline.go
// @description "Available offline": the user's offline marks (GET /api/me/offline) and the files a marked file or folder covers (GET /api/items/{id}/offline-files), which the device downloads into its Cache Storage.
// Used by: internal/server (through RegisterRoutes). Contracts are documented in docs/api/home.md.
//
// The mark is `user_item_state.offline`. A folder covers every file below it, so files added later are found by the
// next listing without any change to the mark. The listing walks the subtree by the `(workspace, path)` index and pages
// by `(path, id)`, so a subtree of any size costs one range scan per page.
package items

import (
	"net/http"
	"strconv"
	"strings"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

const (
	defaultOfflinePage = 200
	maxOfflinePage     = 500
	cursorSeparator    = "|"
)

// offlineItems lists the items the user marked for offline use, by name.
func offlineItems(e *core.RequestEvent) error {
	ws, limit, err := meQuery(e)
	if err != nil {
		return err
	}
	return stateListing(e, `SELECT i.id AS shown, COALESCE(s.lastOpened, '') AS lastOpened`+stateJoin+stateWhere+
		` AND s.offline = 1 ORDER BY i.name COLLATE NOCASE, i.id LIMIT {:limit}`, limit, ws)
}

// OfflineFile is one file a device keeps: the hash names the blob to cache.
type OfflineFile struct {
	ID      string  `db:"id" json:"id"`
	Name    string  `db:"name" json:"name"`
	Path    string  `db:"path" json:"path"`
	Size    float64 `db:"size" json:"size"`
	Mime    string  `db:"mime" json:"mime"`
	Updated string  `db:"updated" json:"updated"`
	SHA     string  `db:"sha" json:"sha"`
}

// offlineFiles lists the live files an item covers: the file itself, or the files below a folder.
func offlineFiles(e *core.RequestEvent) error {
	root, err := memberOfItem(e, e.Request.PathValue("id"))
	if err != nil {
		return err
	}
	if !root.live() {
		return errNotFound("Item not found")
	}
	q := e.Request.URL.Query()
	limit := defaultOfflinePage
	if s := q.Get("limit"); s != "" {
		n, convErr := strconv.Atoi(s)
		if convErr != nil || n < 1 {
			return errInvalid("Invalid limit")
		}
		limit = min(n, maxOfflinePage)
	}
	cursorPath, cursorID, _ := strings.Cut(q.Get("cursor"), cursorSeparator)

	const columns = `SELECT i.id, i.name, i.path, v.size AS size, i.mime, i.updated, b.sha256 AS sha
		FROM items i JOIN file_versions v ON v.id = i.currentVersion JOIN blobs b ON b.id = v.blob`
	var files []OfflineFile
	switch {
	case root.isFolder():
		prefix := root.childPath()
		err = e.App.DB().NewQuery(columns + ` WHERE i.workspace = {:ws} AND i.deleted = '' AND i.hidden = 0 AND i.type = 'file'
			AND i.path >= {:prefix} AND i.path < {:end} AND (i.path > {:cpath} OR (i.path = {:cpath} AND i.id > {:cid}))
			ORDER BY i.path, i.id LIMIT {:limit}`).
			Bind(dbx.Params{"ws": root.Workspace, "prefix": prefix, "end": prefixEnd(prefix), "cpath": cursorPath, "cid": cursorID, "limit": limit + 1}).All(&files)
	case root.Type == "file":
		err = e.App.DB().NewQuery(columns + ` WHERE i.id = {:id} AND i.hidden = 0`).Bind(dbx.Params{"id": root.ID}).All(&files)
	default:
		files = nil
	}
	if err != nil {
		return err
	}
	var next any
	if len(files) > limit {
		files = files[:limit]
		last := files[limit-1]
		next = last.Path + cursorSeparator + last.ID
	}
	if files == nil {
		files = []OfflineFile{}
	}
	return e.JSON(http.StatusOK, map[string]any{"files": files, "nextCursor": next})
}
