// @file copystage.go
// @description Copies of more than MaxSyncCopyItems items: inserted in chunks into hidden staging, then moved into place in one short transaction.
// Used by: copyTree (copy.go), so the `copy` job and WebDAV COPY.
//
// One transaction for 5,000 items held the SQLite write lock for about 6 s. The chunks (500 items each, a base alone)
// commit as they go, so other writers get in between them. Until the end nothing about the copy is visible:
//
//   - A copied root is inserted as a hidden trash root (`deleted` set, `deletedRoot` = its own id, `hidden` = 1, no
//     parent) and everything below it is trashed with it. Trashed items are not listed, not synced, not counted in any
//     folder, not found by search and do not hold a name, and the trash listing skips hidden roots.
//   - The last transaction picks each root's name in the target (" (2)" suffixes as ever), rewrites the paths below it,
//     clears the trash marks, and adds the root's totals to the target's ancestors once. It does what Restore does for
//     one root, so counters and the Photos month counters change only there.
//   - A failure at any point purges the staged roots (the same purge as the trash). If the process dies before that,
//     the hidden roots sit in the trash index and the daily purge removes them after TrashRetention like any trash root.
//
// The copy is not a snapshot: items edited while the chunks run are copied as they are when their chunk reaches them.
package items

import (
	"fmt"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/blobs"
	"drift/internal/mediamonths"
	"drift/internal/namekey"
	"drift/internal/smart"
	"drift/internal/types"
)

// copyChunkItems is how many items one staging transaction inserts (a variable so tests can use small chunks).
var copyChunkItems = 500

// afterStagedChunk is a test seam: called after each committed chunk with its number; an error fails the copy there.
var afterStagedChunk func(n int) error

func copyStaged(app core.App, actor string, ids []string, target string, progress Progress) (created []string, err error) {
	p, err := planCopy(app.DB(), ids, target, 0)
	if err != nil {
		return nil, err
	}
	if progress != nil {
		progress(0, len(p.all))
	}
	run := newCopyRun(p, actor, true, progress)
	defer func() {
		if err != nil {
			err = discardStaged(app, run, err)
		}
	}()

	for start := 0; start < len(p.all); {
		end := min(start+copyChunkItems, len(p.all))
		// A base copies all its rows inside the transaction that inserts it, so it gets one to itself.
		for i := start; i < end; i++ {
			if p.all[i].row.Type == types.TypeBase && i > start {
				end = i
				break
			}
		}
		chunk := p.all[start:end]
		if err = app.RunInTransaction(func(tx core.App) error { return copyChunk(tx, run, chunk) }); err != nil {
			return nil, fmt.Errorf("copy items %d to %d of %d: %w", start+1, end, len(p.all), err)
		}
		if afterStagedChunk != nil {
			if err = afterStagedChunk(start / max(copyChunkItems, 1)); err != nil {
				return nil, err
			}
		}
		start = end
	}

	err = app.RunInTransaction(func(tx core.App) error {
		var ferr error
		created, ferr = moveStagedIntoPlace(tx, run, target)
		return ferr
	})
	if err != nil {
		return nil, err
	}
	if progress != nil {
		progress(len(p.all), len(p.all))
	}
	smart.Touch("")
	return created, nil
}

// moveStagedIntoPlace is the last transaction: it re-checks the target, names the roots, rewrites paths, clears the
// trash marks and adds the totals to the target's ancestors.
func moveStagedIntoPlace(tx core.App, run *copyRun, target string) ([]string, error) {
	targetPath, targetRow, err := resolveTarget(tx.DB(), run.workspace, target)
	if err != nil {
		return nil, err
	}
	targetID := ""
	if targetRow != nil {
		targetID = targetRow.ID
	}
	if err := checkNoCycles(run.roots, targetRow); err != nil {
		return nil, err
	}
	if err := checkPageFolderTarget(run.roots, targetRow); err != nil {
		return nil, err
	}
	picker := newNamePicker(tx, run.workspace, targetID)

	created := make([]string, 0, len(run.roots))
	for _, src := range run.roots {
		dst := run.newID[src.ID]
		name, err := picker.pick(src.Type, src.isPageFolder(), src.Name, ConflictSuffix, "")
		if err != nil {
			return nil, err
		}
		oldPrefix, newPrefix := rootPath+dst+"/", targetPath+dst+"/"
		if err := rewritePaths(tx, run.workspace, oldPrefix, newPrefix); err != nil {
			return nil, err
		}
		if _, err := tx.DB().NewQuery(`UPDATE items SET parent = {:parent}, path = {:path}, name = {:name}, nameKey = ` + namekey.SQLFunc + `({:name}), hidden = {:hidden} WHERE id = {:id}`).
			Bind(dbx.Params{"parent": targetID, "path": targetPath, "name": name, "hidden": src.Hidden, "id": dst}).Execute(); err != nil {
			return nil, err
		}
		if err := mediamonths.Deposit(tx, run.workspace, dst, newPrefix, prefixEnd(newPrefix)); err != nil {
			return nil, err
		}
		if _, err := tx.DB().NewQuery(`UPDATE items SET deleted = '', deletedRoot = ''
			WHERE workspace = {:ws} AND deletedRoot = {:id} AND (id = {:id} OR (path >= {:prefix} AND path < {:end}))`).
			Bind(dbx.Params{"ws": run.workspace, "id": dst, "prefix": newPrefix, "end": prefixEnd(newPrefix)}).Execute(); err != nil {
			return nil, err
		}
		copied, err := loadRow(tx.DB(), dst)
		if err != nil {
			return nil, err
		}
		if err := addSubtree(tx, ancestorsOf(targetPath), totalsOf(copied)); err != nil {
			return nil, err
		}
		created = append(created, dst)
	}
	return created, nil
}

// discardStaged purges whatever the failed copy staged and returns the original error (with the cleanup's, if that failed too).
func discardStaged(app core.App, run *copyRun, cause error) error {
	var roots []string
	for _, src := range run.roots {
		roots = append(roots, run.newID[src.ID])
	}
	if err := app.RunInTransaction(func(tx core.App) error { return purgeRoots(tx, run.workspace, roots, blobs.AfterGrace) }); err != nil {
		return fmt.Errorf("%w (and the staged copy could not be removed: %v)", cause, err)
	}
	return cause
}
