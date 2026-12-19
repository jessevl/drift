// @file copy.go
// @description Deep copy of items into a folder: folders recursively, native documents duplicated, task rows duplicated.
// Used by: POST /api/items/copy.
//
// Copies are made with plain SQL inserts (FTS triggers still fire), in one transaction, and each copied root is added
// to its new ancestors' counters once. File copies are new version rows pointing at the same blobs; no bytes move.
package items

import (
	"fmt"
	"sort"
	"strings"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/assets"
	"drift/internal/blobs"
	"drift/internal/namekey"
	"drift/internal/smart"
	"drift/internal/types"
)

// MaxSyncCopyItems is the largest copy done inside the request; bigger ones run as a `copy` job (copyjob.go).
const MaxSyncCopyItems = 1000

// Progress reports how many of the total items a copy has inserted so far.
type Progress func(done, total int)

// Copy duplicates the items into the target folder inside the request and returns the new root ids, in the order of
// ids. Name clashes in the target always get a numeric suffix ("Budget (2).dpage"). Copies of more than
// MaxSyncCopyItems items are refused with 413: the endpoint sends those to the job queue (CountCopy decides).
func Copy(app core.App, actor string, ids []string, target string) ([]string, error) {
	return copyTree(app, actor, ids, target, MaxSyncCopyItems, nil)
}

// CopyAll is Copy without the size limit, for callers that must answer after the copy exists (WebDAV COPY has no
// way to say "queued"). A very large copy holds the database write lock for its duration.
func CopyAll(app core.App, actor string, ids []string, target string) ([]string, error) {
	return copyTree(app, actor, ids, target, 0, nil)
}

// CountCopy returns how many items copying ids would create: each root plus its live descendants.
func CountCopy(app core.App, ids []string) (int, error) {
	roots, err := loadBatch(app.DB(), ids)
	if err != nil {
		return 0, err
	}
	total := len(roots)
	for _, root := range roots {
		if !root.isFolder() {
			continue
		}
		var n int
		prefix := root.childPath()
		err := app.DB().NewQuery("SELECT COUNT(*) FROM items WHERE workspace = {:ws} AND deleted = '' AND path >= {:prefix} AND path < {:end}").
			Bind(dbx.Params{"ws": root.Workspace, "prefix": prefix, "end": prefixEnd(prefix)}).Row(&n)
		if err != nil {
			return 0, fmt.Errorf("count the subtree of %s: %w", root.ID, err)
		}
		total += n
	}
	return total, nil
}

// ValidateCopy runs the checks a copy would fail on early (missing items, bad target, folder into itself), so a
// request that will be queued can still answer with the error right away.
func ValidateCopy(app core.App, ids []string, target string) error {
	roots, err := loadBatch(app.DB(), ids)
	if err != nil {
		return err
	}
	_, targetRow, err := resolveTarget(app.DB(), roots[0].Workspace, target)
	if err != nil {
		return err
	}
	return checkNoCycles(roots, targetRow)
}

// copySource is one item to copy; isRoot marks the items the caller named (their descendants follow).
type copySource struct {
	row    *row
	isRoot bool
}

// copyPlan is what a copy will do: the validated roots, the target and every item to insert.
type copyPlan struct {
	roots     []*row
	workspace string
	targetID  string
	targetRow *row
	// targetPath is the path value of the target's children ("/" for the workspace root).
	targetPath string
	// all lists each root and its live descendants, parents before children.
	all []copySource
}

