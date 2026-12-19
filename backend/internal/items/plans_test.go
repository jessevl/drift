// @file plans_test.go
// @description Query-plan tests for the statements the item domain runs on large trees: none may scan the items table.
package items

import (
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/testutil"
)

func TestDomainStatementsUseIndexes(t *testing.T) {
	app := testutil.NewApp(t)
	params := dbx.Params{"ws": "w", "id": "i", "prefix": "/a/", "end": prefixEnd("/a/"), "now": "x", "old": "/a/", "new": "/b/", "parent": "p", "name": "n"}

	tests := []struct{ name, sql string }{
		{"soft delete of a subtree", `UPDATE items SET deleted = {:now}, deletedRoot = {:id}
			WHERE workspace = {:ws} AND deleted = '' AND (id = {:id} OR (path >= {:prefix} AND path < {:end}))`},
		{"path rewrite of a moved subtree", `UPDATE items SET path = {:new} || substr(path, length({:old}) + 1)
			WHERE workspace = {:ws} AND path >= {:old} AND path < {:end}`},
		{"name conflict check", `SELECT COUNT(*) FROM items
			WHERE workspace = {:ws} AND parent = {:parent} AND name = {:name} COLLATE NOCASE AND deleted = '' AND id != {:id}`},
		{"descendants for a copy", `SELECT ` + rowColumns + ` FROM items WHERE workspace = {:ws} AND deleted = '' AND path >= {:prefix} AND path < {:end}`},
		{"trash roots of a workspace", `SELECT id FROM items WHERE workspace = {:ws} AND deleted != '' AND deletedRoot = id`},
		{"children of a folder", `SELECT COUNT(*) FROM items WHERE workspace = {:ws} AND parent = {:id} AND deleted = ''`},
		{"workspace usage of the purge", `DELETE FROM items WHERE workspace = {:ws} AND deleted != '' AND deletedRoot IN ({:id})`},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			plan := testutil.ExplainPlan(t, app, tc.sql, params)
			if strings.Contains(plan, "SCAN items") {
				t.Errorf("table scan:\n%s", plan)
			}
		})
	}
}
