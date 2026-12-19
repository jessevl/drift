// @file smart.go
// @description Seeds what smart folders query: tags on 5 % of the items (a handful of distinct names) with their item_tags rows, and three tasks per seeded task list with due dates, assignees and tags.
// Used by: SeedDrive (drive.go), so the benchmarks and the query-plan tests run against meaningful data at 1M items.
//
// Everything is derived from the row id with single statements, so the same seed gives the same data without
// disturbing the random sequence that builds the tree.
package seed

import (
	"fmt"

	"ganigeorgiev.com/pocketbase/dbx"
)

// SeedTags are the tags the seeder hands out.
var SeedTags = []string{"tax", "home", "work", "travel", "2026", "ideas"}

// finishSmart tags every twentieth item and gives each seeded task list a few tasks.
func finishSmart(db *dbx.DB, workspace string, firstRowid int64, today string) error {
	params := dbx.Params{"ws": workspace, "first": firstRowid, "today": today}

	// 5 % of the items carry one tag, cycling through the names; every tenth of those also carries "2026".
	caseSQL := "CASE ((rowid / 20) % " + fmt.Sprint(len(SeedTags)) + ")"
	for i, tag := range SeedTags {
		caseSQL += fmt.Sprintf(" WHEN %d THEN '%s'", i, tag)
	}
	caseSQL += " END"
	if _, err := db.NewQuery(`UPDATE items SET tags = '["' || ` + caseSQL + ` || '"' ||
			CASE WHEN (rowid / 20) % 10 = 0 AND ` + caseSQL + ` != '2026' THEN ',"2026"' ELSE '' END || ']'
		WHERE workspace = {:ws} AND rowid > {:first} AND rowid % 20 = 0`).Bind(params).Execute(); err != nil {
		return fmt.Errorf("tag seeded items: %w", err)
	}
	if _, err := db.NewQuery(`INSERT INTO item_tags (id, workspace, item, tag)
		SELECT substr(lower(hex(randomblob(8))), 1, 15), workspace, item, tag FROM (
			SELECT DISTINCT i.workspace AS workspace, i.id AS item, je.value AS tag
			FROM items i, json_each(i.tags) je
			WHERE i.workspace = {:ws} AND i.rowid > {:first} AND i.tags IS NOT NULL AND i.tags != '')`).Bind(params).Execute(); err != nil {
		return fmt.Errorf("index seeded tags: %w", err)
	}

	// Three tasks per list: due dates from three weeks back to five weeks ahead, every second one assigned to the
	// workspace owner, every tenth tagged, every seventh done.
	if _, err := db.NewQuery(`INSERT INTO tasks (id, created, updated, workspace, list, title, dueDate, completed, assignee, tag, "order", createdBy)
		SELECT substr(lower(hex(randomblob(8))), 1, 15), i.created, i.updated, i.workspace, i.id,
			'Task ' || n.n || ' of ' || i.name,
			date({:today}, ((i.rowid * 7 + n.n * 13) % 56 - 21) || ' days'),
			CASE WHEN (i.rowid + n.n) % 7 = 0 THEN 1 ELSE 0 END,
			CASE WHEN (i.rowid + n.n) % 2 = 0 THEN w.owner ELSE '' END,
			CASE WHEN (i.rowid + n.n) % 10 = 0 THEN 'tax' ELSE '' END,
			n.n, w.owner
		FROM items i
		JOIN workspaces w ON w.id = i.workspace
		JOIN (SELECT 1 AS n UNION ALL SELECT 2 UNION ALL SELECT 3) n
		WHERE i.workspace = {:ws} AND i.rowid > {:first} AND i.type = 'tasks'`).Bind(params).Execute(); err != nil {
		return fmt.Errorf("seed tasks: %w", err)
	}
	// Only 'tax' is ever seeded as a task tag, so the index rows need no splitting.
	if _, err := db.NewQuery(`INSERT OR IGNORE INTO task_tags (task, workspace, tag) SELECT id, workspace, tag FROM tasks WHERE workspace = {:ws} AND tag = 'tax'`).Bind(params).Execute(); err != nil {
		return fmt.Errorf("index seeded task tags: %w", err)
	}
	for _, table := range []string{"item_tags", "task_tags", "tasks", "user_item_state"} {
		if _, err := db.NewQuery("ANALYZE " + table).Execute(); err != nil {
			return fmt.Errorf("analyze %s: %w", table, err)
		}
	}
	return nil
}
