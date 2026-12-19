// @file nest.go
// @description Nest: drop pages onto a plain page. One transaction promotes the target to a page folder (unless it is one already) and moves the pages into it, so a refused move leaves no empty page folder behind.
// Used by: POST /api/items/{id}/nest.
package items

import (
	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

// Nest makes the items subpages of the page: the page is promoted first (with the client-chosen folderID, if any) and the
// items are moved into its folder, both inside one transaction. Name clashes in the folder are suffixed per mode.
// It returns the folder, the index page and the ids that moved.
func Nest(app core.App, actor, pageID string, ids []string, folderID string, mode Conflict) (folder, index *row, moved []string, err error) {
	if len(ids) == 0 {
		return nil, nil, nil, errInvalid("Nothing to move")
	}
	for _, id := range ids {
		if id == pageID {
			return nil, nil, nil, errInvalid("A page cannot become a subpage of itself")
		}
	}
	err = app.RunInTransaction(func(tx core.App) error {
		page, err := loadRow(tx.DB(), pageID)
		if err != nil {
			return err
		}
		if !page.live() {
			return errNotFound("Item not found")
		}
		ws, err := WorkspaceOf(tx, ids)
		if err != nil {
			return err
		}
		if ws != page.Workspace {
			return errInvalid("The items belong to another workspace")
		}
		if parent := loadParentIndexOf(tx, page); parent != nil {
			// Already the index of a page folder: nest into it.
			folder, index = parent, page
		} else if folder, index, err = PromoteAs(tx, actor, pageID, folderID, mode); err != nil {
			return err
		}
		moved, err = Move(tx, actor, ids, folder.ID, mode)
		return err
	})
	if err != nil {
		return nil, nil, nil, err
	}
	return folder, index, moved, nil
}

// loadParentIndexOf returns the page folder the page is the index of, or nil.
func loadParentIndexOf(tx core.App, page *row) *row {
	if page.Parent == "" {
		return nil
	}
	parent, err := loadRow(tx.DB(), page.Parent)
	if err != nil || parent.Index != page.ID {
		return nil
	}
	return parent
}
