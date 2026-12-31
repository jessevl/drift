// @file trash.go
// @description Soft delete, restore and purge of item subtrees.
// Used by: the trash endpoints, the daily purge job, workspace deletion.
//
// A delete marks the whole subtree in one statement with `deleted` (the timestamp) and `deletedRoot` (the id of the
// item the user deleted). Counters drop once, for the root. Restore undoes exactly one root. Purge removes the rows.
package items

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"log"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/blobs"
	"drift/internal/jobs"
	"drift/internal/mediamonths"
	"drift/internal/namekey"
)

// SearchStale is told the workspace after items were trashed, restored or purged, once the change is committed:
// internal/compass drops its in-memory vector copies, so search by meaning or picture neither returns nor counts them.
var SearchStale = func(workspace string) {}

// TrashRetention is how long a deleted item stays restorable.
const TrashRetention = 30 * 24 * 60 * 60 // seconds

// SoftDelete moves an item and everything below it to the trash.
func SoftDelete(app core.App, id string) (*row, error) {
	var deleted *row
	err := app.RunInTransaction(func(tx core.App) error {
		r, err := loadRow(tx.DB(), id)
		if err != nil {
			return err
		}
		if !r.live() {
			return errNotFound("Item not found")
		}
		if r.isSystem() {
			return errForbidden("System items cannot be deleted")
		}

		prefix := r.childPath()
		_, err = tx.DB().NewQuery(`UPDATE items SET deleted = {:now}, deletedRoot = {:id}
			WHERE workspace = {:ws} AND deleted = '' AND (id = {:id} OR (path >= {:prefix} AND path < {:end}))`).
			Bind(dbx.Params{"now": dbTime(now()), "id": r.ID, "ws": r.Workspace, "prefix": prefix, "end": prefixEnd(prefix)}).Execute()
		if err != nil {
			return err
		}

		if err := mediamonths.Withdraw(tx, r.Workspace, r.ID, prefix, prefixEnd(prefix)); err != nil {
			return err
		}
		if err := removeSubtree(tx, ancestorsOf(r.Path), totalsOf(r)); err != nil {
			return err
		}
		if err := clearIndexIfLeaving(tx, r); err != nil {
			return err
		}
		if r.isFolder() {
			if err := syncPhotoScope(tx, r.Workspace); err != nil {
				return err
			}
		}
		deleted, err = loadRow(tx.DB(), id)
		return err
	})
	bumpEpoch()
	if err == nil {
		SearchStale(deleted.Workspace)
	}
	return deleted, err
}

// Restore brings a deleted subtree back to its original folder, or to the workspace root when that folder is gone
// (purged, or itself in the trash). A name that is taken gets a numeric suffix.
func Restore(app core.App, id string) (*row, error) {
	var restored *row
	err := app.RunInTransaction(func(tx core.App) error {
		r, err := loadRow(tx.DB(), id)
		if err != nil {
			return err
		}
		if !r.isTrashRoot() {
			if r.Deleted != "" {
				return errInvalid("This item was deleted together with a parent; restore the parent instead")
			}
			return errNotFound("Item not found in the trash")
		}

		parent, newPath := r.Parent, rootPath
		if r.Parent != "" {
			p, err := loadRow(tx.DB(), r.Parent)
			if err == nil && p.live() && p.isFolder() && p.Workspace == r.Workspace {
				newPath = p.childPath()
			} else {
				parent = ""
			}
		}

		name, err := newNamePicker(tx, r.Workspace, parent).pick(r.Type, r.isPageFolder(), r.Name, ConflictSuffix, r.ID)
		if err != nil {
			return err
		}

		if newPath != r.Path { // the original folder is gone: rewrite the paths below
			if err := rewritePaths(tx, r.Workspace, r.childPath(), newPath+r.ID+"/"); err != nil {
				return err
			}
		}
		if _, err := tx.DB().NewQuery(`UPDATE items SET parent = {:parent}, path = {:path}, name = {:name}, nameKey = ` + namekey.SQLFunc + `({:name}) WHERE id = {:id}`).
			Bind(dbx.Params{"parent": parent, "path": newPath, "name": name, "id": r.ID}).Execute(); err != nil {
			return err
		}
		prefix := newPath + r.ID + "/"
		if err := mediamonths.Deposit(tx, r.Workspace, r.ID, prefix, prefixEnd(prefix)); err != nil {
			return err
		}
		// The path range keeps this statement on idx_items_path: no index starts at deletedRoot, so asking for the root's
		// id alone scans the whole table (1M rows).
		if _, err := tx.DB().NewQuery(`UPDATE items SET deleted = '', deletedRoot = ''
			WHERE workspace = {:ws} AND deletedRoot = {:id} AND (id = {:id} OR (path >= {:prefix} AND path < {:end}))`).
			Bind(dbx.Params{"ws": r.Workspace, "id": r.ID, "prefix": prefix, "end": prefixEnd(prefix)}).Execute(); err != nil {
			return err
		}

		if restored, err = loadRow(tx.DB(), id); err != nil {
			return err
		}
		if err := addSubtree(tx, ancestorsOf(newPath), totalsOf(restored)); err != nil {
			return err
		}
		if restored.isFolder() {
			return syncPhotoScope(tx, restored.Workspace)
		}
		return nil
	})
	if err == nil {
		// A restore renames and re-parents: path caches and the Photos summary must notice.
		bumpEpoch()
		MediaChanged(restored.Workspace)
		SearchStale(restored.Workspace)
	}
	return restored, err
}

