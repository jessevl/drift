// @file 068a_task_priority_activity.go
// @description Migration 068a: adds task_priority (a task's priority changed) to the activity `action` select, so the task panel's activity row can name a priority change ("…, then set the priority to medium").
// Used by: the migration runner, internal/activity (task rows). Idempotent; there is no down migration.
package migrations

import (
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	m "ganigeorgiev.com/pocketbase/pocketbase/migrations"
)

func init() {
	m.Register(RunTaskPriorityActivity, nil)
}

// RunTaskPriorityActivity applies migration 068a; it is idempotent (the test runs it twice).
func RunTaskPriorityActivity(app core.App) error {
	return addActivityActions(app, "task_priority")
}
