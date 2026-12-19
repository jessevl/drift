// @file migrations_test.go
// @description Schema tests: every collection, field and index exists after a fresh migration, and re-running the migrations changes nothing.
// Based on planneer@a73f6b2:backend/migrations/migrations_test.go (which only logged names; these assert against the database)
package migrations_test

import (
	"sort"
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/testutil"
)

// wantFields lists the fields each collection must have (system fields such as id are implied).
var wantFields = map[string][]string{
	"users":             {"timezone", "theme", "preferences", "defaultWorkspace", "owner"},
	"workspaces":        {"name", "icon", "color", "owner", "isPersonal", "storageUsed", "rootCount", "created", "updated"},
	"workspace_members": {"user", "workspace", "role"},
	"items": {
		"workspace", "created", "updated", "createdBy", "updatedBy", "type", "parent", "name", "path", "order",
		"icon", "color", "cover", "tags", "doc", "docText", "excerpt", "previewStructured", "index", "viewSettings",
		"size", "mime", "currentVersion", "meta", "takenAt", "thumbHash", "thumbs", "url", "nativeCount", "lazyCount", "childCount",
		"deleted", "deletedRoot", "hidden", "system", "dailyNoteDate",
	},
	"tasks": {
		"workspace", "list", "title", "description", "dueDate", "priority", "sectionId", "completed", "completedAt",
		"subtasks", "recurrence", "copySubtasksOnRecur", "order", "tag", "linkedItems", "assignee", "createdBy",
	},
	"blobs":              {"workspace", "sha256", "size", "mime", "storageKey", "refCount"},
	"file_versions":      {"item", "blob", "size", "mime", "createdBy", "created", "label"},
	"item_assets":        {"item", "blob"},
	"doc_versions":       {"item", "blob", "hash", "size", "kind", "label", "createdBy", "editors", "blocks", "textLen", "created"},
	"doc_version_assets": {"version", "blob"},
	"item_links":         {"workspace", "source", "target"},
	"jobs":               {"workspace", "type", "target", "payload", "state", "attempts", "runAfter", "error"},
	"user_item_state":    {"user", "item", "starred", "lastOpened"},
	"activity":           {"workspace", "item", "actor", "action", "data", "created"},
	"app_passwords":      {"user", "name", "hash", "lastUsed", "created"},
	"base_rows":          {"workspace", "base", "order", "data", "calc", "hlc", "parentRow", "seq", "bytes", "search", "deleted", "createdBy", "updatedBy", "created", "updated"},
	"base_row_events":    {"base", "row", "actor", "field", "before", "after", "created"},
}

// wantIndexes lists every index of the original schema plus the supporting indexes this step adds. Migration 005
// dropped idx_items_type (a prefix of idx_items_type_mime and idx_items_sync once `deleted` left the key).
var wantIndexes = map[string][]string{
	"items": {
		"idx_items_namekey", "idx_items_list_name", "idx_items_list_updated", "idx_items_list_size", "idx_items_list_created", "idx_items_list_kind",
		"idx_items_path", "idx_items_sync", "idx_items_media", "idx_items_type_mime",
	},
	"tasks":              {"idx_tasks_list", "idx_tasks_dueDate", "idx_tasks_tag"},
	"blobs":              {"idx_blobs_workspace_sha", "idx_blobs_sha", "idx_blobs_refcount"},
	"file_versions":      {"idx_file_versions_item", "idx_file_versions_blob"},
	"item_assets":        {"idx_item_assets_unique", "idx_item_assets_blob"},
	"doc_versions":       {"idx_doc_versions_item", "idx_doc_versions_blob"},
	"doc_version_assets": {"idx_doc_version_assets_unique", "idx_doc_version_assets_blob"},
	"item_links":         {"idx_item_links_unique", "idx_item_links_target"},
	"jobs":               {"idx_jobs_claim", "idx_jobs_pending_unique"},
	"user_item_state":    {"idx_uis_unique", "idx_uis_item", "idx_uis_recent", "idx_uis_starred"},
	"activity":           {"idx_activity_item", "idx_activity_ws"},
	"base_rows":          {"idx_base_rows_order", "idx_base_rows_updated", "idx_base_rows_parent", "idx_base_rows_ws"},
	"base_row_events":    {"idx_base_row_events_row"},
}

var wantSQLObjects = []string{
	"items_fts", "items_name_fts", "tasks_fts",
	"base_links", "idx_base_links_target", "base_index_usage", "items_fts_ai", "items_fts_ad", "items_fts_au", "tasks_fts_ai", "tasks_fts_ad", "tasks_fts_au",
	"base_imports", "idx_base_imports_created", "base_import_prev",
}

