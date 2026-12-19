// @file taskactivity.go
// @description Feeds the activity log from the task write path: create, complete and reopen, move (list or section), due date, assignee, priority and delete.
// Used by: registerTaskHooks (the tasks collection's create, update and delete request hooks).
//
// Tasks are written through the generic record API, so the request hooks are the write path. They compare the record with
// its original before the save and log after it succeeded. A failure to log never fails the write. Writes without a signed-in
// person (server code, superusers) are skipped, like for items.
package items

import (
	"fmt"
	"log"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/activity"
	"drift/internal/realtime"
)

func registerTaskActivity(app core.App) {
	app.OnRecordCreateRequest("tasks").BindFunc(func(e *core.RecordRequestEvent) error {
		if err := e.Next(); err != nil {
			return err
		}
		logTask(e, taskChange{action: activity.TaskCreated})
		return nil
	})
	app.OnRecordUpdateRequest("tasks").BindFunc(func(e *core.RecordRequestEvent) error {
		changes := taskChanges(e.App.DB(), e.Record)
		if err := e.Next(); err != nil {
			return err
		}
		for _, c := range changes {
			logTask(e, c)
		}
		return nil
	})
	app.OnRecordDeleteRequest("tasks").BindFunc(func(e *core.RecordRequestEvent) error {
		if err := e.Next(); err != nil {
			return err
		}
		logTask(e, taskChange{action: activity.TaskDeleted})
		return nil
	})
}

// taskChange is one logged change; `to` is the new section, due date, assignee or priority.
type taskChange struct{ action, to string }

// taskChanges lists what an update changes, in the order the log shows it.
func taskChanges(db dbx.Builder, rec *core.Record) []taskChange {
	old := rec.Original()
	var out []taskChange
	switch {
	case rec.GetBool("completed") && !old.GetBool("completed"):
		out = append(out, taskChange{action: activity.TaskCompleted})
	case !rec.GetBool("completed") && old.GetBool("completed"):
		out = append(out, taskChange{action: activity.TaskReopened})
	}
	list, section := rec.GetString("list"), rec.GetString("sectionId")
	if list != old.GetString("list") || section != old.GetString("sectionId") {
		out = append(out, taskChange{activity.TaskMoved, sectionName(db, list, section)})
	}
	if due := dueText(rec); due != dueText(old) {
		out = append(out, taskChange{activity.TaskDue, due})
	}
	if who := rec.GetString("assignee"); who != old.GetString("assignee") {
		out = append(out, taskChange{activity.TaskAssigned, userName(db, who)})
	}
	if p := rec.GetString("priority"); p != old.GetString("priority") {
		out = append(out, taskChange{activity.TaskPriority, p})
	}
	return out
}

// logTask records one change of the request's task.
func logTask(e *core.RecordRequestEvent, c taskChange) {
	if e.Auth == nil || e.HasSuperuserAuth() {
		return
	}
	db := e.App.DB()
	list := e.Record.GetString("list")
	// Editing a task is editing its list; a plain write keeps the list's `updated` alone, as it always did.
	if _, err := db.NewQuery("UPDATE items SET lastEditedBy = {:actor} WHERE id = {:id}").Bind(dbx.Params{"actor": e.Auth.Id, "id": list}).Execute(); err != nil {
		log.Printf("[items] record the editor of list %s: %v", list, err)
	} else {
		// The SQL update sends no event of its own: other devices see "edited by" at once, one event per burst of edits.
		realtime.NotifyRecords(e.App, list)
	}
	var listName string
	_ = db.NewQuery("SELECT name FROM items WHERE id = {:id}").Bind(dbx.Params{"id": list}).Row(&listName)
	err := activity.RecordTask(db, activity.TaskEvent{
		Workspace: e.Record.GetString("workspace"), List: list, Task: e.Record.Id, Actor: e.Auth.Id,
		Action: c.action, Title: e.Record.GetString("title"), ListName: listName, To: c.to,
	})
	if err != nil {
		log.Printf("[activity] %s task %s: %v", c.action, e.Record.Id, err)
	}
}

// sectionName is the name of a section in a list's document ("" for none, or when the document has no such section).
func sectionName(db dbx.Builder, list, section string) string {
	if section == "" {
		return ""
	}
	var name string
	_ = db.NewQuery(`SELECT COALESCE(json_extract(j.value, '$.name'), '') FROM items i, json_each(i.doc, '$.sections') j
		WHERE i.id = {:id} AND json_extract(j.value, '$.id') = {:section}`).Bind(dbx.Params{"id": list, "section": section}).Row(&name)
	return name
}

func userName(db dbx.Builder, id string) string {
	if id == "" {
		return ""
	}
	var name string
	_ = db.NewQuery("SELECT COALESCE(NULLIF(name, ''), email) FROM users WHERE id = {:id}").Bind(dbx.Params{"id": id}).Row(&name)
	return name
}

// dueText is the due date with its time of day ("2026-10-19 10:00") when the task has one.
func dueText(rec *core.Record) string {
	due := rec.GetString("dueDate")
	if at, err := taskDueTime(rec); err == nil && at != nil && due != "" {
		return fmt.Sprintf("%s %02d:%02d", due, *at/60, *at%60)
	}
	return due
}
