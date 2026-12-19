// @file tasktags.go
// @description The task tag index: keeps `task_tags` equal to the comma-joined `tag` string of each task. Nothing reads it yet: the Tasks views filter on the device.
// Used by: the task create, update and delete hooks, copy, upload (package restore), the seeders (SyncTaskTags).
//
// A task stores its tags in one string ("tax, home"). `task_tags` (task, workspace, tag) has one row per tag and is
// server-only, like `item_tags`: clients never read or write it. Entries are split at commas and trimmed; empty ones are
// dropped. Rows go with their task (the delete hook and the statements that delete a list's tasks); a reader joins
// `tasks`, so a row that outlives its task is never returned.
package items

import (
	"slices"
	"strings"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

// TaskTagsOf splits a task's tag string into its distinct entries.
func TaskTagsOf(raw string) []string {
	var out []string
	for _, part := range strings.Split(raw, ",") {
		part = strings.TrimSpace(part)
		if part == "" || len([]rune(part)) > maxTagRunes || slices.Contains(out, part) {
			continue
		}
		out = append(out, part)
	}
	return out
}

// SyncTaskTags makes the task's task_tags rows match its tag string. Run it inside the transaction of the write.
func SyncTaskTags(tx core.App, id, workspace, tag string) error {
	want := TaskTagsOf(tag)
	var have []string
	if err := tx.DB().NewQuery(`SELECT tag FROM task_tags WHERE task = {:task}`).Bind(dbx.Params{"task": id}).Column(&have); err != nil {
		return err
	}
	for _, t := range have {
		if slices.Contains(want, t) {
			continue
		}
		if _, err := tx.DB().NewQuery(`DELETE FROM task_tags WHERE task = {:task} AND tag = {:tag}`).Bind(dbx.Params{"task": id, "tag": t}).Execute(); err != nil {
			return err
		}
	}
	for _, t := range want {
		if slices.Contains(have, t) {
			continue
		}
		if _, err := tx.DB().NewQuery(`INSERT INTO task_tags (task, workspace, tag) VALUES ({:task}, {:ws}, {:tag})`).
			Bind(dbx.Params{"task": id, "ws": workspace, "tag": t}).Execute(); err != nil {
			return err
		}
	}
	return nil
}

func registerTaskTagHooks(app core.App) {
	// The sync is a read by primary key when nothing changed, so every create and update runs it.
	sync := func(e *core.RecordEvent) error {
		if err := e.Next(); err != nil {
			return err
		}
		return SyncTaskTags(e.App, e.Record.Id, e.Record.GetString("workspace"), e.Record.GetString("tag"))
	}
	app.OnRecordAfterCreateSuccess("tasks").BindFunc(sync)
	app.OnRecordAfterUpdateSuccess("tasks").BindFunc(sync)
	app.OnRecordAfterDeleteSuccess("tasks").BindFunc(func(e *core.RecordEvent) error {
		if err := e.Next(); err != nil {
			return err
		}
		_, err := e.App.DB().NewQuery(`DELETE FROM task_tags WHERE task = {:task}`).Bind(dbx.Params{"task": e.Record.Id}).Execute()
		return err
	})
}
