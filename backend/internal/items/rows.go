// @file rows.go
// @description The slim item row the domain logic works with, loaded by SQL rather than as a PocketBase record.
// Used by: counters, move, copy, trash, page folders.
package items

import (
	"database/sql"
	"errors"
	"strings"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/types"
)

// row holds the columns that decide where an item lives and what it contributes to its ancestors.
type row struct {
	ID           string `db:"id"`
	Workspace    string `db:"workspace"`
	Type         string `db:"type"`
	Parent       string `db:"parent"`
	Name         string `db:"name"`
	Path         string `db:"path"`
	Deleted      string `db:"deleted"`
	DeletedRoot  string `db:"deletedRoot"`
	Index        string `db:"index"`
	System       string `db:"system"`
	Size         int64  `db:"size"`
	NativeCount  int64  `db:"nativeCount"`
	LazyCount    int64  `db:"lazyCount"`
	ChildCount   int64  `db:"childCount"`
	Hidden       bool   `db:"hidden"`
	LastEditedBy string `db:"lastEditedBy"`
}

const rowColumns = "id, workspace, type, parent, name, path, deleted, deletedRoot, `index`, system, size, nativeCount, lazyCount, childCount, hidden, COALESCE(lastEditedBy, '') AS lastEditedBy"

// loadRow returns the item or errNotFound. Trashed items are returned too; check row.live().
func loadRow(db dbx.Builder, id string) (*row, error) {
	var r row
	err := db.NewQuery("SELECT " + rowColumns + " FROM items WHERE id = {:id}").Bind(dbx.Params{"id": id}).One(&r)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, errNotFound("Item not found")
	}
	if err != nil {
		return nil, err
	}
	return &r, nil
}

// loadRows returns the items with the given ids, keyed by id. Missing ids are absent from the map.
func loadRows(db dbx.Builder, ids []string) (map[string]*row, error) {
	out := make(map[string]*row, len(ids))
	if len(ids) == 0 {
		return out, nil
	}
	in, params := inClause("id", ids)
	var rows []row
	if err := db.NewQuery("SELECT " + rowColumns + " FROM items WHERE " + in).Bind(params).All(&rows); err != nil {
		return nil, err
	}
	for i := range rows {
		out[rows[i].ID] = &rows[i]
	}
	return out, nil
}

func (r *row) live() bool        { return r.Deleted == "" }
func (r *row) isFolder() bool    { return r.Type == types.TypeFolder }
func (r *row) isNative() bool    { return types.IsNative(r.Type) }
func (r *row) isSystem() bool    { return r.System != "" }
func (r *row) isTrashRoot() bool { return r.Deleted != "" && r.DeletedRoot == r.ID }

// childPath is the path value of this folder's direct children: ancestors plus the folder itself.
func (r *row) childPath() string { return r.Path + r.ID + "/" }

// rootPath is the path of items directly in the workspace root.
const rootPath = "/"

// ancestorsOf lists the folder ids in a path, outermost first: "/a/b/" -> [a b].
func ancestorsOf(path string) []string {
	trimmed := strings.Trim(path, "/")
	if trimmed == "" {
		return nil
	}
	return strings.Split(trimmed, "/")
}

// prefixEnd is the exclusive upper bound of the paths below prefix: path >= prefix AND path < prefixEnd(prefix).
// SQLite compares text bytewise, and U+10FFFF encodes above every character used in ids.
func prefixEnd(prefix string) string { return prefix + "\U0010FFFF" }

// inClause builds "col IN ({:p0},{:p1},...)" with bound parameters.
func inClause(col string, values []string) (string, dbx.Params) {
	params := make(dbx.Params, len(values))
	marks := make([]string, len(values))
	for i, v := range values {
		key := "in" + itoa(i)
		params[key] = v
		marks[i] = "{:" + key + "}"
	}
	return col + " IN (" + strings.Join(marks, ",") + ")", params
}

func itoa(i int) string {
	const digits = "0123456789"
	if i == 0 {
		return "0"
	}
	var b [20]byte
	pos := len(b)
	for i > 0 {
		pos--
		b[pos] = digits[i%10]
		i /= 10
	}
	return string(b[pos:])
}

// now is the clock; tests replace it.
var now = time.Now

// dbTime formats a timestamp like PocketBase's autodate fields, which sort as text.
func dbTime(t time.Time) string { return t.UTC().Format("2006-01-02 15:04:05.000Z") }

// newID returns a fresh record id.
func newID() string { return core.GenerateDefaultRandomId() }

// newIDString is newID under a name that does not clash with local variables named newID.
func newIDString() string { return newID() }

// isPageFolder reports whether the row is a folder with an index page, which the drive shows as one .page file.
func (r *row) isPageFolder() bool { return r.Type == types.TypeFolder && r.Index != "" }
