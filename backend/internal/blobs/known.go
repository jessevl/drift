// @file known.go
// @description POST /api/workspaces/{id}/known: which of the given SHA-256 hashes are the current version of at least one item (trashed ones included) of the workspace. A backup client asks before it uploads.
// Used by: routes.go. Contract: docs/api/blobs.md.
//
// Blobs are stored per workspace (unique on workspace + sha256), so the lookup starts from the workspace's own blob
// rows: the same bytes in another workspace are never seen, and the answer holds hashes only, never names or ids.
package blobs

import (
	"fmt"
	"net/http"
	"strings"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/workspaces"
)

// MaxKnownBatch bounds the hashes of one known-hashes request.
const MaxKnownBatch = 1000

// knownQuery selects, from the given hashes, the ones that are the current version of an item of the workspace. It
// walks idx_blobs_workspace_sha, idx_file_versions_blob and the items primary key. Trashed items count (a photo in the
// trash is not uploaded again); a purged item has no version row, so its blob no longer matches.
func knownQuery(n int) (string, dbx.Params) {
	holders := make([]string, n)
	for i := range holders {
		holders[i] = fmt.Sprintf("{:h%d}", i)
	}
	q := `SELECT b.sha256 FROM blobs b WHERE b.workspace = {:ws} AND b.sha256 IN (` + strings.Join(holders, ",") + `)
		AND EXISTS (SELECT 1 FROM file_versions v JOIN items i ON i.id = v.item AND i.currentVersion = v.id
			WHERE v.blob = b.id AND i.workspace = b.workspace)`
	return q, dbx.Params{}
}

func (s *Store) known(e *core.RequestEvent) error {
	ws := e.Request.PathValue("id")
	if _, err := workspaces.RequireMember(e, ws, workspaces.RoleMember); err != nil {
		return err
	}
	var body struct {
		Hashes []string `json:"hashes"`
	}
	if err := e.BindBody(&body); err != nil || body.Hashes == nil {
		return e.BadRequestError(`Send {"hashes": ["<sha256 hex>", ...]}`, nil)
	}
	if len(body.Hashes) > MaxKnownBatch {
		return e.BadRequestError(fmt.Sprintf("At most %d hashes per request", MaxKnownBatch), nil)
	}
	seen := make(map[string]bool, len(body.Hashes))
	unique := make([]string, 0, len(body.Hashes))
	for _, h := range body.Hashes {
		if !SHAPattern.MatchString(h) {
			return e.BadRequestError("Every hash must be 64 lowercase hex characters", nil)
		}
		if !seen[h] {
			seen[h] = true
			unique = append(unique, h)
		}
	}
	var known []string
	if len(unique) > 0 {
		q, params := knownQuery(len(unique))
		params["ws"] = ws
		for i, h := range unique {
			params[fmt.Sprintf("h%d", i)] = h
		}
		if err := e.App.DB().NewQuery(q).Bind(params).Column(&known); err != nil {
			return e.InternalServerError("Failed to look up the hashes", err)
		}
	}
	if known == nil {
		known = []string{}
	}
	return e.JSON(http.StatusOK, map[string]any{"known": known})
}