// rewritePaths replaces the path prefix old with new for every item below it, in one statement.
func rewritePaths(tx core.App, workspace, oldPrefix, newPrefix string) error {
	if oldPrefix == newPrefix {
		return nil
	}
	_, err := tx.DB().NewQuery(`UPDATE items SET path = {:new} || substr(path, length({:old}) + 1)
		WHERE workspace = {:ws} AND path >= {:old} AND path < {:end}`).
		Bind(dbx.Params{"new": newPrefix, "old": oldPrefix, "ws": workspace, "end": prefixEnd(oldPrefix)}).Execute()
	return err
}

// PurgeRoot permanently deletes one trashed subtree. The space it leaves comes free after the grace period.
func PurgeRoot(app core.App, id string) error { return purgeRoot(app, id, blobs.AfterGrace) }

// DeleteForever is PurgeRoot for a person who asked for it: a job frees the space within minutes.
func DeleteForever(app core.App, id string) error { return purgeRoot(app, id, blobs.Soon) }

func purgeRoot(app core.App, id string, when blobs.When) error {
	workspace := ""
	err := app.RunInTransaction(func(tx core.App) error {
		r, err := loadRow(tx.DB(), id)
		if err != nil {
			return err
		}
		if !r.isTrashRoot() {
			return errNotFound("Item not found in the trash")
		}
		workspace = r.Workspace
		return purgeRoots(tx, r.Workspace, []string{r.ID}, when)
	})
	if err == nil {
		SearchStale(workspace)
	}
	return err
}

// EmptyTrash permanently deletes everything in the workspace's trash and returns how many roots were purged. A job
// frees the space within minutes.
func EmptyTrash(app core.App, workspace string) (int, error) {
	var roots []string
	err := app.DB().NewQuery("SELECT id FROM items WHERE workspace = {:ws} AND deleted != '' AND deletedRoot = id AND hidden = 0").
		Bind(dbx.Params{"ws": workspace}).Column(&roots)
	if err != nil {
		return 0, err
	}
	err = app.RunInTransaction(func(tx core.App) error { return purgeRoots(tx, workspace, roots, blobs.Soon) })
	if err == nil && len(roots) > 0 {
		SearchStale(workspace)
	}
	return len(roots), err
}

// purgeRoots deletes the rows of the given trash roots and everything that depends on them. when says how soon the
// space may come free; for blobs.Soon the job that does it is queued with the deletion.
func purgeRoots(tx core.App, workspace string, roots []string, when blobs.When) error {
	if len(roots) == 0 {
		return nil
	}
	// No index starts at deletedRoot, so a filter on it alone would scan every item of the workspace. Each root is
	// found by its primary key and its subtree by the path range (idx_items_path), then narrowed by deletedRoot so an
	// item trashed earlier inside the subtree stays with its own root.
	for _, id := range roots {
		var path string
		err := tx.DB().NewQuery("SELECT path FROM items WHERE id = {:id} AND workspace = {:ws} AND deleted != '' AND deletedRoot = id").
			Bind(dbx.Params{"id": id, "ws": workspace}).Row(&path)
		if errors.Is(err, sql.ErrNoRows) {
			continue
		}
		if err != nil {
			return fmt.Errorf("find trash root %s: %w", id, err)
		}
		prefix := path + id + "/"
		err = deleteWhere(tx, `workspace = {:ws} AND deleted != '' AND deletedRoot = {:root} AND (id = {:root} OR (path >= {:prefix} AND path < {:end}))`,
			dbx.Params{"ws": workspace, "root": id, "prefix": prefix, "end": prefixEnd(prefix)}, when)
		if err != nil {
			return fmt.Errorf("purge %s: %w", id, err)
		}
	}
	if when != blobs.Soon {
		return nil
	}
	_, err := jobs.Enqueue(context.Background(), tx, now(), jobs.Spec{Type: blobs.FreeJob, Target: blobs.FreeNow} /* for every workspace: the bytes may be shared */, nil)
	return err
}

