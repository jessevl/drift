// @file plan.go
// @description Where a restored file would go: the folders that exist, the ones to make, the free name (" (2)" when a different file has the original one) and whether the same content is already there. Shared by plan (read only) and apply (inside its transaction).
// Used by: routes.go, apply.go. Contract: docs/api/suite-restore.md.
package suiterestore

import (
	"database/sql"
	"errors"
	"fmt"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/items"
	"drift/internal/namekey"
	"drift/internal/types"
)

// maxSuffix is how many " (n)" names are tried before a row is refused.
const maxSuffix = 100

// OccupantQuery finds the live item that uses a name in a folder and the hash of its current content. It seeks
// idx_items_namekey (parent, nameKey, workspace) and reaches the version and blob by primary key.
const OccupantQuery = "SELECT i.id AS id, i.type AS type, i.`index` AS idx, COALESCE(b.sha256, '') AS sha " +
	"FROM items i LEFT JOIN file_versions v ON v.id = i.currentVersion LEFT JOIN blobs b ON b.id = v.blob " +
	"WHERE i.workspace = {:ws} AND i.parent = {:parent} AND i.nameKey = {:key} AND i.deleted = '' LIMIT 1"

type occupant struct {
	ID   string `db:"id"`
	Type string `db:"type"`
	Idx  string `db:"idx"`
	SHA  string `db:"sha"`
}

// find returns the live item with the name in the folder, or nil.
func find(app core.App, ws, parent, name string) (*occupant, error) {
	var o occupant
	err := app.DB().NewQuery(OccupantQuery).Bind(dbx.Params{"ws": ws, "parent": parent, "key": namekey.Key(name)}).One(&o)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("look up %q in %s: %w", name, parent, err)
	}
	return &o, nil
}

// located is where one row would go.
type located struct {
	parent  string   // the deepest existing folder on the path ("" is the workspace root)
	missing []string // folder names to make below parent, outermost first
	name    string   // the file name it gets, or the existing file's name when same
	same    bool     // the same content is already there under name
	reason  string   // set: the row cannot be restored
}

// locate decides, from what is in the workspace now, where the file goes.
func locate(app core.App, ws string, p parsed) (located, error) {
	l := located{}
	for i, seg := range p.folders {
		o, err := find(app, ws, l.parent, seg)
		if err != nil {
			return l, err
		}
		if o == nil {
			l.missing = p.folders[i:]
			break
		}
		if o.Type != types.TypeFolder {
			l.reason = fmt.Sprintf("A file called \"%s\" is where the folder of this path would go.", shown(seg))
			return l, nil
		}
		if o.Idx != "" {
			l.reason = fmt.Sprintf("\"%s\" is a page folder now; files cannot be restored into it.", shown(seg))
			return l, nil
		}
		l.parent = o.ID
	}
	if len(l.missing) > 0 {
		l.name = p.name
		return l, nil
	}
	for n := 1; n <= maxSuffix; n++ {
		name := types.SuffixFor(types.TypeFile, p.name, n)
		o, err := find(app, ws, l.parent, name)
		if err != nil {
			return l, err
		}
		if o == nil {
			l.name = name
			return l, nil
		}
		if o.Type == types.TypeFile && o.SHA == p.sha {
			l.name, l.same = name, true
			return l, nil
		}
	}
	l.reason = "Too many different files already have this name in that folder."
	return l, nil
}

// as is the path the file gets, folders and name.
func (l located) as(p parsed) string {
	path := ""
	for _, f := range p.folders {
		path += f + "/"
	}
	return path + l.name
}

// ensureFolders makes the missing folders below the existing parent and returns the folder the file goes into. The
// names are free (locate found nothing under them), so no " (2)" suffix applies.
func ensureFolders(tx core.App, actor, ws string, l located) (string, error) {
	parent := l.parent
	for _, name := range l.missing {
		id, _, err := items.CreateFolder(tx, actor, ws, parent, name)
		if err != nil {
			return "", err
		}
		parent = id
	}
	return parent, nil
}
