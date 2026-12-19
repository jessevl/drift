// @file 016_task_activity.go
// @description Migration 016: adds the task activity actions (task_created, task_completed, task_reopened, task_moved, task_due, task_assigned, task_deleted) to the activity `action` select.
// Used by: the migration runner, internal/activity (V2 task board activity). Idempotent; there is no down migration.
//
// Task rows use `item` = the list id. The feed pages by (created, id), so `idx_activity_item` grows an `id` column
// (item, created, id): a page is then read straight off the index, with no sort, however long the list's history is.
package migrations

import (
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	m "ganigeorgiev.com/pocketbase/pocketbase/migrations"
)

func init() {
	m.Register(RunTaskActivity, nil)
}

// RunTaskActivity applies migration 016; it is idempotent (the test runs it twice).
func RunTaskActivity(app core.App) error {
	if err := addActivityActions(app, "task_created", "task_completed", "task_reopened", "task_moved", "task_due", "task_assigned", "task_deleted"); err != nil {
		return err
	}
	c, err := app.FindCollectionByNameOrId("activity")
	if err != nil {
		return err
	}
	c.RemoveIndex("idx_activity_item")
	c.AddIndex("idx_activity_item", false, "item, created, id", "")
	return app.Save(c)
}