// deleteItemRows deletes items by id, with their dependents. The caller has already fixed any counters.
func deleteItemRows(tx core.App, ids []string) error {
	in, params := inClause("id", ids)
	return deleteWhere(tx, in, params, blobs.AfterGrace)
}

// deleteWhere removes the matching items and their dependents with a handful of statements. The blob references held
// by their file versions and inline assets are released first; when says how soon the bytes nothing else uses may go.
func deleteWhere(tx core.App, cond string, params dbx.Params, when blobs.When) error {
	if err := blobs.ReleaseForItems(tx, cond, params, now(), when); err != nil {
		return err
	}
	if err := dropBaseIndexes(tx, cond, params); err != nil {
		return err
	}
	sub := "SELECT id FROM items WHERE " + cond
	// Page history: a snapshot's asset rows go before the snapshots they hang on.
	if _, err := tx.DB().NewQuery("DELETE FROM doc_version_assets WHERE version IN (SELECT id FROM doc_versions WHERE item IN (" + sub + "))").Bind(params).Execute(); err != nil {
		return err
	}
	if _, err := tx.DB().NewQuery("DELETE FROM task_tags WHERE task IN (SELECT id FROM tasks WHERE list IN (" + sub + "))").Bind(params).Execute(); err != nil {
		return err
	}
	// Tasks made from base records mirror those links into item_links (taskrows.go).
	if _, err := tx.DB().NewQuery("DELETE FROM item_links WHERE source IN (SELECT id FROM tasks WHERE list IN (" + sub + "))").Bind(params).Execute(); err != nil {
		return err
	}
	// A purged base takes the notifications about its records along (`base != ''` keeps the partial index usable).
	if _, err := tx.DB().NewQuery("DELETE FROM notifications WHERE base != '' AND base IN (" + sub + ")").Bind(params).Execute(); err != nil {
		return err
	}
	if err := purgeFaces(tx, sub, params); err != nil {
		return err
	}
	for _, table := range []struct{ name, col string }{
		{"base_rows", "base"}, {"base_row_events", "base"}, {"base_links", "base"}, {"base_index_usage", "base"},
		{"base_imports", "base"}, {"base_import_prev", "base"}, {"base_row_comments", "base"},
		{"tasks", "list"}, {"file_versions", "item"}, {"doc_versions", "item"}, {"item_assets", "item"}, {"user_item_state", "item"}, {"item_tags", "item"}, {"album_items", "item"}, {"album_items", "album"},
	} {
		if _, err := tx.DB().NewQuery("DELETE FROM " + table.name + " WHERE " + table.col + " IN (" + sub + ")").Bind(params).Execute(); err != nil {
			return err
		}
	}
	// Indexes that point at a deleted item would dangle; only trashed or removed items get here, and an index page
	// was detached from its folder when it was trashed.
	_, err := tx.DB().NewQuery("DELETE FROM items WHERE " + cond).Bind(params).Execute()
	return err
}

// PurgeExpired purges every trash root deleted before cutoff and returns how many were purged.
// It runs once a day; each root is purged in its own transaction so a failure affects only that root.
func PurgeExpired(app core.App, cutoff string) (int, error) {
	var roots []struct {
		ID        string `db:"id"`
		Workspace string `db:"workspace"`
	}
	err := app.DB().NewQuery("SELECT id, workspace FROM items WHERE deleted != '' AND deletedRoot = id AND deleted < {:cutoff}").
		Bind(dbx.Params{"cutoff": cutoff}).All(&roots)
	if err != nil {
		return 0, err
	}
	purged := 0
	for _, root := range roots {
		err := app.RunInTransaction(func(tx core.App) error { return purgeRoots(tx, root.Workspace, []string{root.ID}, blobs.AfterGrace) })
		if err != nil {
			return purged, err
		}
		SearchStale(root.Workspace)
		purged++
	}
	return purged, nil
}

// recordDeleter writes who deleted the roots into updatedBy: nobody can edit a trashed item, so the trash lists
// updatedBy as "Deleted by". Every request that trashes on a person's behalf calls it (the plain delete, the duplicate
// finders); without it the trash named the uploader.
func recordDeleter(app core.App, actor string, ids ...string) {
	for _, id := range ids {
		if _, err := app.DB().NewQuery("UPDATE items SET updatedBy = {:actor} WHERE id = {:id}").Bind(dbx.Params{"actor": actor, "id": id}).Execute(); err != nil {
			log.Printf("[trash] record who deleted %s: %v", id, err)
		}
	}
}