// planCopy validates the request and lists the items to copy (limit 0 means no size limit).
func planCopy(db dbx.Builder, ids []string, target string, limit int) (*copyPlan, error) {
	roots, err := loadBatch(db, ids)
	if err != nil {
		return nil, err
	}
	p := &copyPlan{roots: roots, workspace: roots[0].Workspace}
	p.targetPath, p.targetRow, err = resolveTarget(db, p.workspace, target)
	if err != nil {
		return nil, err
	}
	if p.targetRow != nil {
		p.targetID = p.targetRow.ID
	}
	if err := checkNoCycles(roots, p.targetRow); err != nil {
		return nil, err
	}
	if err := checkPageFolderTarget(roots, p.targetRow); err != nil {
		return nil, err
	}

	for _, root := range roots {
		p.all = append(p.all, copySource{root, true})
		if !root.isFolder() {
			continue
		}
		var descendants []row
		prefix := root.childPath()
		if err := db.NewQuery("SELECT " + rowColumns + " FROM items WHERE workspace = {:ws} AND deleted = '' AND path >= {:prefix} AND path < {:end}").
			Bind(dbx.Params{"ws": p.workspace, "prefix": prefix, "end": prefixEnd(prefix)}).All(&descendants); err != nil {
			return nil, err
		}
		for i := range descendants {
			p.all = append(p.all, copySource{&descendants[i], false})
		}
		if limit > 0 && len(p.all) > limit {
			break
		}
	}
	if limit > 0 && len(p.all) > limit {
		return nil, errTooLarge("Copying more than %d items needs the asynchronous copy", limit)
	}
	// Parents before children, so every new path can be derived from the parent's.
	sort.SliceStable(p.all, func(i, j int) bool { return len(p.all[i].row.Path) < len(p.all[j].row.Path) })
	return p, nil
}

// copyRun carries the state of one copy across the chunks that insert it.
type copyRun struct {
	*copyPlan
	actor, stamp string
	progress     Progress
	done         int
	newID        map[string]string
	// newChildPath maps a new id to the path value of its children.
	newChildPath map[string]string
	// stage inserts the copy as hidden trash (see copystage.go) instead of in place.
	stage bool
	// rootOf maps a staged item's new id to the new id of the copy root it belongs to.
	rootOf map[string]string
	picker *namePicker
}

func newCopyRun(p *copyPlan, actor string, stage bool, progress Progress) *copyRun {
	r := &copyRun{copyPlan: p, actor: actor, stamp: dbTime(now()), progress: progress, stage: stage,
		newID: make(map[string]string, len(p.all)), newChildPath: make(map[string]string, len(p.all)), rootOf: map[string]string{}}
	for _, s := range p.all {
		r.newID[s.row.ID] = newIDString()
	}
	return r
}

// copyTree is Copy with a size limit (0 means none) and a progress callback.
func copyTree(app core.App, actor string, ids []string, target string, limit int, progress Progress) ([]string, error) {
	if limit == 0 {
		// A big copy goes in chunks into hidden staging and moves into place at the end (copystage.go).
		if n, err := CountCopy(app, ids); err == nil && n > MaxSyncCopyItems {
			return copyStaged(app, actor, ids, target, progress)
		}
	}
	var created []string
	err := app.RunInTransaction(func(tx core.App) error {
		p, err := planCopy(tx.DB(), ids, target, limit)
		if err != nil {
			return err
		}
		if progress != nil {
			progress(0, len(p.all))
		}
		run := newCopyRun(p, actor, false, progress)
		run.picker = newNamePicker(tx, p.workspace, p.targetID)
		if err := copyChunk(tx, run, p.all); err != nil {
			return err
		}
		for _, root := range p.roots {
			copied, err := loadRow(tx.DB(), run.newID[root.ID])
			if err != nil {
				return err
			}
			if err := addSubtree(tx, ancestorsOf(p.targetPath), totalsOf(copied)); err != nil {
				return err
			}
			created = append(created, copied.ID)
		}
		if progress != nil {
			progress(len(p.all), len(p.all))
		}
		return nil
	})
	if err == nil {
		smart.Touch("") // copies are SQL inserts: no record hook tells the smart-folder cache
	}
	return created, err
}

