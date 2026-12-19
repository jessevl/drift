// @file hooks.go
// @description Record hooks for the items and tasks collections: validation, paths, derived fields and counters on every create and update.
// Used by: internal/server (RegisterHooks).
//
// Generic record writes stay allowed for members (the sync engine uses them for native items), so every rule of the
// tree is enforced here, inside the same transaction as the write. Moves, copies and deletes go through the
// endpoints instead; the hooks reject attempts to do them with plain updates.
package items

import (
	"strings"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/hook"

	"drift/internal/activity"
	"drift/internal/assets"
	"drift/internal/doclog"
	"drift/internal/types"
)

// RegisterHooks binds the domain hooks and the daily trash purge.
func RegisterHooks(app core.App) {
	RegisterGuard(app)

	app.OnRecordCreateRequest("items").BindFunc(func(e *core.RecordRequestEvent) error {
		if e.Auth != nil && !e.HasSuperuserAuth() {
			e.Record.Set("createdBy", e.Auth.Id)
			e.Record.Set("updatedBy", e.Auth.Id)
		}
		return e.Next()
	})
	app.OnRecordUpdateRequest("items").BindFunc(func(e *core.RecordRequestEvent) error {
		if e.Auth != nil && !e.HasSuperuserAuth() {
			e.Record.Set("updatedBy", e.Auth.Id)
		}
		return e.Next()
	})

	app.OnRecordCreateExecute("items").Bind(&hook.Handler[*core.RecordEvent]{
		Id:   "drift_items_create",
		Func: inTransaction(onItemCreate),
	})
	app.OnRecordUpdateExecute("items").Bind(&hook.Handler[*core.RecordEvent]{
		Id:   "drift_items_update",
		Func: inTransaction(onItemUpdate),
	})

	registerMediaRevision(app)
	registerTaskHooks(app)
	registerWorkspaceHooks(app)
	registerPurgeJob(app)
}

// inTransaction runs a hook, and the database write it wraps, in one transaction.
// before runs ahead of the write and may return a func to run after it, with the same transaction.
func inTransaction(before func(tx core.App, rec *core.Record) (after func() error, err error)) func(*core.RecordEvent) error {
	return func(e *core.RecordEvent) error {
		original := e.App
		err := original.RunInTransaction(func(tx core.App) error {
			e.App = tx
			after, err := before(tx, e.Record)
			if err != nil {
				return err
			}
			if err := e.Next(); err != nil {
				return err
			}
			if after != nil {
				return after()
			}
			return nil
		})
		e.App = original
		return err
	}
}

// onItemCreate validates a new item, places it in the tree, and adds it to its ancestors' counters.
func onItemCreate(tx core.App, rec *core.Record) (func() error, error) {
	itemType := rec.GetString("type")
	if _, ok := types.ByType(itemType); !ok {
		return nil, errInvalid("Unknown item type %q", itemType)
	}

	workspace := rec.GetString("workspace")
	parent := rec.GetString("parent")
	path := rootPath
	if parent != "" {
		p, err := loadRow(tx.DB(), parent)
		if err != nil || !p.live() || p.Workspace != workspace {
			return nil, errNotFound("Parent folder not found")
		}
		if !p.isFolder() {
			return nil, errInvalid("The parent must be a folder")
		}
		if p.Index != "" && !acceptsInPageFolder(itemType, rec.GetString("index")) {
			return nil, errPageFoldersHoldPages()
		}
		path = p.childPath()
	}

	name, err := types.NormalizeName(itemType, rec.GetString("name"))
	if err != nil {
		return nil, errInvalid("Invalid name: %v", err)
	}
	name, err = newNamePicker(tx, workspace, parent).pick(itemType, false, name, ConflictSuffix, "")
	if err != nil {
		return nil, err
	}

	rec.Set("name", name)
	rec.Set("nameKey", nameKey(name))
	rec.Set("path", path)
	rec.Set("deleted", "")
	rec.Set("deletedRoot", "")
	// The server alone decides who edited an item; a new item was last edited by the person who made it.
	rec.Set("lastEditedBy", rec.GetString("createdBy"))
	if itemType == types.TypeBase {
		if err := checkBaseDoc(rec); err != nil {
			return nil, err
		}
		rec.Set("meta", newBaseMeta())
	}
	if itemType == types.TypeSmart {
		if err := prepareSmart(tx, rec); err != nil {
			return nil, err
		}
	}
	if itemType == types.TypeAlbum {
		if err := prepareAlbum(tx, rec); err != nil {
			return nil, err
		}
	}
	if types.IsNative(itemType) {
		rec.Set("size", deriveFields(rec))
	}

	t := totals{size: int64(rec.GetInt("size")), native: int64(rec.GetInt("nativeCount")), workspace: workspace}
	if !rec.GetBool("hidden") {
		t.child = 1
	}
	switch {
	case types.IsNative(itemType):
		t.native = 1
	case itemType == types.TypeFile && !rec.GetBool("hidden"): // WebDAV client junk is stored but not counted
		t.lazy = 1
	case itemType == types.TypeFolder && t.native == 0:
		t.lazy = 1
	}
	return func() error {
		if err := addSubtree(tx, ancestorsOf(path), t); err != nil {
			return err
		}
		if itemType == types.TypeFolder && parent == "" { // a new root folder may be the default Photos folder
			if err := syncPhotoScope(tx, workspace); err != nil {
				return err
			}
		}
		logActivity(tx.DB(), rec.GetString("createdBy"), activity.Created,
			&row{ID: rec.Id, Workspace: workspace, Type: itemType, Name: name, Hidden: rec.GetBool("hidden"), System: rec.GetString("system")}, parent, "", "")
		if types.IsNative(itemType) {
			if err := rebuildLinks(tx, rec.Id, workspace, docString(rec)); err != nil {
				return err
			}
		}
		if err := SyncItemTags(tx, rec.Id, workspace, rec.GetString("tags")); err != nil {
			return err
		}
		if types.IsNative(itemType) || strings.TrimSpace(rec.GetString("cover")) != "" {
			return assets.Rebuild(tx, rec.Id, workspace, referencedJSON(tx, rec), now())
		}
		return nil
	}, nil
}

