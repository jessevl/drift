// @file 031b_task_times.go
// @description Migration 031b: optional time of day (`dueTime`) and length (`durationMinutes`) on tasks.
// Used by: the task hooks, the task export and upload paths, the agenda. Idempotent; there is no down migration.
//
// `dueTime` is minutes after midnight on the task's `dueDate`, 0 to 1439. It is a JSON field because a number column
// cannot hold "no time" apart from midnight; existing rows keep NULL and need no backfill. `durationMinutes` is 0 when
// the task has no planned length.
package migrations

import (
	"fmt"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/types"

	m "ganigeorgiev.com/pocketbase/pocketbase/migrations"
)

func init() {
	m.Register(RunTaskTimes, nil)
}

// RunTaskTimes applies migration 031b; it is idempotent (the test runs it twice).
func RunTaskTimes(app core.App) error {
	tasks, err := app.FindCollectionByNameOrId("tasks")
	if err != nil {
		return err
	}
	changed := false
	if tasks.Fields.GetByName("dueTime") == nil {
		tasks.Fields.Add(&core.JSONField{Name: "dueTime", MaxSize: 16})
		changed = true
	}
	if tasks.Fields.GetByName("durationMinutes") == nil {
		tasks.Fields.Add(&core.NumberField{Name: "durationMinutes", OnlyInt: true, Min: types.Pointer(0.0), Max: types.Pointer(1440.0)})
		changed = true
	}
	if !changed {
		return nil
	}
	if err := app.Save(tasks); err != nil {
		return fmt.Errorf("add task time fields: %w", err)
	}
	return nil
}
