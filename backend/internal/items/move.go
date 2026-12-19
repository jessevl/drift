// @file move.go
// @description Moving items between folders: validation, name conflicts, path rewrite in one statement, counter deltas.
// Used by: POST /api/items/move.
package items

import (
	"strings"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/namekey"
)

// maxBatch bounds the ids of one move or copy request.
const maxBatch = 500

// isRootTarget reports whether the target names the workspace root ("" or "root").
func isRootTarget(target string) bool { return target == "" || target == "root" }

// loadBatch loads the live items named by ids, which must all belong to one workspace.
func loadBatch(db dbx.Builder, ids []string) ([]*row, error) {
	if len(ids) == 0 {
		return nil, errInvalid("ids must not be empty")
	}
	if len(ids) > maxBatch {
		return nil, errInvalid("At most %d items per request", maxBatch)
	}
	loaded, err := loadRows(db, ids)
	if err != nil {
		return nil, err
	}
	out := make([]*row, 0, len(ids))
	seen := map[string]bool{}
	for _, id := range ids {
		if seen[id] {
			return nil, errInvalid("Duplicate id %s", id)
		}
		seen[id] = true
		r, ok := loaded[id]
		if !ok || !r.live() {
			return nil, errNotFound("Item %s not found", id)
		}
		if r.Workspace != out0(out, r).Workspace {
			return nil, errInvalid("All items must belong to the same workspace")
		}
		out = append(out, r)
	}
	return out, nil
}

func out0(out []*row, fallback *row) *row {
	if len(out) > 0 {
		return out[0]
	}
	return fallback
}

// WorkspaceOf returns the workspace of the first of ids; handlers use it to check membership before calling the service.
func WorkspaceOf(app core.App, ids []string) (string, error) {
	if len(ids) == 0 {
		return "", errInvalid("ids must not be empty")
	}
	r, err := loadRow(app.DB(), ids[0])
	if err != nil {
		return "", err
	}
	return r.Workspace, nil
}

// resolveTarget returns the destination folder's path value for its children, and the folder row (nil for the root).
func resolveTarget(db dbx.Builder, workspace, target string) (childPath string, folder *row, err error) {
	if isRootTarget(target) {
		return rootPath, nil, nil
	}
	f, err := loadRow(db, target)
	if err != nil || !f.live() || f.Workspace != workspace {
		return "", nil, errNotFound("Target folder not found")
	}
	if !f.isFolder() {
		return "", nil, errInvalid("The target must be a folder")
	}
	return f.childPath(), f, nil
}

// checkNoCycles rejects moving or copying a folder into itself or one of its own subfolders, and ids that overlap
// (one listed item inside another listed folder).
func checkNoCycles(items []*row, target *row) error {
	for _, it := range items {
		if !it.isFolder() {
			continue
		}
		if target != nil && (target.ID == it.ID || strings.HasPrefix(target.Path, it.childPath())) {
			return errInvalid("A folder cannot be moved into itself or its own subfolders")
		}
	}
	for _, a := range items {
		for _, b := range items {
			if a.isFolder() && a != b && strings.HasPrefix(b.Path, a.childPath()) {
				return errInvalid("The selection contains an item and its parent folder")
			}
		}
	}
	return nil
}

// Move moves the items into the target folder (or the workspace root) in one transaction.
// With ConflictError a name clash in the target fails the whole move with a 409 naming every clash.
// Items already in the target are left alone. The moved items' ids are returned.
func Move(app core.App, actor string, ids []string, target string, mode Conflict) ([]string, error) {
	res, err := MoveWith(app, actor, ids, target, MoveOptions{Mode: mode})
	return res.Moved, err
}

// MoveOptions refine a move beyond the conflict mode.
type MoveOptions struct {
	// Mode is ConflictError, ConflictSuffix or ConflictReplace.
	Mode Conflict
	// Names gives an item the name it must have in the target (Undo puts a moved item back under its own name).
	Names map[string]string
	// DryRun changes nothing and reports the moved items whose names are taken in the target.
	DryRun bool
}

// MoveResult says what a move did.
type MoveResult struct {
	Moved []string
	// Replaced are the items of the target that went to the trash (ConflictReplace); Undo restores them.
	Replaced []string
	// Clashes are the ids of the items whose names are taken in the target (DryRun).
	Clashes []string
}

