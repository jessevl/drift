// @file storage.go
// @description GET /api/workspaces/{id}/storage: used space and quota, a breakdown by kind of item, what the trash holds, what is being cleared, the largest files, and the version retention in effect.
// Used by: routes.go (RegisterRoutes). Contracts are documented in docs/api/versions.md.
//
// `used` is the workspace's storageUsed counter: every distinct blob once, including old versions and trash. The
// breakdown adds up the current size of live items, so it is smaller whenever old versions or trash take space, and
// files with the same content count once in `used` but each time in the breakdown.
package uploads

import (
	"net/http"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/doclog"
	"drift/internal/versions"
	"drift/internal/workspaces"
)

// largestCount is how many files the storage report lists.
const largestCount = 10

// kindSQL buckets an item into the kinds the report shows. Native items (pages, task lists, whiteboards) are their own
// kind; files are grouped by their MIME type.
const kindSQL = `CASE
	WHEN type != 'file' THEN 'native'
	WHEN mime LIKE 'image/%' THEN 'images'
	WHEN mime LIKE 'video/%' THEN 'video'
	WHEN mime LIKE 'audio/%' THEN 'audio'
	WHEN mime = 'application/pdf' OR mime LIKE 'text/%' OR mime LIKE 'application/vnd.openxmlformats%' OR mime LIKE 'application/vnd.oasis%'
		OR mime LIKE 'application/msword%' OR mime LIKE 'application/vnd.ms-%' OR mime IN ('application/json', 'application/rtf', 'application/epub+zip') THEN 'documents'
	WHEN mime LIKE 'application/%zip%' OR mime LIKE 'application/%gzip%' OR mime LIKE 'application/x-7z%' OR mime LIKE 'application/%rar%'
		OR mime LIKE 'application/x-tar%' OR mime LIKE 'application/x-xz%' OR mime LIKE 'application/x-bzip%' THEN 'archives'
	ELSE 'other' END`

// KindBytes is one row of the breakdown.
type KindBytes struct {
	Kind  string `db:"kind" json:"kind"`
	Count int64  `db:"count" json:"count"`
	Bytes int64  `db:"bytes" json:"bytes"`
}

// LargestFile is one of the biggest files, for "Show in drive".
type LargestFile struct {
	ID     string `db:"id" json:"id"`
	Name   string `db:"name" json:"name"`
	Size   int64  `db:"size" json:"size"`
	Mime   string `db:"mime" json:"mime"`
	Parent string `db:"parent" json:"parent"`
}

// StorageReport is the response of the storage endpoint.
type StorageReport struct {
	Used      int64       `json:"used"`
	Quota     int64       `json:"quota"` // 0 means unlimited
	Breakdown []KindBytes `json:"breakdown"`
	Trash     KindBytes   `json:"trash"`
	// Clearing is what nothing uses any more but still counts in Used, until garbage collection removes it.
	Clearing KindBytes `json:"clearing"`
	// PageHistory is the page snapshots (their gzip blobs), a slice of its own: not items, so not in the breakdown.
	PageHistory KindBytes       `json:"pageHistory"`
	Largest     []LargestFile   `json:"largest"`
	Retention   versions.Policy `json:"retention"`
}

// Storage builds the report of a workspace.
func (s *Service) Storage(workspace string) (StorageReport, error) {
	rep := StorageReport{Breakdown: []KindBytes{}, Largest: []LargestFile{}}
	var ws struct {
		Used     int64  `db:"storageUsed"`
		Settings string `db:"settings"`
	}
	if err := s.App.DB().NewQuery("SELECT COALESCE(storageUsed, 0) AS storageUsed, COALESCE(settings, '') AS settings FROM workspaces WHERE id = {:id}").
		Bind(dbx.Params{"id": workspace}).One(&ws); err != nil {
		return rep, err
	}
	rep.Used, rep.Retention = ws.Used, versions.PolicyOf(ws.Settings)
	limit, err := s.Limit(workspace)
	if err != nil {
		return rep, err
	}
	rep.Quota = limit

	// One pass over the workspace's files gives the breakdown and the trash: nothing indexes trashed rows alone (a
	// partial index over them cost every soft-delete one write per row), and this report already reads every file.
	var kinds []KindBytes
	if err := s.App.DB().NewQuery(`SELECT CASE WHEN deleted != '' THEN 'trash' ELSE ` + kindSQL + ` END AS kind, COUNT(*) AS count, COALESCE(SUM(size), 0) AS bytes FROM items
		WHERE workspace = {:ws} AND type != 'folder' AND (deleted != '' OR hidden = 0) GROUP BY kind ORDER BY bytes DESC`).
		Bind(dbx.Params{"ws": workspace}).All(&kinds); err != nil {
		return rep, err
	}
	rep.Trash.Kind = "trash"
	for _, k := range kinds {
		if k.Kind == "trash" {
			rep.Trash = k
		} else {
			rep.Breakdown = append(rep.Breakdown, k)
		}
	}
	rep.PageHistory.Kind = "pageHistory"
	if err := s.App.DB().NewQuery(`SELECT COUNT(*) AS count, COALESCE(SUM(size), 0) AS bytes FROM blobs WHERE workspace = {:ws} AND mime = {:mime}`).
		Bind(dbx.Params{"ws": workspace, "mime": doclog.Mime}).One(&rep.PageHistory); err != nil {
		return rep, err
	}
	rep.PageHistory.Kind = "pageHistory"
	if err := s.App.DB().NewQuery(`SELECT COUNT(*) AS count, COALESCE(SUM(size), 0) AS bytes FROM blobs WHERE workspace = {:ws} AND refCount = 0 AND size > 0`).
		Bind(dbx.Params{"ws": workspace}).One(&rep.Clearing); err != nil {
		return rep, err
	}
	rep.Clearing.Kind = "clearing"
	if err := s.App.DB().NewQuery(`SELECT id, name, size, COALESCE(mime, '') AS mime, parent FROM items
		WHERE workspace = {:ws} AND type = 'file' AND deleted = '' AND hidden = 0 ORDER BY size DESC LIMIT {:n}`).
		Bind(dbx.Params{"ws": workspace, "n": largestCount}).All(&rep.Largest); err != nil {
		return rep, err
	}
	return rep, nil
}

func (s *Server) storage(e *core.RequestEvent) error {
	id := e.Request.PathValue("id")
	if _, err := workspaces.RequireMember(e, id, workspaces.RoleMember); err != nil {
		return err
	}
	rep, err := s.svc.Storage(id)
	if err != nil {
		return e.InternalServerError("Failed to read the storage report", err)
	}
	return e.JSON(http.StatusOK, rep)
}