// copyChunk inserts the copies of the given items (parents before children, parents inserted by this or an earlier
// chunk) with everything that hangs on them: task rows, album members, file versions, asset and link rows, base rows
// and tags. Every one of those depends only on its own item, so a copy can be cut into chunks anywhere.
func copyChunk(tx core.App, run *copyRun, chunk []copySource) error {
	var listIDs, baseCopies []string
	files := map[string]string{}   // source file id -> copy id
	natives := map[string]string{} // source native id -> copy id
	albums := map[string]string{}  // source album id -> copy id
	copied := make([]string, 0, len(chunk))
	for _, s := range chunk {
		src := s.row
		dst := run.newID[src.ID]
		if run.progress != nil && run.done > 0 && run.done%progressEvery == 0 {
			run.progress(run.done, len(run.all))
		}
		run.done++

		path, parent, name := run.targetPath, run.targetID, src.Name
		if run.stage {
			path, parent = rootPath, "" // staged copies hang off no folder: a root is a hidden trash root
		}
		override := map[string]any{
			"id": dst, "created": run.stamp, "updated": run.stamp,
			"createdBy": run.actor, "updatedBy": run.actor, "lastEditedBy": run.actor, "system": "", "deleted": "", "deletedRoot": "",
			"index": run.newID[src.Index], "currentVersion": "",
		}
		switch {
		case s.isRoot && run.stage:
			run.rootOf[dst] = dst
			override["hidden"] = 1 // a trash root the trash view leaves out; the move into place clears it
		case s.isRoot:
			var err error
			if name, err = run.picker.pick(src.Type, src.isPageFolder(), src.Name, ConflictSuffix, ""); err != nil {
				return err
			}
		default:
			parent = run.newID[src.Parent]
			path = run.newChildPath[parent]
			run.rootOf[dst] = run.rootOf[parent]
		}
		if run.stage {
			override["deleted"], override["deletedRoot"] = run.stamp, run.rootOf[dst]
		}
		override["parent"], override["path"], override["name"] = parent, path, name
		override["nameKey"] = namekey.Key(name)
		run.newChildPath[dst] = path + dst + "/"
		if err := copyItemRow(tx, src.ID, override); err != nil {
			return err
		}
		copied = append(copied, dst)

		switch {
		case src.Type == types.TypeTasks:
			listIDs = append(listIDs, src.ID)
			natives[src.ID] = dst
		case src.Type == types.TypeFile:
			files[src.ID] = dst
		case src.isNative():
			natives[src.ID] = dst
			if src.Type == types.TypeAlbum {
				albums[src.ID] = dst
			}
			if src.Type == types.TypeBase {
				if err := copyBaseRows(tx, src.ID, dst); err != nil {
					return fmt.Errorf("copy the rows of base %s: %w", src.ID, err)
				}
				baseCopies = append(baseCopies, dst)
			}
		}
	}
	if err := copyAlbumItems(tx, albums, run.actor, run.stamp); err != nil {
		return err
	}
	if err := copyTasks(tx, listIDs, run.newID, run.actor, run.stamp); err != nil {
		return err
	}
	if err := copyFileData(tx, files, run.actor, run.stamp); err != nil {
		return err
	}
	for _, dst := range natives {
		var doc, itemType, thumbs string
		if err := tx.DB().NewQuery("SELECT COALESCE(doc, '') || char(10) || COALESCE(cover, ''), type, COALESCE(thumbs, '') FROM items WHERE id = {:id}").Bind(dbx.Params{"id": dst}).Row(&doc, &itemType, &thumbs); err != nil {
			return err
		}
		if err := assets.Rebuild(tx, dst, run.workspace, doc+"\n"+thumbnailReferences(itemType, thumbs), now()); err != nil { // the copies reference the same blobs
			return err
		}
		if err := rebuildLinks(tx, dst, run.workspace, doc); err != nil { // (a cover holds no links, so the cover text is harmless here)
			return err
		}
	}
	for _, dst := range baseCopies { // their rows' attachments and links, which the document alone does not show
		if err := RefreshBaseDerived(tx, dst); err != nil {
			return err
		}
	}
	return syncCopiedTags(tx, run.workspace, copied)
}

// progressEvery is how many inserted items pass between two progress reports.
const progressEvery = 100

// copyItemRow inserts a copy of an items row with the given columns replaced.
func copyItemRow(tx core.App, srcID string, override map[string]any) error {
	return copyRow(tx, "items", "id = {:id}", dbx.Params{"id": srcID}, override)
}

// copyRow reads one row as text and inserts it again with columns overridden. Text values convert back through
// the column affinity, so numbers, booleans and JSON survive unchanged.
func copyRow(tx core.App, table, where string, params dbx.Params, override map[string]any) error {
	var rows []dbx.NullStringMap
	if err := tx.DB().NewQuery("SELECT * FROM " + table + " WHERE " + where).Bind(params).All(&rows); err != nil {
		return err
	}
	for _, r := range rows {
		cols := make([]string, 0, len(r))
		marks := make([]string, 0, len(r))
		values := dbx.Params{}
		for col, v := range r {
			if table == "items" && col == "takenLocal" {
				continue // generated from takenAt and takenOffset (migration 040a); SQLite refuses an INSERT into it
			}
			cols = append(cols, "`"+col+"`")
			marks = append(marks, "{:c_"+col+"}")
			if o, ok := override[col]; ok {
				values["c_"+col] = o
			} else if v.Valid {
				values["c_"+col] = v.String
			} else {
				values["c_"+col] = nil
			}
		}
		q := "INSERT INTO " + table + " (" + strings.Join(cols, ",") + ") VALUES (" + strings.Join(marks, ",") + ")"
		if _, err := tx.DB().NewQuery(q).Bind(values).Execute(); err != nil {
			return err
		}
	}
	return nil
}

