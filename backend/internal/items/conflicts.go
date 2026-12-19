// @file conflicts.go
// @description Name conflict resolution: pick a free name in a folder, or report the clash.
// Used by: create/update hooks, move, copy, restore, page folders.
package items

import (
	"strings"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/namekey"
	"drift/internal/types"
)

// Conflict says what to do when a name is taken.
type Conflict string

const (
	// ConflictSuffix picks the next free "Name (2)".
	ConflictSuffix Conflict = "suffix"
	// ConflictError fails with 409 and the clashing names.
	ConflictError Conflict = "error"
	// ConflictReplace trashes the clashing item of the target and takes its name (a move only).
	ConflictReplace Conflict = "replace"
)

// parseConflict reads a request value; empty selects the endpoint's default.
func parseConflict(value string, def Conflict) (Conflict, error) {
	switch Conflict(value) {
	case "":
		return def, nil
	case ConflictSuffix, ConflictError:
		return Conflict(value), nil
	}
	return "", errInvalid("conflict must be %q or %q", ConflictSuffix, ConflictError)
}

// maxSuffix bounds the search for a free name.
const maxSuffix = 10_000

// nameKey folds a name the way the unique index does: NFC and Unicode case folding (internal/namekey).
func nameKey(name string) string { return namekey.Key(name) }

// pageFolderNames are the two names a page folder Budget stands for in its parent, besides its own: it is listed as
// Budget.dpages (Budget.dpage while it holds no subpages). Both come from the type registry.
func pageFolderNames() (folder, page string) {
	d, _ := types.ByType(types.TypePage)
	return types.PageFolderExtension(), d.Extension
}

// nameTaken reports whether a live item in the folder already uses the name (ignoring case the Unicode way, see internal/namekey).
// A page folder Budget also uses Budget.dpages and Budget.dpage, so those are taken while it exists, and a page
// folder's own name is taken while a sibling is called Budget.dpages or Budget.dpage. excludeID is an item that is
// allowed to keep its own name (a rename that only changes case, or a page leaving to become the index of its new folder).
func nameTaken(app core.App, workspace, parent, name, excludeID string, pageFolder bool) (bool, error) {
	folderExt, pageExt := pageFolderNames()
	key := nameKey(name)
	var n int
	err := app.DB().NewQuery(`SELECT COUNT(*) FROM items
		WHERE workspace = {:ws} AND parent = {:parent} AND deleted = '' AND id != {:id}
		AND (nameKey = {:key}
			OR (type = 'folder' AND "index" != '' AND (nameKey || {:folderExt} = {:key} OR nameKey || {:pageExt} = {:key}))
			OR ({:pf} AND (nameKey = {:key} || {:folderExt} OR nameKey = {:key} || {:pageExt})))`).
		Bind(dbx.Params{"ws": workspace, "parent": parent, "key": key, "id": excludeID, "pf": pageFolder, "folderExt": nameKey(folderExt), "pageExt": nameKey(pageExt)}).Row(&n)
	return n > 0, err
}

// namePicker hands out free names in one folder for a batch of items. Names it has handed out are reserved,
// so two items of the same batch never choose the same name.
type namePicker struct {
	app       core.App
	workspace string
	parent    string
	reserved  map[string]bool
	// reservedFolders are the page folders handed out, whose name also holds name + ".dpages" and name + ".dpage".
	reservedFolders map[string]bool
}

func newNamePicker(app core.App, workspace, parent string) *namePicker {
	return &namePicker{app: app, workspace: workspace, parent: parent, reserved: map[string]bool{}, reservedFolders: map[string]bool{}}
}

// free reports whether the name is unused in the folder and in the batch.
func (p *namePicker) free(name, excludeID string, pageFolder bool) (bool, error) {
	folderExt, pageExt := pageFolderNames()
	key := nameKey(name)
	if p.reserved[key] {
		return false, nil
	}
	if pageFolder && (p.reserved[key+nameKey(folderExt)] || p.reserved[key+nameKey(pageExt)]) {
		return false, nil
	}
	for _, ext := range []string{nameKey(folderExt), nameKey(pageExt)} {
		if strings.HasSuffix(key, ext) && p.reservedFolders[strings.TrimSuffix(key, ext)] {
			return false, nil
		}
	}
	taken, err := nameTaken(p.app, p.workspace, p.parent, name, excludeID, pageFolder)
	return !taken, err
}

// pick returns the name to use for an item of the given type. With ConflictError a clash returns a 409
// naming the clashing name; with ConflictSuffix the next free "Name (n)" is chosen. The result is reserved.
func (p *namePicker) pick(itemType string, pageFolder bool, name string, mode Conflict, excludeID string) (string, error) {
	ok, err := p.free(name, excludeID, pageFolder)
	if err != nil {
		return "", err
	}
	if !ok {
		if mode == ConflictError {
			return "", errConflict([]string{name})
		}
		found := false
		for n := 2; n <= maxSuffix && !found; n++ {
			candidate := types.SuffixFor(itemType, name, n)
			if ok, err = p.free(candidate, excludeID, pageFolder); err != nil {
				return "", err
			} else if ok {
				name, found = candidate, true
			}
		}
		if !found {
			return "", errConflict([]string{name})
		}
	}
	p.reserved[nameKey(name)] = true
	if pageFolder {
		p.reservedFolders[nameKey(name)] = true
	}
	return name, nil
}

// pickAll resolves a batch. With ConflictError every clash is collected into a single 409.
func (p *namePicker) pickAll(rows []*row, mode Conflict) (map[string]string, error) {
	names := make(map[string]string, len(rows))
	var clashes []string
	for _, r := range rows {
		if mode == ConflictError {
			ok, err := p.free(r.Name, r.ID, r.isPageFolder())
			if err != nil {
				return nil, err
			}
			if !ok {
				clashes = append(clashes, r.Name)
				continue
			}
		}
		name, err := p.pick(r.Type, r.isPageFolder(), r.Name, mode, r.ID)
		if err != nil {
			return nil, err
		}
		names[r.ID] = name
	}
	if len(clashes) > 0 {
		return nil, errConflict(clashes)
	}
	return names, nil
}
