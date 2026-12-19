// @file scan.go
// @description Reads the rows of one workspace's index from the database: folders, files, native items, trashed files and older versions.
// Used by: write.go (the index files) and internal/restore (trashed files of `drift tree --trash`).
//
// Folders are loaded once (they are few, and every path is made from them); files and versions are streamed with
// indexed queries (idx_items_type for live files, versions and native items, idx_items_trash for the trash), so memory
// does not grow with the number of files. Paths are the names WebDAV shows: a page folder is one `.dpages` entry and
// nothing inside it is listed.
package index

import (
	"context"
	"fmt"
	"strings"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/blobs"
	"drift/internal/types"
)

// dbTimeLayout is how PocketBase stores timestamps.
const dbTimeLayout = "2006-01-02 15:04:05.000Z"

// nativeTypes are the item types whose content is in the database. The index test compares this list with the type
// registry, so a new native type cannot be forgotten.
var nativeTypes = []string{types.TypePage, types.TypeTasks, types.TypeWhiteboard, types.TypeBase, types.TypeSmart, types.TypeAlbum}

// maxDepth stops a folder cycle (which the data rules forbid) from looping.
const maxDepth = 2000

// The queries, as constants so the query-plan test explains exactly what runs. Each seeks the workspace (and the type)
// in idx_items_type_mime; versions and blobs are reached by their ids. Live files and the trash come from one pass over
// the workspace's files, because no index leads with a workspace and the trashed state.
const (
	queryFolders = "SELECT id, parent, name, updated, deleted, `index` AS idx, hidden FROM items WHERE workspace = {:ws} AND type = 'folder'"

	fileSelect = "SELECT i.id, i.name, i.parent, COALESCE(i.size, 0) AS size, i.updated, i.deleted, i.hidden, COALESCE(b.sha256, '') AS sha, '' AS vtime, '' AS vlabel " +
		"FROM items i LEFT JOIN file_versions v ON v.id = i.currentVersion LEFT JOIN blobs b ON b.id = v.blob "

	queryFiles = fileSelect + "WHERE i.workspace = {:ws} AND i.type = 'file'"

	queryVersions = "SELECT i.id, i.name, i.parent, COALESCE(v.size, 0) AS size, i.updated, i.deleted, i.hidden, b.sha256 AS sha, v.created AS vtime, COALESCE(v.label, '') AS vlabel " +
		"FROM items i JOIN file_versions v ON v.item = i.id AND v.id != i.currentVersion JOIN blobs b ON b.id = v.blob " +
		"WHERE i.workspace = {:ws} AND i.type = 'file' AND (i.deleted = '' OR i.hidden = 0)"
)

// queryNative lists the live native items; the types are bound, so the planner seeks idx_items_type once per type.
func queryNative() (string, dbx.Params) {
	marks, params := make([]string, len(nativeTypes)), dbx.Params{}
	for i, nt := range nativeTypes {
		marks[i] = fmt.Sprintf("{:t%d}", i)
		params[fmt.Sprintf("t%d", i)] = nt
	}
	return fileSelect + "WHERE i.workspace = {:ws} AND i.type IN (" + strings.Join(marks, ",") + ") AND i.deleted = ''", params
}

type folderRow struct {
	ID      string `db:"id"`
	Parent  string `db:"parent"`
	Name    string `db:"name"`
	Updated string `db:"updated"`
	Deleted string `db:"deleted"`
	Idx     string `db:"idx"`
	Hidden  bool   `db:"hidden"`
}

// tree resolves folder ids to paths.
type tree struct {
	folders map[string]*folderRow
	paths   map[string]string
	inPage  map[string]bool
}

func (t *tree) dir(id string, depth int) string {
	if id == "" || depth > maxDepth {
		return ""
	}
	if p, ok := t.paths[id]; ok {
		return p
	}
	f, ok := t.folders[id]
	if !ok {
		return "" // the parent is gone: the item shows at the top, as in the export
	}
	p := f.Name
	if parent := t.dir(f.Parent, depth+1); parent != "" {
		p = parent + "/" + f.Name
	}
	t.paths[id] = p
	return p
}

// insidePage reports whether the folder is a page folder or lies inside one.
func (t *tree) insidePage(id string, depth int) bool {
	if id == "" || depth > maxDepth {
		return false
	}
	if v, ok := t.inPage[id]; ok {
		return v
	}
	f, ok := t.folders[id]
	if !ok {
		return false
	}
	v := f.Idx != "" || t.insidePage(f.Parent, depth+1)
	t.inPage[id] = v
	return v
}

// path is the path of an item called name in the folder parent.
func (t *tree) path(parent, name string) string {
	if d := t.dir(parent, 0); d != "" {
		return d + "/" + name
	}
	return name
}