// clashingIDs returns the live items of a folder that use the name (a page folder's two listed names included).
func clashingIDs(app core.App, workspace, parent string, r *row) ([]string, error) {
	folderExt, pageExt := pageFolderNames()
	var ids []string
	err := app.DB().NewQuery(`SELECT id FROM items
		WHERE workspace = {:ws} AND parent = {:parent} AND deleted = '' AND id != {:id}
		AND (nameKey = {:key}
			OR (type = 'folder' AND "index" != '' AND (nameKey || {:folderExt} = {:key} OR nameKey || {:pageExt} = {:key}))
			OR ({:pf} AND (nameKey = {:key} || {:folderExt} OR nameKey = {:key} || {:pageExt})))`).
		Bind(dbx.Params{"ws": workspace, "parent": parent, "key": nameKey(r.Name), "id": r.ID, "pf": r.isPageFolder(), "folderExt": nameKey(folderExt), "pageExt": nameKey(pageExt)}).Column(&ids)
	return ids, err
}

// MoveWith is Move with options: replacing clashing items, naming the moved items, or only asking what would clash.
func MoveWith(app core.App, actor string, ids []string, target string, opts MoveOptions) (MoveResult, error) {
	mode := opts.Mode
	var res MoveResult
	var moved []string
	folderMoved := false
	err := app.RunInTransaction(func(tx core.App) error {
		items, err := loadBatch(tx.DB(), ids)
		if err != nil {
			return err
		}
		workspace := items[0].Workspace
		targetPath, targetRow, err := resolveTarget(tx.DB(), workspace, target)
		if err != nil {
			return err
		}
		targetID := ""
		if targetRow != nil {
			targetID = targetRow.ID
		}
		if err := checkNoCycles(items, targetRow); err != nil {
			return err
		}
		if err := checkPageFolderTarget(items, targetRow); err != nil {
			return err
		}

		var toMove []*row
		for _, it := range items {
			if it.isSystem() {
				return errForbidden("System items cannot be moved")
			}
			if it.Parent != targetID {
				toMove = append(toMove, it)
			}
		}
		if len(toMove) == 0 {
			return nil
		}

		if opts.DryRun {
			for _, it := range toMove {
				taken, err := clashingIDs(tx, workspace, targetID, it)
				if err != nil {
					return err
				}
				if len(taken) > 0 {
					res.Clashes = append(res.Clashes, it.ID)
				}
			}
			return nil
		}
		// Naming and replacing work on copies, so the originals still hold the old names for the rename sync below.
		named := make([]*row, len(toMove))
		for i, it := range toMove {
			cp := *it
			if n, ok := opts.Names[it.ID]; ok {
				if n = strings.TrimSpace(n); n == "" || strings.ContainsAny(n, "/\\") {
					return errInvalid("Invalid name")
				}
				cp.Name = n
			}
			named[i] = &cp
		}
		if mode == ConflictReplace {
			for i, it := range named {
				taken, err := clashingIDs(tx, workspace, targetID, it)
				if err != nil {
					return err
				}
				for _, id := range taken {
					if strings.Contains(toMove[i].Path, "/"+id+"/") {
						return errInvalid("An item cannot replace the folder it is in")
					}
					if _, err := SoftDelete(tx, id); err != nil {
						return err
					}
					res.Replaced = append(res.Replaced, id)
				}
			}
			mode = ConflictSuffix // the clashes are gone; two moved items of one name still get suffixes
		}
		names, err := newNamePicker(tx, workspace, targetID).pickAll(named, mode)
		if err != nil {
			return err
		}

		stamp := dbTime(now())
		for _, it := range toMove {
			if err := removeSubtree(tx, ancestorsOf(it.Path), totalsOf(it)); err != nil {
				return err
			}
			if err := clearIndexIfLeaving(tx, it); err != nil {
				return err
			}
			if it.isFolder() { // every descendant's path in one statement
				if err := rewritePaths(tx, workspace, it.childPath(), targetPath+it.ID+"/"); err != nil {
					return err
				}
			}
			if _, err := tx.DB().NewQuery(`UPDATE items SET parent = {:parent}, path = {:path}, name = {:name}, nameKey = ` + namekey.SQLFunc + `({:name}), updated = {:now}, updatedBy = {:actor} WHERE id = {:id}`).
				Bind(dbx.Params{"parent": targetID, "path": targetPath, "name": names[it.ID], "now": stamp, "actor": actor, "id": it.ID}).Execute(); err != nil {
				return err
			}
			if names[it.ID] != it.Name { // suffixed on conflict: a page folder's index follows
				renamed := *it
				if err := syncNamesAfterRename(tx, &renamed, names[it.ID]); err != nil {
					return err
				}
			}
			if err := addSubtree(tx, ancestorsOf(targetPath), totalsOf(it)); err != nil {
				return err
			}
			moved = append(moved, it.ID)
			folderMoved = folderMoved || it.isFolder()
		}
		if folderMoved { // a chosen Photos folder (or one above it) may have a new path, the default may have left the root
			return syncPhotoScope(tx, workspace)
		}
		return nil
	})
	bumpEpoch()
	res.Moved = moved
	return res, err
}
