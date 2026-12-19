// @file pagefolders.go
// @description Page folders: promote a page to a folder with the page as its index, demote back, and keep folder and index names in sync.
// Used by: the update hook (renames) and the promote/demote endpoints.
//
// A page folder is a folder whose `index` points at the .dpage inside it that carries the folder's name:
// Budget/ holds Budget.dpage. The page keeps its id when promoted, so links to it stay valid.
package items

import (
	"regexp"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/namekey"
	"drift/internal/types"
)

// syncNamesAfterRename keeps a page folder and its index named alike. It runs after the item itself was renamed,
// inside the same transaction, and fails the rename (409) when the counterpart's new name is taken.
func syncNamesAfterRename(tx core.App, renamed *row, newName string) error {
	switch {
	case renamed.isFolder() && renamed.Index != "":
		idx, err := loadRow(tx.DB(), renamed.Index)
		if err != nil || !idx.live() {
			return nil // a dangling index is repaired when the folder is next promoted or demoted
		}
		want, err := types.NormalizeName(types.TypePage, newName)
		if err != nil {
			return errInvalid("The page inside this folder cannot be renamed to match: %v", err)
		}
		return setName(tx, idx, want, renamed.ID)

	case renamed.Type == types.TypePage && renamed.Parent != "":
		folder, err := loadRow(tx.DB(), renamed.Parent)
		if err != nil || folder.Index != renamed.ID || folder.isSystem() {
			return nil
		}
		want, err := types.NormalizeName(types.TypeFolder, types.DisplayName(newName))
		if err != nil {
			return errInvalid("The folder of this page cannot be renamed to match: %v", err)
		}
		return setName(tx, folder, want, folder.Parent)
	}
	return nil
}

// setName renames an item to a name that must be free in parent (ConflictError semantics).
func setName(tx core.App, r *row, name, parent string) error {
	if name == r.Name {
		return nil
	}
	if _, err := newNamePicker(tx, r.Workspace, parent).pick(r.Type, r.isPageFolder(), name, ConflictError, r.ID); err != nil {
		return err
	}
	// `updated` moves too, so other devices' delta syncs see the counterpart's new name (no record hook runs for this write).
	_, err := tx.DB().NewQuery("UPDATE items SET name = {:name}, updated = {:now} WHERE id = {:id}").
		Bind(dbx.Params{"name": name, "now": dbTime(now()), "id": r.ID}).Execute()
	return err
}

// clearIndexIfLeaving clears the folder's index when the item leaves it (moved out or trashed): the folder becomes a plain folder.
func clearIndexIfLeaving(tx core.App, r *row) error {
	if r.Parent == "" || r.Type != types.TypePage {
		return nil
	}
	// `updated` moves too, so other devices learn that the folder is a plain folder again.
	_, err := tx.DB().NewQuery("UPDATE items SET `index` = '', updated = {:now} WHERE id = {:parent} AND `index` = {:id}").
		Bind(dbx.Params{"parent": r.Parent, "id": r.ID, "now": dbTime(now())}).Execute()
	return err
}

// errPageFoldersHoldPages is the refusal for putting anything but a page inside a page folder.
func errPageFoldersHoldPages() error {
	return errInvalid("A page folder holds only pages. Put this next to the page folder instead")
}

// acceptsInPageFolder reports whether an item of this type may sit directly in a page folder: pages and page folders
// (a subpage may itself have subpages). Plain folders, task lists, whiteboards and files may not.
func acceptsInPageFolder(itemType, index string) bool {
	return itemType == types.TypePage || (itemType == types.TypeFolder && index != "")
}

// checkPageFolderTarget refuses to move or copy anything but pages into a page folder. Every way into the tree (create,
// upload, move, copy, and later WebDAV) ends in this check or in onItemCreate's, so the rule lives in one place.
func checkPageFolderTarget(items []*row, target *row) error {
	if target == nil || target.Index == "" {
		return nil
	}
	for _, it := range items {
		if !acceptsInPageFolder(it.Type, it.Index) {
			return errPageFoldersHoldPages()
		}
	}
	return nil
}

// Promote turns the page into a page folder: it creates the folder next to the page, moves the page into it as
// the index, and returns both. Totals do not change for the ancestors, because the folder takes the page's place.
func Promote(app core.App, actor, pageID string, mode Conflict) (folder, index *row, err error) {
	return PromoteAs(app, actor, pageID, "", mode)
}

var folderIDPattern = regexp.MustCompile("^[a-z0-9]{15}$")

