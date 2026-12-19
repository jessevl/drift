// @file change.go
// @description The "changed since the last write" signal: a short mark per workspace, computed from counts and newest timestamps, and stored in the index file's header.
// Used by: write.go.
//
// A write to every request would be the wrong price for a backup aid, so the mark is read from what the database
// already keeps. Per workspace: the number of live items and the newest `updated` among them, the number of trashed
// subtrees and the newest `deleted`, the number of file versions and the newest one, and the workspace's own name and
// `updated`. Every change the index shows moves one of these: an upload or a new version adds a row, a rename or a
// move sets `updated`, a trash or a restore changes the live count and the trashed subtrees, a pruned version lowers
// the version count. They are answered from indexes of the workspace without reading table rows, so the cost follows
// the item count, not the size of the files.
package index

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"

	"ganigeorgiev.com/pocketbase/dbx"
)

// The queries of the mark. Live items are counted from idx_items_updated (partial on deleted = ”, covering), the
// trash from idx_items_trash_roots (one row per trashed subtree), versions from the workspace's files and
// idx_file_versions_item. None reads a table row.
const (
	queryLiveCounts   = "SELECT COUNT(*) AS n, COALESCE(MAX(updated), '') AS updated FROM items WHERE workspace = {:ws} AND deleted = ''"
	queryTrashCounts  = "SELECT COUNT(*) AS n, COALESCE(MAX(deleted), '') AS deleted FROM items WHERE workspace = {:ws} AND deleted != '' AND deletedRoot = id"
	queryVersionCount = "SELECT COUNT(*) AS n, COALESCE(MAX(v.created), '') AS created FROM items i JOIN file_versions v ON v.item = i.id WHERE i.workspace = {:ws} AND i.type = 'file'"
)

// Workspace is a workspace as the index sees it.
type Workspace struct {
	ID   string `db:"id"`
	Name string `db:"name"`
	Mark string `db:"-"`
}

// Workspaces lists the workspaces with their change marks.
func Workspaces(ctx context.Context, db dbx.Builder) ([]Workspace, error) {
	var rows []struct {
		ID      string `db:"id"`
		Name    string `db:"name"`
		Updated string `db:"updated"`
	}
	if err := db.NewQuery("SELECT id, name, updated FROM workspaces ORDER BY id").WithContext(ctx).All(&rows); err != nil {
		return nil, fmt.Errorf("list workspaces: %w", err)
	}
	out := make([]Workspace, 0, len(rows))
	for _, r := range rows {
		var live struct {
			N       int64  `db:"n"`
			Updated string `db:"updated"`
		}
		if err := db.NewQuery(queryLiveCounts).Bind(dbx.Params{"ws": r.ID}).WithContext(ctx).One(&live); err != nil {
			return nil, fmt.Errorf("count items of %s: %w", r.ID, err)
		}
		var trash struct {
			N       int64  `db:"n"`
			Deleted string `db:"deleted"`
		}
		if err := db.NewQuery(queryTrashCounts).Bind(dbx.Params{"ws": r.ID}).WithContext(ctx).One(&trash); err != nil {
			return nil, fmt.Errorf("count the trash of %s: %w", r.ID, err)
		}
		var versions struct {
			N       int64  `db:"n"`
			Created string `db:"created"`
		}
		if err := db.NewQuery(queryVersionCount).
			Bind(dbx.Params{"ws": r.ID}).WithContext(ctx).One(&versions); err != nil {
			return nil, fmt.Errorf("count versions of %s: %w", r.ID, err)
		}
		sum := sha256.Sum256([]byte(fmt.Sprintf("v%d|%s|%s|%s|%d|%s|%d|%s|%d|%s", Version, r.ID, r.Name, r.Updated,
			live.N, live.Updated, trash.N, trash.Deleted, versions.N, versions.Created)))
		out = append(out, Workspace{ID: r.ID, Name: r.Name, Mark: hex.EncodeToString(sum[:12])})
	}
	return out, nil
}
