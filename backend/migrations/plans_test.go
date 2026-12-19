// @file plans_test.go
// @description Query-plan tests: the hot queries of the item model must be answered from an index, never by a table scan.
//
// The SQL here is the shape the code must use (counters and moves, sync, listings, benchmarks). A different shape can silently stop using the index, so change these tests together with the query.
package migrations_test

import (
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/testutil"
)

var planParams = dbx.Params{
	"ws": "w", "parent": "p", "name": "a", "id": "i", "updated": "2026-01-01 00:00:00.000Z",
	"size": 5, "prefix": "/a/b/", "user": "u", "list": "l", "day": "2026-10-11", "key": "2026-01-01 00:00:00.000Z", "blob": "b", "type": "file",
}

func TestQueryPlansUseIndexes(t *testing.T) {
	app := testutil.NewApp(t)

	tests := []struct {
		name  string
		query string
		// index must appear in the plan; mustSeek lists the plan fragments that prove a seek (not just a scan of the index).
		index    string
		mustSeek string
		// ordered queries must not need a sort pass.
		noSort bool
	}{
		{
			name: "folder listing by name, folders first, after a cursor",
			query: `SELECT id, name FROM items
				WHERE workspace={:ws} AND parent={:parent} AND deleted='' AND (type = 'folder' AND "index" = '') = 1 AND (nameSort, id) > ({:name}, {:id})
				ORDER BY nameSort, id LIMIT 50`,
			index: "idx_items_list_name", mustSeek: "workspace=? AND parent=?", noSort: true,
		},
		{
			name: "file listing by name, after a cursor",
			query: `SELECT id, name FROM items
				WHERE workspace={:ws} AND parent={:parent} AND deleted='' AND (type = 'folder' AND "index" = '') = 0 AND (nameSort, id) > ({:name}, {:id})
				ORDER BY nameSort, id LIMIT 50`,
			index: "idx_items_list_name", mustSeek: "workspace=? AND parent=?", noSort: true,
		},
		{
			name: "first page of a listing by name",
			query: `SELECT id, name FROM items WHERE workspace={:ws} AND parent={:parent} AND deleted=''
				ORDER BY (type = 'folder' AND "index" = '') DESC, nameSort, id LIMIT 50`,
			index: "idx_items_list_name", mustSeek: "workspace=? AND parent=?", noSort: true,
		},
		{
			name: "folders by updated, ascending, after a cursor",
			query: `SELECT id FROM items WHERE workspace={:ws} AND parent={:parent} AND deleted='' AND (type = 'folder' AND "index" = '') = 1 AND (updated, id) > ({:updated}, {:id})
				ORDER BY updated, id LIMIT 50`,
			index: "idx_items_list_updated", mustSeek: "(updated,id)>(?,?)", noSort: true,
		},
		{
			name: "files by updated, descending, after a cursor",
			query: `SELECT id FROM items WHERE workspace={:ws} AND parent={:parent} AND deleted='' AND (type = 'folder' AND "index" = '') = 0 AND (updated, id) < ({:updated}, {:id})
				ORDER BY updated DESC, id DESC LIMIT 50`,
			index: "idx_items_list_updated", mustSeek: "(updated,id)<(?,?)", noSort: true,
		},
		{
			name: "first page of the files by updated",
			query: `SELECT id FROM items WHERE workspace={:ws} AND parent={:parent} AND deleted='' AND (type = 'folder' AND "index" = '') = 0
				ORDER BY updated, id LIMIT 50`,
			index: "idx_items_list_updated", mustSeek: "workspace=? AND parent=?", noSort: true,
		},
		{
			name: "folders by size, after a cursor",
			query: `SELECT id FROM items WHERE workspace={:ws} AND parent={:parent} AND deleted='' AND (type = 'folder' AND "index" = '') = 1 AND (size, id) > ({:size}, {:id})
				ORDER BY size, id LIMIT 50`,
			index: "idx_items_list_size", mustSeek: "(size,id)>(?,?)", noSort: true,
		},
		{
			name: "files by size, descending, after a cursor",
			query: `SELECT id FROM items WHERE workspace={:ws} AND parent={:parent} AND deleted='' AND (type = 'folder' AND "index" = '') = 0 AND (size, id) < ({:size}, {:id})
				ORDER BY size DESC, id DESC LIMIT 50`,
			index: "idx_items_list_size", mustSeek: "(size,id)<(?,?)", noSort: true,
		},
		{
			name: "files by created, descending, after a cursor",
			query: `SELECT id FROM items WHERE workspace={:ws} AND parent={:parent} AND deleted='' AND (type = 'folder' AND "index" = '') = 0 AND (created, id) < ({:updated}, {:id})
				ORDER BY created DESC, id DESC LIMIT 50`,
			index: "idx_items_list_created", mustSeek: "(created,id)<(?,?)", noSort: true,
		},
		{
			name: "folders by created, ascending, first page",
			query: `SELECT id FROM items WHERE workspace={:ws} AND parent={:parent} AND deleted='' AND (type = 'folder' AND "index" = '') = 1
				ORDER BY created, id LIMIT 50`,
			index: "idx_items_list_created", mustSeek: "workspace=? AND parent=?", noSort: true,
		},
		{
			name: "files by kind, after a cursor",
			query: `SELECT id FROM items WHERE workspace={:ws} AND parent={:parent} AND deleted='' AND (type = 'folder' AND "index" = '') = 0 AND (type, nameSort, id) > ({:type}, {:name}, {:id})
				ORDER BY type, nameSort, id LIMIT 50`,
			index: "idx_items_list_kind", mustSeek: "workspace=? AND parent=?", noSort: true,
		},
		{
			name: "files by kind, descending, first page",
			query: `SELECT id FROM items WHERE workspace={:ws} AND parent={:parent} AND deleted='' AND (type = 'folder' AND "index" = '') = 0
				ORDER BY type DESC, nameSort DESC, id DESC LIMIT 50`,
			index: "idx_items_list_kind", mustSeek: "workspace=? AND parent=?", noSort: true,
		},
		{
			name:  "subtree by path range",
			query: `SELECT id FROM items WHERE workspace={:ws} AND path >= {:prefix} AND path < {:prefix} || char(0x10FFFF)`,
			index: "idx_items_path", mustSeek: "workspace=? AND path>? AND path<?",
		},
		{
			// A single OR query only prefix-seeks on workspace and walks every item; two branches seek on type.
			name:  "sync set: native items",
			query: `SELECT id FROM items WHERE workspace={:ws} AND deleted='' AND type IN ('page','tasks','whiteboard','sheet')`,
			index: "idx_items_type_mime", mustSeek: "workspace=? AND type=?",
		},
		{
			// Folders that hold native items or no bytes at all (a new, empty folder): the OR is filtered after the seek on type.
			name:  "sync set: folders that contain native items or are empty",
			query: `SELECT id FROM items WHERE workspace={:ws} AND deleted='' AND type = 'folder' AND (nativeCount > 0 OR size = 0)`,
			index: "idx_items_type_mime", mustSeek: "workspace=? AND type=?",
		},
		{
			// purgeRoots: the subtree of one trash root by path range, narrowed by deletedRoot (no index starts there).
			name:  "purge: the subtree of a trash root",
			query: `SELECT id FROM items WHERE workspace={:ws} AND deleted != '' AND deletedRoot = {:id} AND (id = {:id} OR (path >= {:prefix} AND path < {:prefix} || char(0x10FFFF)))`,
			index: "idx_items_path", mustSeek: "workspace=? AND path>? AND path<?",
		},
		{
			name: "media timeline, newest first",
			query: `SELECT id FROM items WHERE workspace={:ws} AND type = 'file' AND (mime LIKE 'image/%' OR mime LIKE 'video/%') AND deleted = ''
				ORDER BY takenLocal DESC LIMIT 50`,
			index: "idx_items_media_local", mustSeek: "workspace=?", noSort: true,
		},
		{
			name: "filtered tile listing by name (kinds; the kind index serves it since the type is fixed)",
			query: `SELECT id, name FROM items WHERE workspace={:ws} AND parent={:parent} AND deleted='' AND hidden = 0 AND (type = 'folder' AND "index" = '') = 0
				AND (type = 'file' AND (mime LIKE 'image/%' OR name LIKE '%.jpg' ESCAPE '\\'))
				AND (nameSort, id) > ({:name}, {:id}) ORDER BY nameSort, id LIMIT 201`,
			index: "idx_items_list_kind", mustSeek: "workspace=? AND parent=?", noSort: true,
		},
		{
			name: "trash roots, newest first, after a cursor",
			query: `SELECT id FROM items WHERE workspace={:ws} AND deleted != '' AND deletedRoot = id AND (deleted, id) < ({:key}, {:id})
				ORDER BY deleted DESC, id DESC LIMIT 201`,
			index: "idx_items_trash_roots", mustSeek: "workspace=?", noSort: true,
		},
		{
			name: "trash roots, deleted longest ago first (what expires soonest), after a cursor",
			query: `SELECT id FROM items WHERE workspace={:ws} AND deleted != '' AND deletedRoot = id AND (deleted, id) > ({:key}, {:id})
				ORDER BY deleted ASC, id ASC LIMIT 201`,
			index: "idx_items_trash_roots", mustSeek: "workspace=?", noSort: true,
		},
		{
			name: "photo timeline after a cursor",
			query: `SELECT id FROM items WHERE workspace={:ws} AND type = 'file' AND (mime LIKE 'image/%' OR mime LIKE 'video/%') AND deleted = '' AND hidden = 0
				AND mime LIKE 'image/%' AND (takenLocal, id) < ({:key}, {:id}) ORDER BY takenLocal DESC, id DESC LIMIT 121`,
			index: "idx_items_media_local", mustSeek: "workspace=?", noSort: true,
		},
		{
			name: "photo timeline, newer direction, with the kind filter",
			query: `SELECT id FROM items WHERE workspace={:ws} AND type = 'file' AND (mime LIKE 'image/%' OR mime LIKE 'video/%') AND deleted = '' AND hidden = 0
				AND mime LIKE 'video/%' AND (takenLocal, id) > ({:key}, {:id}) ORDER BY takenLocal ASC, id ASC LIMIT 121`,
			index: "idx_items_media_local", mustSeek: "workspace=?", noSort: true,
		},
		{
			name: "photo timeline, newer direction",
			query: `SELECT id FROM items WHERE workspace={:ws} AND type = 'file' AND (mime LIKE 'image/%' OR mime LIKE 'video/%') AND deleted = '' AND hidden = 0
				AND (takenLocal, id) > ({:key}, {:id}) ORDER BY takenLocal ASC, id ASC LIMIT 121`,
			index: "idx_items_media_local", mustSeek: "workspace=?", noSort: true,
		},
		{
			name: "photo timeline, jump to a month (older from a boundary)",
			query: `SELECT id FROM items WHERE workspace={:ws} AND type = 'file' AND (mime LIKE 'image/%' OR mime LIKE 'video/%') AND deleted = '' AND hidden = 0
				AND (takenLocal, id) < ({:key}, '') ORDER BY takenLocal DESC, id DESC LIMIT 121`,
			index: "idx_items_media_local", mustSeek: "workspace=?", noSort: true,
		},
		{
			name: "screenshots, newest first",
			query: `SELECT id FROM items WHERE workspace={:ws} AND type = 'file' AND (mime LIKE 'image/%' OR mime LIKE 'video/%') AND deleted = '' AND hidden = 0
				AND mime LIKE 'image/%' AND json_extract(meta, '$.screenshot') = 1 AND (takenLocal, id) < ({:key}, {:id}) ORDER BY takenLocal DESC, id DESC LIMIT 121`,
			index: "idx_items_screens_local", mustSeek: "workspace=?", noSort: true,
		},
		{
			name: "screenshots, newer direction",
			query: `SELECT id FROM items WHERE workspace={:ws} AND type = 'file' AND (mime LIKE 'image/%' OR mime LIKE 'video/%') AND deleted = '' AND hidden = 0
				AND mime LIKE 'image/%' AND json_extract(meta, '$.screenshot') = 1 AND (takenLocal, id) > ({:key}, {:id}) ORDER BY takenLocal ASC, id ASC LIMIT 121`,
			index: "idx_items_screens_local", mustSeek: "workspace=?", noSort: true,
		},
		{
			name:  "favourites of a user (the Photos Favorites filter starts here)",
			query: `SELECT item FROM user_item_state WHERE user={:user} AND starred = 1`,
			index: "idx_uis_starred", mustSeek: "user=?",
		},
		{
			name: "favourites page of the timeline (keyset, no cap)",
			query: `SELECT id FROM items WHERE workspace={:ws} AND type = 'file' AND (mime LIKE 'image/%' OR mime LIKE 'video/%') AND deleted = '' AND hidden = 0
				AND id IN (SELECT item FROM user_item_state WHERE user={:user} AND starred = 1) AND (takenLocal, id) < ({:key}, {:id}) ORDER BY takenLocal DESC, id DESC LIMIT 121`,
			index: "idx_items_media_local", mustSeek: "workspace=?", noSort: true,
		},
		{
			name:  "photo summary: months of a workspace from the counters (a few rows per month, no scan of the photos)",
			query: `SELECT month, n, cover FROM media_months WHERE workspace={:ws} AND cls IN ('photo', 'video') ORDER BY month DESC, coverKey DESC, cover DESC`,
			index: "PRIMARY KEY", mustSeek: "workspace=?",
		},
		{
			name: "photo summary: next cover when the cover leaves its month (inside the counter triggers)",
			query: `SELECT i.id, i.takenLocal FROM items i WHERE i.workspace={:ws} AND i.type = 'file' AND (i.mime LIKE 'image/%' OR i.mime LIKE 'video/%') AND i.deleted = '' AND i.hidden = 0
				AND i.mime LIKE 'image/%' AND i.takenLocal >= '2026-10' AND i.takenLocal < '2026-10' || '~' ORDER BY i.takenLocal DESC, i.id DESC LIMIT 1`,
			index: "idx_items_media_local", mustSeek: "workspace=?", noSort: true,
		},
		{
			name:  "shared blobs, largest first (duplicate finder)",
			query: `SELECT id, size FROM blobs WHERE workspace={:ws} AND refCount > 1 AND (size, id) < ({:size}, {:id}) ORDER BY size DESC, id DESC LIMIT 50`,
			index: "idx_blobs_shared", mustSeek: "workspace=?", noSort: true,
		},
		{
			name:  "files holding a blob (duplicate group)",
			query: `SELECT i.id FROM file_versions v JOIN items i ON i.id = v.item AND i.currentVersion = v.id WHERE v.blob = {:blob} AND i.deleted = ''`,
			index: "idx_file_versions_blob", mustSeek: "blob=?",
		},
		{
			name:  "recent items of a user",
			query: `SELECT item FROM user_item_state WHERE user={:user} ORDER BY lastOpened DESC LIMIT 20`,
			index: "idx_uis_recent", mustSeek: "user=?", noSort: true,
		},
		{
			name:  "starred items of a user",
			query: `SELECT item FROM user_item_state WHERE user={:user} AND starred = 1`,
			index: "idx_uis_starred", mustSeek: "user=? AND starred=?",
		},
		{
			name:  "activity feed of a workspace, newest first",
			query: `SELECT id FROM activity WHERE workspace={:ws} ORDER BY created DESC, id DESC LIMIT 30`,
			index: "idx_activity_ws", mustSeek: "workspace=?",
		},
		{
			name:  "activity of one item, newest first",
			query: `SELECT id FROM activity WHERE item={:id} ORDER BY created DESC, id DESC LIMIT 30`,
			index: "idx_activity_item", mustSeek: "item=?",
		},
		{
			name:  "tasks due on a day (Home's due-today suggestion)",
			query: `SELECT list, COUNT(*) FROM tasks INDEXED BY idx_tasks_dueDate WHERE workspace={:ws} AND dueDate={:day} AND completed = 0 GROUP BY list`,
			index: "idx_tasks_dueDate", mustSeek: "workspace=? AND dueDate=?",
		},
		{
			name:  "open tasks of a list",
			query: `SELECT id FROM tasks WHERE workspace={:ws} AND list={:list} AND completed = 0`,
			index: "idx_tasks_list", mustSeek: "workspace=? AND list=? AND completed=?",
		},
		{
			name:  "children of a folder with a given name (unique name lookup)",
			query: `SELECT id FROM items WHERE workspace={:ws} AND parent={:parent} AND nameKey = {:name} AND deleted = ''`,
			index: "idx_items_namekey", mustSeek: "parent=? AND nameKey=? AND workspace=?",
		},
		{
			name:  "links of a document (replacing a source's rows)",
			query: `SELECT target FROM item_links WHERE source={:id}`,
			index: "idx_item_links_unique", mustSeek: "source=?",
		},
		{
			name:  "backlinks of an item",
			query: `SELECT source FROM item_links WHERE target={:id}`,
			index: "idx_item_links_target", mustSeek: "target=?",
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			plan := testutil.ExplainPlan(t, app, tc.query, planParams)
			if !strings.Contains(plan, tc.index) {
				t.Errorf("expected index %s in the plan:\n%s", tc.index, plan)
			}
			if !strings.Contains(plan, tc.mustSeek) {
				t.Errorf("expected the index to be searched with (%s):\n%s", tc.mustSeek, plan)
			}
			if strings.Contains(plan, "SCAN") {
				t.Errorf("plan contains a table scan:\n%s", plan)
			}
			if tc.noSort && strings.Contains(plan, "TEMP B-TREE") {
				t.Errorf("plan needs a sort pass, the index should deliver the order:\n%s", plan)
			}
		})
	}
}