func loadTree(ctx context.Context, db dbx.Builder, workspace string) (*tree, error) {
	rows, err := db.NewQuery(queryFolders).
		Bind(dbx.Params{"ws": workspace}).WithContext(ctx).Rows()
	if err != nil {
		return nil, fmt.Errorf("list folders: %w", err)
	}
	defer rows.Close()
	t := &tree{folders: map[string]*folderRow{}, paths: map[string]string{}, inPage: map[string]bool{}}
	for rows.Next() {
		f := new(folderRow)
		if err := rows.ScanStruct(f); err != nil {
			return nil, err
		}
		t.folders[f.ID] = f
	}
	return t, rows.Err()
}

type itemRow struct {
	ID      string `db:"id"`
	Name    string `db:"name"`
	Parent  string `db:"parent"`
	Size    int64  `db:"size"`
	Updated string `db:"updated"`
	Deleted string `db:"deleted"`
	Hidden  bool   `db:"hidden"`
	SHA     string `db:"sha"`
	VTime   string `db:"vtime"`
	VLabel  string `db:"vlabel"`
}

// DBTime reads a timestamp as PocketBase stores it (RFC 3339 is accepted too). An unreadable one is the zero time.
func DBTime(s string) time.Time {
	if t, err := time.Parse(dbTimeLayout, s); err == nil {
		return t.UTC()
	}
	if t, err := time.Parse(time.RFC3339, s); err == nil {
		return t.UTC()
	}
	return time.Time{}
}

func blobPath(sha string) string {
	if !blobs.SHAPattern.MatchString(sha) {
		return ""
	}
	return blobs.Key(sha)
}

// Scan calls emit for every row of the workspace's index, in no particular order.
func Scan(ctx context.Context, db dbx.Builder, workspace string, emit func(Entry) error) error {
	t, err := loadTree(ctx, db, workspace)
	if err != nil {
		return err
	}
	// Live folders. A page folder is one native entry, and nothing below it is listed.
	for _, f := range t.folders {
		if f.Deleted != "" || t.insidePage(f.Parent, 0) {
			continue
		}
		e := Entry{State: StateLive, Kind: KindDir, Path: t.path(f.Parent, f.Name), Modified: DBTime(f.Updated)}
		if f.Idx != "" {
			e.Kind, e.Path = KindNative, e.Path+types.PageFolderExtension()
		}
		if err := emit(e); err != nil {
			return err
		}
	}

	n := 0
	each := func(query string, params dbx.Params, fn func(*itemRow) error) error {
		params["ws"] = workspace
		rows, err := db.NewQuery(query).Bind(params).WithContext(ctx).Rows()
		if err != nil {
			return err
		}
		defer rows.Close()
		for rows.Next() {
			var r itemRow
			if err := rows.ScanStruct(&r); err != nil {
				return err
			}
			if n++; n%1024 == 0 {
				if err := ctx.Err(); err != nil {
					return err
				}
			}
			if err := fn(&r); err != nil {
				return err
			}
		}
		return rows.Err()
	}

	// Live files, and the trash: a trashed file that is hidden is a copy still being staged, not trash.
	err = each(queryFiles, dbx.Params{}, func(r *itemRow) error {
		if t.insidePage(r.Parent, 0) {
			return nil
		}
		e := Entry{State: StateLive, Kind: KindFile, Path: t.path(r.Parent, r.Name), Blob: blobPath(r.SHA), Size: r.Size, Modified: DBTime(r.Updated)}
		if r.Deleted != "" {
			if r.Hidden {
				return nil
			}
			e.State, e.Note = StateTrash, DBTime(r.Deleted).Format(time.RFC3339)
		}
		return emit(e)
	})
	if err != nil {
		return fmt.Errorf("list files: %w", err)
	}

	// Native items.
	nativeQuery, params := queryNative()
	err = each(nativeQuery, params, func(r *itemRow) error {
		if t.insidePage(r.Parent, 0) {
			return nil
		}
		return emit(Entry{State: StateLive, Kind: KindNative, Path: t.path(r.Parent, r.Name), Size: r.Size, Modified: DBTime(r.Updated)})
	})
	if err != nil {
		return fmt.Errorf("list native items: %w", err)
	}

	// Older versions of live and trashed files.
	err = each(queryVersions, dbx.Params{}, func(r *itemRow) error {
		if t.insidePage(r.Parent, 0) {
			return nil
		}
		when := DBTime(r.VTime)
		note := when.Format(time.RFC3339)
		if r.VLabel != "" {
			note += " " + r.VLabel
		}
		return emit(Entry{State: StateVersion, Kind: KindFile, Path: t.path(r.Parent, r.Name), Blob: blobPath(r.SHA), Size: r.Size, Modified: when, Note: note})
	})
	if err != nil {
		return fmt.Errorf("list versions: %w", err)
	}
	return nil
}
