// @file 002_items_schema.go
// @description Item model schema: items, tasks, blobs, file_versions, item_assets, jobs, user_item_state, activity, with indexes and access rules.
// Based on planneer@a73f6b2:backend/migrations/001_initial_schema.go (pages and tasks field definitions)
//
// Field and index definitions follow docs/architecture.md ("Data model"). Idempotent: it returns
// early when `items` exists. FTS tables and triggers live in 003_items_fts.go. There is no down migration.
// shares, file_requests and app_passwords have their own migrations (009, 011).
package migrations

import (
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/types"

	m "ganigeorgiev.com/pocketbase/pocketbase/migrations"
)

// Size limits, in characters for text fields and bytes for JSON fields.
const (
	docMax         = 10_000_000 // same ceiling as Planneer's page content
	docTextMax     = 10_000_000
	pathMax        = 10_000 // 16 bytes per ancestor ("/" + 15-char id): over 600 levels
	nameMax        = 255
	viewSettingMax = 100_000
)

// itemTypes mirrors the type registry (shared/item-types.json). `sheet` is reserved and unused.
var itemTypes = []string{"folder", "page", "tasks", "whiteboard", "sheet", "file"}

var systemFolders = []string{"pages", "tasks", "whiteboards", "journal", "inbox"}

var activityActions = []string{"created", "uploaded", "renamed", "moved", "versioned", "shared", "downloaded_via_link", "deleted", "restored"}

var jobStates = []string{"pending", "running", "done", "failed"}

// Job types are fixed here; `copy` is the asynchronous copy of large trees.
var jobTypes = []string{"thumbnail", "extract", "gc", "purge", "snapshot", "copy"}

func init() {
	m.Register(func(app core.App) error {
		if _, err := app.FindCollectionByNameOrId("items"); err == nil {
			return nil
		}

		users, err := app.FindCollectionByNameOrId("users")
		if err != nil {
			return err
		}
		workspaces, err := app.FindCollectionByNameOrId("workspaces")
		if err != nil {
			return err
		}

		// Phase 1: collections and fields, without rules. Order follows the relations; the two circular ones
		// (items.index, items.currentVersion) are added once their targets exist.
		blobs := newBlobs(workspaces)
		if err := app.Save(blobs); err != nil {
			return err
		}
		items := newItems(workspaces, users)
		if err := app.Save(items); err != nil {
			return err
		}
		fileVersions := newFileVersions(items, blobs, users)
		if err := app.Save(fileVersions); err != nil {
			return err
		}
		items.Fields.Add(
			&core.RelationField{Name: "index", CollectionId: items.Id, MaxSelect: 1},
			&core.RelationField{Name: "currentVersion", CollectionId: fileVersions.Id, MaxSelect: 1},
		)
		if err := app.Save(items); err != nil {
			return err
		}

		for _, c := range []*core.Collection{
			newTasks(workspaces, items, users),
			newItemAssets(items, blobs),
			newJobs(workspaces),
			newUserItemState(users, items),
			newActivity(workspaces, users),
		} {
			if err := app.Save(c); err != nil {
				return err
			}
		}

		// PocketBase's index parser mangles expression columns, so this one index is created with raw SQL.
		// It is not listed in the collection's indexes; later saves of `items` leave it alone.
		if _, err := app.DB().NewQuery(
			`CREATE INDEX IF NOT EXISTS idx_items_list_name ON items (workspace, parent, deleted, type = 'folder' DESC, name COLLATE NOCASE, id)`,
		).Execute(); err != nil {
			return err
		}

		return applyItemRules(app)
	}, nil)
}

