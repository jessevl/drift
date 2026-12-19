// @file tasks.go
// @description Rules for task rows: every task belongs to a live .dtasks item of its own workspace, and a time of day is a whole minute in the day that belongs to a due date.
// Used by: RegisterHooks.
package items

import (
	"encoding/json"
	"strings"

	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/types"
)

func registerTaskHooks(app core.App) {
	check := func(e *core.RecordEvent) error {
		list := e.Record.GetString("list")
		r, err := loadRow(e.App.DB(), list)
		if err != nil || !r.live() || r.Type != types.TypeTasks || r.Workspace != e.Record.GetString("workspace") {
			return errInvalid("A task must belong to a task list (.dtasks) in the same workspace")
		}
		if err := normalizeTaskTime(e.Record); err != nil {
			return err
		}
		return e.Next()
	}
	app.OnRecordCreate("tasks").BindFunc(check)
	// Moving a task between lists is an update of `list`, which this validates; other updates re-check harmlessly.
	app.OnRecordUpdate("tasks").BindFunc(check)
	registerTaskActivity(app)
	registerTaskTagHooks(app)
	registerTaskRowHooks(app)
}

// taskDueTime reads a record's `dueTime`: minutes after midnight, or nil when the task has no time of day.
func taskDueTime(rec *core.Record) (*int, error) {
	raw := strings.TrimSpace(rec.GetString("dueTime"))
	if raw == "" || raw == "null" {
		return nil, nil
	}
	var minutes float64
	if err := json.Unmarshal([]byte(raw), &minutes); err != nil || minutes != float64(int(minutes)) || minutes < 0 || minutes >= 24*60 {
		return nil, errInvalid("A task's time of day is a whole number of minutes after midnight, 0 to 1439")
	}
	v := int(minutes)
	return &v, nil
}

// normalizeTaskTime rejects a time that is out of range and drops one whose due date was cleared, so a client that
// clears the day (the agenda, the details pane, an old client) never leaves a time with no day behind.
func normalizeTaskTime(rec *core.Record) error {
	at, err := taskDueTime(rec)
	if err != nil {
		return err
	}
	if at != nil && rec.GetString("dueDate") == "" {
		rec.Set("dueTime", nil)
	}
	return nil
}
