// @file photoscope.go
// @description Which folders the Photos section shows: the per-workspace setting (`photo_settings`, folder ids), its resolved form (`photo_scopes`, one path prefix per live chosen folder), and the SQL condition every Photos query repeats.
// Used by: internal/mediamonths (counter triggers), internal/items (timeline, map, places, routes, hooks), internal/memories, internal/faces, migrations/047_photo_folders.go.
//
// Unset, empty, or only deleted folders mean the workspace's root folder named "Photos" (any case, like every name).
// A folder counts with its whole subtree: an item is in scope when its `path` starts with `<folder path><folder id>/`.
// The resolved prefixes live in a table, not in the setting, so the condition (and the month-counter triggers) read them by
// workspace without parsing JSON, and the default by name is resolved once per change instead of once per row.
// This package knows nothing of the counters: Sync reports whether the prefixes changed and the caller rebuilds them.
package photoscope

import (
	"encoding/json"
	"fmt"
	"slices"
	"strings"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/namekey"
)

// DefaultFolder is the name of the folder Photos shows when nothing is chosen.
const DefaultFolder = "Photos"

// ScopeEverything makes every workspace resolve to the whole tree. It exists for tests, which put media wherever is
// handy and are not about the folders; testutil turns it on and the Photos-folder tests turn it off (UseRealPhotoScope).
var ScopeEverything bool

// Statements create the two tables (idempotent).
var Statements = []string{
	`CREATE TABLE IF NOT EXISTS photo_settings (
		workspace TEXT PRIMARY KEY,
		folders   TEXT NOT NULL DEFAULT '[]',
		updated   TEXT NOT NULL DEFAULT ''
	) WITHOUT ROWID`,
	`CREATE TABLE IF NOT EXISTS photo_scopes (
		workspace TEXT NOT NULL,
		prefix    TEXT NOT NULL,
		PRIMARY KEY (workspace, prefix)
	) WITHOUT ROWID`,
}

// Condition is true for the row `r` (a table alias, or NEW or OLD in a trigger) when it lies in a Photos folder.
// The range is the one every subtree query uses (docs/architecture.md); the bound is a literal, so nothing is concatenated from input.
func Condition(r string) string {
	return fmt.Sprintf("EXISTS (SELECT 1 FROM photo_scopes ps WHERE ps.workspace = %[1]s.workspace AND %[1]s.path >= ps.prefix AND %[1]s.path < ps.prefix || char(1114111))", r)
}

// Chosen is the stored setting: the folder ids, in the order the person chose them.
func Chosen(app core.App, workspace string) ([]string, error) {
	var raw string
	err := app.DB().NewQuery("SELECT folders FROM photo_settings WHERE workspace = {:ws}").Bind(dbx.Params{"ws": workspace}).Row(&raw)
	if err != nil || raw == "" {
		return nil, nil // no row yet
	}
	var ids []string
	if err := json.Unmarshal([]byte(raw), &ids); err != nil {
		return nil, fmt.Errorf("read photo folders of %s: %w", workspace, err)
	}
	return ids, nil
}

// Save stores the folder ids (the caller has checked them).
func Save(app core.App, workspace string, ids []string, now string) error {
	raw, err := json.Marshal(append([]string{}, ids...))
	if err != nil {
		return err
	}
	_, err = app.DB().NewQuery(`INSERT INTO photo_settings (workspace, folders, updated) VALUES ({:ws}, {:f}, {:now})
		ON CONFLICT (workspace) DO UPDATE SET folders = excluded.folders, updated = excluded.updated`).
		Bind(dbx.Params{"ws": workspace, "f": string(raw), "now": now}).Execute()
	return err
}

// Folder is a live folder that Photos shows.
type Folder struct {
	ID   string `db:"id" json:"id"`
	Name string `db:"name" json:"name"`
	// Path is the children's path value (`/a/b/`), the prefix of its subtree.
	Path string `db:"path" json:"-"`
}

// Prefix is the path every item below the folder starts with.
func (f Folder) Prefix() string { return f.Path + f.ID + "/" }

// Folders returns the live folders Photos shows, first one first, and whether they are the default folder (not chosen).
func Folders(app core.App, workspace string) (folders []Folder, isDefault bool, err error) {
	chosen, err := Chosen(app, workspace)
	if err != nil {
		return nil, false, err
	}
	for _, id := range chosen {
		var f Folder
		err := app.DB().NewQuery("SELECT id, name, path FROM items WHERE id = {:id} AND workspace = {:ws} AND type = 'folder' AND deleted = ''").
			Bind(dbx.Params{"id": id, "ws": workspace}).One(&f)
		if err == nil {
			folders = append(folders, f)
		}
	}
	if len(folders) > 0 {
		return folders, false, nil
	}
	var f Folder
	err = app.DB().NewQuery("SELECT id, name, path FROM items WHERE workspace = {:ws} AND parent = '' AND type = 'folder' AND deleted = '' AND nameKey = {:k}").
		Bind(dbx.Params{"ws": workspace, "k": namekey.Key(DefaultFolder)}).One(&f)
	if err != nil {
		return nil, true, nil // no Photos folder
	}
	return []Folder{f}, true, nil
}

// Sync resolves the setting into photo_scopes and reports whether the prefixes changed. Call it inside the transaction
// of whatever changed the setting or a folder that may be the default; when it reports a change, rebuild the month counters.
func Sync(app core.App, workspace string) (changed bool, err error) {
	folders, _, err := Folders(app, workspace)
	if err != nil {
		return false, err
	}
	want := make([]string, 0, len(folders))
	for _, f := range folders {
		want = append(want, f.Prefix())
	}
	if ScopeEverything {
		want = []string{""} // every path starts with the empty prefix
	}
	slices.Sort(want)
	var have []string
	if err := app.DB().NewQuery("SELECT prefix FROM photo_scopes WHERE workspace = {:ws} ORDER BY prefix").Bind(dbx.Params{"ws": workspace}).Column(&have); err != nil {
		return false, err
	}
	if slices.Equal(want, have) {
		return false, nil
	}
	if _, err := app.DB().NewQuery("DELETE FROM photo_scopes WHERE workspace = {:ws}").Bind(dbx.Params{"ws": workspace}).Execute(); err != nil {
		return false, err
	}
	for _, p := range want {
		if _, err := app.DB().NewQuery("INSERT INTO photo_scopes (workspace, prefix) VALUES ({:ws}, {:p})").Bind(dbx.Params{"ws": workspace, "p": p}).Execute(); err != nil {
			return false, err
		}
	}
	return true, nil
}

// DisplayPath is where the folder sits, for people: "Drive" for a folder at the root, else the names of the folders
// above it ("Drive / Archive"). The folder's own name is shown beside it.
func DisplayPath(app core.App, f Folder) string {
	names := []string{"Drive"}
	for _, id := range strings.Split(strings.Trim(f.Path, "/"), "/") {
		if id == "" {
			continue
		}
		var name string
		if err := app.DB().NewQuery("SELECT name FROM items WHERE id = {:id}").Bind(dbx.Params{"id": id}).Row(&name); err == nil {
			names = append(names, name)
		}
	}
	return strings.Join(names, " / ")
}