func TestFreshDatabaseHasEveryCollectionFieldAndIndex(t *testing.T) {
	app := testutil.NewApp(t)

	for name, fields := range wantFields {
		col, err := app.FindCollectionByNameOrId(name)
		if err != nil {
			t.Errorf("collection %s missing: %v", name, err)
			continue
		}
		for _, f := range fields {
			if col.Fields.GetByName(f) == nil {
				t.Errorf("%s.%s missing", name, f)
			}
		}
	}

	for table, names := range wantIndexes {
		have := sqliteNames(t, app, "index", table)
		for _, idx := range names {
			if !have[idx] {
				t.Errorf("index %s on %s missing", idx, table)
			}
		}
	}

	for _, obj := range wantSQLObjects {
		var n int
		if err := app.DB().NewQuery("SELECT COUNT(*) FROM sqlite_master WHERE name = {:n}").Bind(dbx.Params{"n": obj}).Row(&n); err != nil || n == 0 {
			t.Errorf("sqlite object %s missing (%v)", obj, err)
		}
	}

	// sharing_test.go checks the shape of these.
	for _, name := range []string{"shares", "file_requests"} {
		if _, err := app.FindCollectionByNameOrId(name); err != nil {
			t.Errorf("collection %s is missing", name)
		}
	}
}

func TestItemParentIsATextFieldNotARelation(t *testing.T) {
	app := testutil.NewApp(t)
	col, _ := app.FindCollectionByNameOrId("items")
	if _, isText := col.Fields.GetByName("parent").(*core.TextField); !isText {
		t.Fatal("items.parent must be a text field: relations allow NULL and the name index needs ''")
	}
	if ws, ok := col.Fields.GetByName("workspace").(*core.RelationField); !ok || !ws.CascadeDelete {
		t.Fatal("items.workspace must be a relation with cascade delete")
	}
}

// Running every migration a second time must change neither the schema nor the data.
func TestMigrationsAreIdempotent(t *testing.T) {
	app := testutil.NewApp(t)
	before := schemaSnapshot(t, app)

	user := testutil.CreateUser(t, app, "keep@example.com")
	ws := testutil.CreateWorkspace(t, app, user, "Keep")
	testutil.CreateItem(t, app, ws, "", "survivor.txt", "file")

	res, err := app.DB().NewQuery("DELETE FROM _migrations WHERE file LIKE '0%.go'").Execute()
	if err != nil {
		t.Fatal(err)
	}
	if n, _ := res.RowsAffected(); n < 3 {
		t.Fatalf("expected the Drift migrations to be recorded as applied, only %d rows removed", n)
	}
	if err := app.RunAllMigrations(); err != nil {
		t.Fatalf("second run failed: %v", err)
	}

	if after := schemaSnapshot(t, app); !equal(before, after) {
		t.Fatalf("schema changed on re-run:\nbefore: %v\nafter:  %v", before, after)
	}
	if _, err := app.FindFirstRecordByFilter("items", "name = 'survivor.txt'"); err != nil {
		t.Fatalf("data lost on re-run: %v", err)
	}
}

// sqliteNames returns the names of sqlite_master objects of kind on table.
func sqliteNames(t testing.TB, app core.App, kind, table string) map[string]bool {
	t.Helper()
	var rows []struct {
		Name string `db:"name"`
	}
	err := app.DB().NewQuery("SELECT name FROM sqlite_master WHERE type = {:k} AND tbl_name = {:t}").
		Bind(dbx.Params{"k": kind, "t": table}).All(&rows)
	if err != nil {
		t.Fatal(err)
	}
	out := map[string]bool{}
	for _, r := range rows {
		out[r.Name] = true
	}
	return out
}

// schemaSnapshot is every table, index, trigger and view definition, sorted.
func schemaSnapshot(t testing.TB, app core.App) []string {
	t.Helper()
	var rows []struct {
		SQL string `db:"sql"`
	}
	if err := app.DB().NewQuery("SELECT COALESCE(sql, name) AS sql FROM sqlite_master WHERE name NOT LIKE '\\_%' ESCAPE '\\' AND name NOT LIKE 'sqlite_%'").All(&rows); err != nil {
		t.Fatal(err)
	}
	out := make([]string, len(rows))
	for i, r := range rows {
		out[i] = r.SQL
	}
	sort.Strings(out)
	return out
}

func equal(a, b []string) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if a[i] != b[i] {
			return false
		}
	}
	return true
}