// onItemUpdate validates an update against the stored row, keeps server-managed columns from being overwritten with
// stale values, and propagates size changes to the ancestors.
func onItemUpdate(tx core.App, rec *core.Record) (func() error, error) {
	cur, err := loadRow(tx.DB(), rec.Id)
	if err != nil {
		return nil, err
	}
	if !cur.live() {
		return nil, errInvalid("This item is in the trash; restore it first")
	}
	if rec.GetString("type") != cur.Type {
		return nil, errInvalid("The type of an item cannot change")
	}
	if rec.GetString("workspace") != cur.Workspace {
		return nil, errInvalid("An item cannot change workspace here")
	}
	if rec.GetString("parent") != cur.Parent {
		return nil, errInvalid("Use POST /api/items/move to move items")
	}

	// PocketBase writes every column, so values loaded earlier would overwrite counters changed since.
	rec.Set("path", cur.Path)
	rec.Set("deleted", "")
	rec.Set("deletedRoot", "")
	rec.Set("system", cur.System)
	rec.Set("index", cur.Index)
	rec.Set("nativeCount", cur.NativeCount)
	rec.Set("lazyCount", cur.LazyCount)
	rec.Set("childCount", cur.ChildCount)
	rec.Set("size", cur.Size)
	rec.Set("lastEditedBy", cur.LastEditedBy)

	renamed := rec.GetString("name") != cur.Name
	if renamed {
		if cur.isSystem() {
			return nil, errForbidden("System items cannot be renamed")
		}
		name, err := types.NormalizeName(cur.Type, rec.GetString("name"))
		if err != nil {
			return nil, errInvalid("Invalid name: %v", err)
		}
		if name, err = newNamePicker(tx, cur.Workspace, cur.Parent).pick(cur.Type, cur.isPageFolder(), name, ConflictError, cur.ID); err != nil {
			return nil, err
		}
		rec.Set("name", name)
		rec.Set("nameKey", nameKey(name))
	}

	var delta int64
	docChanged := false
	if cur.Type == types.TypeBase {
		// The counters in meta change by SQL deltas from the row writes; a stale copy loaded earlier must not win.
		if err := checkBaseDoc(rec); err != nil {
			return nil, err
		}
		rec.Set("meta", baseMetaOf(tx, cur.ID))
	}
	if cur.Type == types.TypeSmart {
		if err := prepareSmart(tx, rec); err != nil {
			return nil, err
		}
	}
	if cur.Type == types.TypeAlbum {
		if err := prepareAlbum(tx, rec); err != nil {
			return nil, err
		}
	}
	if cur.isNative() {
		newSize := deriveFields(rec)
		rec.Set("size", newSize)
		delta = newSize - cur.Size
		docChanged = rec.Original().GetString("doc") != rec.GetString("doc")
	}
	refsChanged := rec.Original().GetString("cover") != rec.GetString("cover") ||
		(cur.Type == types.TypeWhiteboard && rec.Original().GetString("thumbs") != rec.GetString("thumbs"))
	if actor := rec.GetString("updatedBy"); actor != "" && (renamed || docChanged) {
		rec.Set("lastEditedBy", actor)
	}
	tagsChanged := rec.Original().GetString("tags") != rec.GetString("tags")

	return func() error {
		if tagsChanged {
			if err := SyncItemTags(tx, cur.ID, cur.Workspace, rec.GetString("tags")); err != nil {
				return err
			}
		}
		if delta != 0 {
			if err := adjustSize(tx, ancestorsOf(cur.Path), delta); err != nil {
				return err
			}
		}
		if docChanged || refsChanged {
			if err := assets.Rebuild(tx, cur.ID, cur.Workspace, referencedJSON(tx, rec), now()); err != nil {
				return err
			}
		}
		if docChanged {
			if err := rebuildLinks(tx, cur.ID, cur.Workspace, docString(rec)); err != nil {
				return err
			}
			noteDocEdit(tx, cur, rec)
		}
		if renamed {
			after := *cur
			after.Name = rec.GetString("name")
			logActivity(tx.DB(), rec.GetString("updatedBy"), activity.Renamed, &after, cur.Parent, "", cur.Name)
			bumpEpoch()
			if cur.isFolder() && cur.Parent == "" { // a root folder may become or stop being the default Photos folder
				if err := syncPhotoScope(tx, cur.Workspace); err != nil {
					return err
				}
			}
			return syncNamesAfterRename(tx, cur, rec.GetString("name"))
		}
		return nil
	}, nil
}

// noteDocEdit tells the page history that a versioned document was saved: one map update, plus the activity row of a
// new editing session. Every write of a document passes here, whether it came from a patch, a full update or a restore.
func noteDocEdit(tx core.App, cur *row, rec *core.Record) {
	def, ok := types.ByType(cur.Type)
	if !ok || !def.Versioned {
		return
	}
	if t := doclog.Get(tx); t != nil {
		t.Touch(tx, doclog.Edit{
			Workspace: cur.Workspace, Item: cur.ID, Type: cur.Type, Name: rec.GetString("name"), Parent: cur.Parent,
			Actor: rec.GetString("updatedBy"), Original: rec.Original().GetString("doc"),
		})
	}
}