// PromoteAs is Promote with a folder id chosen by the caller, so a client that is offline can name the folder (and
// create things inside it) before the server has seen it. The id must be in PocketBase's format and unused; empty
// means the server picks one.
func PromoteAs(app core.App, actor, pageID, folderID string, mode Conflict) (folder, index *row, err error) {
	if folderID != "" && !folderIDPattern.MatchString(folderID) {
		return nil, nil, errInvalid("folderId must be 15 lowercase letters or digits")
	}
	err = app.RunInTransaction(func(tx core.App) error {
		page, err := loadRow(tx.DB(), pageID)
		if err != nil {
			return err
		}
		if !page.live() {
			return errNotFound("Item not found")
		}
		if page.Type != types.TypePage {
			return errInvalid("Only pages can be promoted to a page folder")
		}
		if page.Parent != "" {
			if parent, err := loadRow(tx.DB(), page.Parent); err == nil && parent.Index == page.ID {
				return errInvalid("This page is already the index of a page folder")
			}
		}

		folderName, err := types.NormalizeName(types.TypeFolder, types.DisplayName(page.Name))
		if err != nil {
			return errInvalid("Invalid folder name: %v", err)
		}
		if folderName, err = newNamePicker(tx, page.Workspace, page.Parent).pick(types.TypeFolder, true, folderName, mode, page.ID); err != nil {
			return err
		}
		indexName, err := types.NormalizeName(types.TypePage, folderName)
		if err != nil {
			return errInvalid("Invalid page name: %v", err)
		}

		// The folder starts with the page's totals so it replaces the page in every ancestor.
		col, err := tx.FindCachedCollectionByNameOrId("items")
		if err != nil {
			return err
		}
		rec := core.NewRecord(col)
		if folderID != "" {
			var taken int
			if err := tx.DB().NewQuery("SELECT COUNT(*) FROM items WHERE id = {:id}").Bind(dbx.Params{"id": folderID}).Row(&taken); err != nil {
				return err
			}
			if taken > 0 {
				return errInvalid("folderId is already in use")
			}
			rec.Set("id", folderID)
		}
		rec.Set("workspace", page.Workspace)
		rec.Set("type", types.TypeFolder)
		rec.Set("parent", page.Parent)
		rec.Set("name", folderName)
		rec.Set("index", page.ID)
		rec.Set("size", page.Size)
		rec.Set("nativeCount", 1)
		rec.Set("childCount", 1) // the index page, moved in below
		if actor != "" {
			rec.Set("createdBy", actor)
			rec.Set("updatedBy", actor)
		}
		if err := tx.Save(rec); err != nil {
			return err
		}

		if err := removeSubtree(tx, ancestorsOf(page.Path), totalsOf(page)); err != nil {
			return err
		}
		_, err = tx.DB().NewQuery(`UPDATE items SET parent = {:folder}, path = {:path}, name = {:name}, nameKey = ` + namekey.SQLFunc + `({:name}), updated = {:now} WHERE id = {:id}`).
			Bind(dbx.Params{"folder": rec.Id, "path": rec.GetString("path") + rec.Id + "/", "name": indexName, "now": dbTime(now()), "id": page.ID}).Execute()
		if err != nil {
			return err
		}
		if folder, err = loadRow(tx.DB(), rec.Id); err != nil {
			return err
		}
		index, err = loadRow(tx.DB(), page.ID)
		return err
	})
	bumpEpoch()
	return folder, index, err
}

// Demote turns a page folder that holds nothing but its index back into a page next to where the folder was.
// The folder is deleted for good (it is empty, so there is nothing to restore).
func Demote(app core.App, folderID string, mode Conflict) (index *row, err error) {
	err = app.RunInTransaction(func(tx core.App) error {
		folder, err := loadRow(tx.DB(), folderID)
		if err != nil {
			return err
		}
		if !folder.live() || !folder.isFolder() {
			return errNotFound("Item not found")
		}
		if folder.isSystem() {
			return errForbidden("System items cannot be changed")
		}
		if folder.Index == "" {
			return errInvalid("This folder is not a page folder")
		}
		idx, err := loadRow(tx.DB(), folder.Index)
		if err != nil || !idx.live() || idx.Parent != folder.ID {
			return errInvalid("The index page of this folder is missing")
		}

		var children int
		if err := tx.DB().NewQuery("SELECT COUNT(*) FROM items WHERE workspace = {:ws} AND parent = {:id} AND deleted = ''").
			Bind(dbx.Params{"ws": folder.Workspace, "id": folder.ID}).Row(&children); err != nil {
			return err
		}
		if children != 1 {
			return errConflictMsg("A page folder can only be converted back to a page when it holds nothing but its page")
		}

		name, err := newNamePicker(tx, folder.Workspace, folder.Parent).pick(idx.Type, false, idx.Name, mode, folder.ID)
		if err != nil {
			return err
		}

		ancestors := ancestorsOf(folder.Path)
		if err := removeSubtree(tx, ancestors, totalsOf(folder)); err != nil {
			return err
		}
		if _, err := tx.DB().NewQuery(`UPDATE items SET parent = {:parent}, path = {:path}, name = {:name}, nameKey = ` + namekey.SQLFunc + `({:name}), updated = {:now} WHERE id = {:id}`).
			Bind(dbx.Params{"parent": folder.Parent, "path": folder.Path, "name": name, "now": dbTime(now()), "id": idx.ID}).Execute(); err != nil {
			return err
		}
		if err := deleteItemRows(tx, []string{folder.ID}); err != nil {
			return err
		}
		if err := addSubtree(tx, ancestors, totalsOf(idx)); err != nil {
			return err
		}
		index, err = loadRow(tx.DB(), idx.ID)
		return err
	})
	return index, err
}