// copyTasks duplicates the task rows of the copied lists, pointing them at the new lists.
func copyTasks(tx core.App, lists []string, newIDs map[string]string, actor, stamp string) error {
	if len(lists) == 0 {
		return nil
	}
	in, params := inClause("list", lists)
	var tasks []struct {
		ID   string `db:"id"`
		List string `db:"list"`
	}
	if err := tx.DB().NewQuery("SELECT id, list FROM tasks WHERE " + in).Bind(params).All(&tasks); err != nil {
		return err
	}
	for _, t := range tasks {
		id := newIDString()
		if err := copyRow(tx, "tasks", "id = {:id}", dbx.Params{"id": t.ID}, map[string]any{
			"id": id, "list": newIDs[t.List], "created": stamp, "updated": stamp, "createdBy": actor,
		}); err != nil {
			return err
		}
		// The copy is inserted with SQL, so no hook indexed its tags.
		var ws, tag string
		if err := tx.DB().NewQuery("SELECT workspace, COALESCE(tag, '') FROM tasks WHERE id = {:id}").Bind(dbx.Params{"id": id}).Row(&ws, &tag); err != nil {
			return err
		}
		if err := SyncTaskTags(tx, id, ws, tag); err != nil {
			return err
		}
	}
	return nil
}

// copyFileData gives each copied file its own version rows and thumbnail asset rows, pointing at the same blobs,
// and takes a reference on each blob for every row it adds.
func copyFileData(tx core.App, files map[string]string, actor, stamp string) error {
	if len(files) == 0 {
		return nil
	}
	sources := make([]string, 0, len(files))
	for src := range files {
		sources = append(sources, src)
	}
	in, params := inClause("item", sources)

	var versions []struct {
		ID   string `db:"id"`
		Item string `db:"item"`
		Blob string `db:"blob"`
	}
	if err := tx.DB().NewQuery("SELECT id, item, blob FROM file_versions WHERE " + in + " ORDER BY created, id").Bind(params).All(&versions); err != nil {
		return err
	}
	versionID := make(map[string]string, len(versions))
	for _, v := range versions {
		versionID[v.ID] = newIDString()
		if err := copyRow(tx, "file_versions", "id = {:id}", dbx.Params{"id": v.ID}, map[string]any{
			"id": versionID[v.ID], "item": files[v.Item], "created": stamp, "createdBy": actor,
		}); err != nil {
			return err
		}
		if err := blobs.AdjustRef(tx, v.Blob, +1, now()); err != nil {
			return err
		}
	}
	// Point each copy at the version that corresponds to its source's current one.
	for src, dst := range files {
		var current string
		if err := tx.DB().NewQuery("SELECT currentVersion FROM items WHERE id = {:id}").Bind(dbx.Params{"id": src}).Row(&current); err != nil {
			return err
		}
		if mapped := versionID[current]; mapped != "" {
			if _, err := tx.DB().NewQuery("UPDATE items SET currentVersion = {:v} WHERE id = {:id}").Bind(dbx.Params{"v": mapped, "id": dst}).Execute(); err != nil {
				return err
			}
		}
	}

	var assetRows []struct {
		Item string `db:"item"`
		Blob string `db:"blob"`
	}
	if err := tx.DB().NewQuery("SELECT item, blob FROM item_assets WHERE " + in).Bind(params).All(&assetRows); err != nil {
		return err
	}
	for _, a := range assetRows {
		if _, err := tx.DB().NewQuery("INSERT INTO item_assets (id, item, blob) VALUES ({:id}, {:item}, {:blob})").
			Bind(dbx.Params{"id": newIDString(), "item": files[a.Item], "blob": a.Blob}).Execute(); err != nil {
			return err
		}
		if err := blobs.AdjustRef(tx, a.Blob, +1, now()); err != nil {
			return err
		}
	}
	return nil
}