func newItems(workspaces, users *core.Collection) *core.Collection {
	c := core.NewBaseCollection("items")
	c.Fields.Add(
		&core.AutodateField{Name: "created", OnCreate: true},
		&core.AutodateField{Name: "updated", OnCreate: true, OnUpdate: true},
		&core.RelationField{Name: "workspace", CollectionId: workspaces.Id, Required: true, MaxSelect: 1, CascadeDelete: true},
		&core.RelationField{Name: "createdBy", CollectionId: users.Id, MaxSelect: 1},
		&core.RelationField{Name: "updatedBy", CollectionId: users.Id, MaxSelect: 1},
		&core.SelectField{Name: "type", Required: true, MaxSelect: 1, Values: itemTypes},
		// A folder id, or '' for the workspace root. Text, not a relation: relations allow NULL and
		// the unique name index needs '' for root items.
		&core.TextField{Name: "parent", Max: 15},
		&core.TextField{Name: "name", Required: true, Min: 1, Max: nameMax},
		&core.TextField{Name: "path", Max: pathMax}, // server only
		&core.NumberField{Name: "order"},
		&core.TextField{Name: "icon", Max: 50},
		&core.TextField{Name: "color", Max: 20},
		&core.JSONField{Name: "cover", MaxSize: 2_000},
		&core.JSONField{Name: "tags", MaxSize: 10_000},
		&core.JSONField{Name: "doc", MaxSize: docMax},
		&core.TextField{Name: "docText", Max: docTextMax},
		&core.TextField{Name: "excerpt", Max: 500},
		&core.JSONField{Name: "previewStructured", MaxSize: 50_000},
		&core.JSONField{Name: "viewSettings", MaxSize: viewSettingMax},
		&core.NumberField{Name: "size", OnlyInt: true},
		&core.TextField{Name: "mime", Max: 255},
		&core.JSONField{Name: "meta", MaxSize: 100_000},
		&core.DateField{Name: "takenAt"},
		&core.TextField{Name: "thumbHash", Max: 200},
		&core.JSONField{Name: "thumbs", MaxSize: 10_000},
		&core.TextField{Name: "url", Max: 2_000},
		&core.NumberField{Name: "nativeCount", OnlyInt: true},
		&core.NumberField{Name: "lazyCount", OnlyInt: true},
		// ISO timestamp of the soft delete, or ''. deletedRoot is the id of the subtree root that was deleted, or ''.
		&core.TextField{Name: "deleted", Max: 40},
		&core.TextField{Name: "deletedRoot", Max: 15},
		&core.BoolField{Name: "hidden"},
		&core.SelectField{Name: "system", MaxSelect: 1, Values: systemFolders},
		&core.TextField{Name: "dailyNoteDate", Max: 20},
	)

	// The index definitions. Expressions and WHERE clauses are written exactly as the query planner must see them.
	c.AddIndex("idx_items_name", true, "workspace, parent, name COLLATE NOCASE", "deleted = ''")
	c.AddIndex("idx_items_list_updated", false, "workspace, parent, deleted, updated, id", "")
	c.AddIndex("idx_items_list_size", false, "workspace, parent, deleted, size, id", "")
	c.AddIndex("idx_items_type", false, "workspace, type, deleted", "")
	c.AddIndex("idx_items_path", false, "workspace, path", "")
	c.AddIndex("idx_items_sync", false, "workspace, type, nativeCount", "")
	c.AddIndex("idx_items_trash", false, "workspace, deleted", "deleted != ''")
	c.AddIndex("idx_items_media", false, "workspace, takenAt", "type = 'file' AND (mime LIKE 'image/%' OR mime LIKE 'video/%') AND deleted = ''")
	c.AddIndex("idx_items_type_mime", false, "workspace, type, mime, deleted", "")
	return c
}

func newTasks(workspaces, items, users *core.Collection) *core.Collection {
	c := core.NewBaseCollection("tasks")
	c.Fields.Add(
		&core.AutodateField{Name: "created", OnCreate: true},
		&core.AutodateField{Name: "updated", OnCreate: true, OnUpdate: true},
		&core.RelationField{Name: "workspace", CollectionId: workspaces.Id, Required: true, MaxSelect: 1, CascadeDelete: true},
		// The .dtasks file this task belongs to (Planneer's parentPageId).
		&core.RelationField{Name: "list", CollectionId: items.Id, Required: true, MaxSelect: 1, CascadeDelete: true},
		&core.TextField{Name: "title", Required: true, Min: 1, Max: 500},
		&core.EditorField{Name: "description", MaxSize: 100_000},
		&core.TextField{Name: "dueDate", Max: 20},
		&core.SelectField{Name: "priority", MaxSelect: 1, Values: []string{"Low", "Medium", "High"}},
		&core.TextField{Name: "sectionId", Max: 50},
		&core.BoolField{Name: "completed"},
		&core.TextField{Name: "completedAt", Max: 30},
		&core.JSONField{Name: "subtasks", MaxSize: 100_000},
		&core.JSONField{Name: "recurrence", MaxSize: 10_000},
		&core.BoolField{Name: "copySubtasksOnRecur"},
		&core.NumberField{Name: "order"},
		&core.TextField{Name: "tag"},
		&core.JSONField{Name: "linkedItems", MaxSize: 100_000},
		&core.RelationField{Name: "assignee", CollectionId: users.Id, MaxSelect: 1},
		&core.RelationField{Name: "createdBy", CollectionId: users.Id, MaxSelect: 1},
	)
	c.AddIndex("idx_tasks_list", false, "workspace, list, completed", "")
	c.AddIndex("idx_tasks_dueDate", false, "workspace, dueDate", "")
	c.AddIndex("idx_tasks_tag", false, "workspace, tag", "")
	return c
}

func newBlobs(workspaces *core.Collection) *core.Collection {
	c := core.NewBaseCollection("blobs")
	c.Fields.Add(
		&core.AutodateField{Name: "created", OnCreate: true},
		&core.AutodateField{Name: "updated", OnCreate: true, OnUpdate: true},
		&core.RelationField{Name: "workspace", CollectionId: workspaces.Id, Required: true, MaxSelect: 1, CascadeDelete: true},
		&core.TextField{Name: "sha256", Required: true, Min: 64, Max: 64, Pattern: `^[0-9a-f]{64}$`},
		&core.NumberField{Name: "size", OnlyInt: true, Min: types.Pointer(0.0)},
		&core.TextField{Name: "mime", Max: 255},
		// Global by hash (blobs/<sha[0:2]>/<sha>), so the same bytes are stored once across workspaces.
		&core.TextField{Name: "storageKey", Required: true, Max: 200},
		&core.NumberField{Name: "refCount", OnlyInt: true, Min: types.Pointer(0.0)},
	)
	c.AddIndex("idx_blobs_workspace_sha", true, "workspace, sha256", "")
	c.AddIndex("idx_blobs_sha", false, "sha256", "")
	// Serves the daily garbage-collection scan for unreferenced blobs.
	c.AddIndex("idx_blobs_refcount", false, "refCount, updated", "refCount = 0")
	return c
}

