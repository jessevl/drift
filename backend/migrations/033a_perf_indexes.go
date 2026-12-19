// @file 033a_perf_indexes.go
// @description Migration 033a: drops `idx_items_trash` and adds `task_tags`, the seekable form of a task's tags.
// Used by: the migration runner, internal/items (trash), internal/items (task tags) and internal/smart (tag rules). Idempotent; there is no down migration.
//
// `idx_items_trash` (workspace, deleted) is a partial index over every trashed row. Since the trash listing moved to
// `idx_items_trash_roots` and the purge and the storage report seek by path range, nothing reads it, but every
// soft-delete and restore of a folder with 100k descendants paid one index write per row for it.
//
// `task_tags` has one row per (task, tag) so a smart-folder rule on a task's tag can seek the tag instead of filtering a
// comma-joined string. The task hooks and the statements that copy or delete tasks keep it current (internal/items/tasktags.go); this migration backfills it from the
// existing rows.
package migrations

import (
	"fmt"
	"slices"
	"strings"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	m "ganigeorgiev.com/pocketbase/pocketbase/migrations"
)

func init() {
	m.Register(RunPerfIndexes, nil)
}

// RunPerfIndexes applies migration 033a; it is idempotent (the test runs it twice).
func RunPerfIndexes(app core.App) error {
	items, err := app.FindCollectionByNameOrId("items")
	if err != nil {
		return err
	}
	if items.GetIndex("idx_items_trash") != "" {
		items.RemoveIndex("idx_items_trash")
		if err := app.Save(items); err != nil {
			return fmt.Errorf("drop idx_items_trash: %w", err)
		}
	}
	return createTaskTags(app)
}

// createTaskTags makes the table and, only when it is new, fills it from the tasks that carry tags.
func createTaskTags(app core.App) error {
	var exists int
	if err := app.DB().NewQuery("SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = 'task_tags'").Row(&exists); err != nil {
		return err
	}
	if exists > 0 {
		return nil
	}
	for _, stmt := range []string{
		`CREATE TABLE task_tags (
			task      TEXT NOT NULL,
			workspace TEXT NOT NULL,
			tag       TEXT NOT NULL,
			PRIMARY KEY (task, tag)
		) WITHOUT ROWID`,
		// A tag rule seeks (workspace, tag) and reads the task ids off the index.
		`CREATE INDEX idx_task_tags_tag ON task_tags (workspace, tag, task)`,
	} {
		if _, err := app.DB().NewQuery(stmt).Execute(); err != nil {
			return fmt.Errorf("create task_tags: %w", err)
		}
	}
	var tasks []struct {
		ID        string `db:"id"`
		Workspace string `db:"workspace"`
		Tag       string `db:"tag"`
	}
	if err := app.DB().NewQuery("SELECT id, workspace, tag FROM tasks WHERE tag IS NOT NULL AND TRIM(tag) != ''").All(&tasks); err != nil {
		return fmt.Errorf("read task tags: %w", err)
	}
	for _, t := range tasks {
		var seen []string
		for _, part := range strings.Split(t.Tag, ",") {
			part = strings.TrimSpace(part)
			if part == "" || len([]rune(part)) > 200 || slices.Contains(seen, part) {
				continue
			}
			seen = append(seen, part)
			if _, err := app.DB().NewQuery("INSERT INTO task_tags (task, workspace, tag) VALUES ({:t}, {:w}, {:g})").
				Bind(dbx.Params{"t": t.ID, "w": t.Workspace, "g": part}).Execute(); err != nil {
				return fmt.Errorf("backfill task_tags: %w", err)
			}
		}
	}
	return nil
}