func newFileVersions(items, blobs, users *core.Collection) *core.Collection {
	c := core.NewBaseCollection("file_versions")
	c.Fields.Add(
		&core.AutodateField{Name: "created", OnCreate: true},
		&core.RelationField{Name: "item", CollectionId: items.Id, Required: true, MaxSelect: 1, CascadeDelete: true},
		&core.RelationField{Name: "blob", CollectionId: blobs.Id, Required: true, MaxSelect: 1},
		&core.NumberField{Name: "size", OnlyInt: true, Min: types.Pointer(0.0)},
		&core.TextField{Name: "mime", Max: 255},
		&core.RelationField{Name: "createdBy", CollectionId: users.Id, MaxSelect: 1},
		&core.TextField{Name: "label", Max: 200},
	)
	c.AddIndex("idx_file_versions_item", false, "item, created", "")
	c.AddIndex("idx_file_versions_blob", false, "blob", "")
	return c
}

func newItemAssets(items, blobs *core.Collection) *core.Collection {
	c := core.NewBaseCollection("item_assets")
	c.Fields.Add(
		&core.RelationField{Name: "item", CollectionId: items.Id, Required: true, MaxSelect: 1, CascadeDelete: true},
		&core.RelationField{Name: "blob", CollectionId: blobs.Id, Required: true, MaxSelect: 1},
	)
	c.AddIndex("idx_item_assets_unique", true, "item, blob", "")
	c.AddIndex("idx_item_assets_blob", false, "blob", "")
	return c
}

func newJobs(workspaces *core.Collection) *core.Collection {
	c := core.NewBaseCollection("jobs")
	c.Fields.Add(
		&core.AutodateField{Name: "created", OnCreate: true},
		&core.AutodateField{Name: "updated", OnCreate: true, OnUpdate: true},
		&core.RelationField{Name: "workspace", CollectionId: workspaces.Id, MaxSelect: 1, CascadeDelete: true},
		&core.SelectField{Name: "type", Required: true, MaxSelect: 1, Values: jobTypes},
		// What the job works on (an item id, a blob hash, ...). Together with type it deduplicates pending jobs.
		&core.TextField{Name: "target", Max: 200},
		&core.JSONField{Name: "payload", MaxSize: 100_000},
		&core.SelectField{Name: "state", Required: true, MaxSelect: 1, Values: jobStates},
		&core.NumberField{Name: "attempts", OnlyInt: true},
		&core.DateField{Name: "runAfter"},
		&core.TextField{Name: "error", Max: 2_000},
	)
	c.AddIndex("idx_jobs_claim", false, "state, runAfter", "")
	c.AddIndex("idx_jobs_pending_unique", true, "type, target", "state = 'pending'")
	return c
}

func newUserItemState(users, items *core.Collection) *core.Collection {
	c := core.NewBaseCollection("user_item_state")
	c.Fields.Add(
		&core.AutodateField{Name: "created", OnCreate: true},
		&core.AutodateField{Name: "updated", OnCreate: true, OnUpdate: true},
		&core.RelationField{Name: "user", CollectionId: users.Id, Required: true, MaxSelect: 1, CascadeDelete: true},
		&core.RelationField{Name: "item", CollectionId: items.Id, Required: true, MaxSelect: 1, CascadeDelete: true},
		&core.BoolField{Name: "starred"},
		&core.BoolField{Name: "pinned"},
		&core.DateField{Name: "lastOpened"},
	)
	c.AddIndex("idx_uis_unique", true, "user, item", "")
	c.AddIndex("idx_uis_item", false, "item", "")
	c.AddIndex("idx_uis_recent", false, "user, lastOpened", "")
	c.AddIndex("idx_uis_starred", false, "user, starred", "starred = 1")
	return c
}

func newActivity(workspaces, users *core.Collection) *core.Collection {
	c := core.NewBaseCollection("activity")
	c.Fields.Add(
		&core.AutodateField{Name: "created", OnCreate: true},
		&core.RelationField{Name: "workspace", CollectionId: workspaces.Id, Required: true, MaxSelect: 1, CascadeDelete: true},
		// A plain id, not a relation: entries must outlive a purged item, and purging must not scan this table.
		&core.TextField{Name: "item", Max: 15},
		&core.RelationField{Name: "actor", CollectionId: users.Id, MaxSelect: 1},
		&core.SelectField{Name: "action", Required: true, MaxSelect: 1, Values: activityActions},
		&core.JSONField{Name: "data", MaxSize: 10_000},
	)
	c.AddIndex("idx_activity_item", false, "item, created", "")
	c.AddIndex("idx_activity_ws", false, "workspace, created", "")
	return c
}
