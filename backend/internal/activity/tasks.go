// @file tasks.go
// @description Task activity: what people did to the tasks of a task list (created, completed, reopened, moved, due date, assigned, priority, deleted), kept in the same log as item activity.
// Used by: internal/items (the task record request hooks).
//
// A task row belongs to its list (`item` = the .dtasks id), so the list's side panel reads it through the existing
// (item, created) index and the workspace feed shows it next to everything else. One person's changes to one task within
// TaskWindow merge into one row: `action` becomes the latest kind, `data.steps` keeps the kinds in order (without repeats), `data.tos` the value each kind last set,
// and the row's `created` moves to now so it stays at the top of the feed. Nothing is counted on write.
package activity

import (
	"encoding/json"
	"fmt"
	"slices"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

// Task actions; they are values of the collection's `action` select (migration 016).
const (
	TaskCreated   = "task_created"
	TaskCompleted = "task_completed"
	TaskReopened  = "task_reopened"
	TaskMoved     = "task_moved"
	TaskDue       = "task_due"
	TaskAssigned  = "task_assigned"
	TaskDeleted   = "task_deleted"
	// TaskPriority is a change of priority; `to` is High, Medium, Low or "" (migration 068a).
	TaskPriority = "task_priority"
)

// TaskWindow is how long after the last change the same person's next change to the same task still joins its row.
const TaskWindow = 10 * time.Minute

// TaskEvent is one change to one task.
type TaskEvent struct {
	Workspace string
	// List is the .dtasks item the task is in after the change.
	List   string
	Task   string
	Actor  string
	Action string
	Title  string
	// ListName is the list's name, for the workspace feed.
	ListName string
	// To is the new value: a section or list name, a due date ("" clears it), an assignee name, or a priority.
	To string
}

// TaskData is the JSON stored in `data` of a task row.
type TaskData struct {
	Task  string   `json:"task"`
	Title string   `json:"title"`
	List  string   `json:"list,omitempty"`
	Steps []string `json:"steps"`
	To    string   `json:"to,omitempty"`
	// Tos keeps the value each kind of change that has one (moved, due, assigned, priority) last set, so a merged row can name them all.
	Tos map[string]string `json:"tos,omitempty"`
	// Count is always 1: it tells the shared item text this is not a burst of items.
	Count int `json:"count"`
}

// TaskFindSQL finds the row a change would join. It walks idx_activity_item (item, created, id) over the window only.
const TaskFindSQL = `SELECT id, COALESCE(data, '') AS data FROM activity
	WHERE item = {:list} AND created >= {:since} AND actor = {:actor} AND json_extract(data, '$.task') = {:task}
	ORDER BY created DESC LIMIT 1`

// RecordTask adds the event to the log, or to the row of this person's recent changes to the task.
func RecordTask(db dbx.Builder, ev TaskEvent) error {
	if ev.Workspace == "" || ev.List == "" || ev.Task == "" || ev.Actor == "" || ev.Action == "" {
		return fmt.Errorf("record task activity: workspace, list, task, actor and action are required")
	}
	t := now()
	at := dbTime(t)

	var found struct {
		ID   string `db:"id"`
		Data string `db:"data"`
	}
	err := db.NewQuery(TaskFindSQL).Bind(dbx.Params{"list": ev.List, "actor": ev.Actor, "task": ev.Task, "since": dbTime(t.Add(-TaskWindow))}).One(&found)
	if err == nil {
		var d TaskData
		if json.Unmarshal([]byte(found.Data), &d) == nil && d.Task == ev.Task {
			if !slices.Contains(d.Steps, ev.Action) {
				d.Steps = append(d.Steps, ev.Action)
			}
			d.Title, d.To, d.List = ev.Title, ev.To, ev.ListName
			d.Tos = withValue(d.Tos, ev)
			encoded, err := json.Marshal(d)
			if err != nil {
				return err
			}
			_, err = db.NewQuery(`UPDATE activity SET data = {:data}, action = {:action}, created = {:created} WHERE id = {:id}`).
				Bind(dbx.Params{"data": string(encoded), "action": ev.Action, "created": at, "id": found.ID}).Execute()
			return err
		}
	}

	encoded, err := json.Marshal(TaskData{Task: ev.Task, Title: ev.Title, List: ev.ListName, Steps: []string{ev.Action}, To: ev.To, Tos: withValue(nil, ev), Count: 1})
	if err != nil {
		return err
	}
	_, err = db.NewQuery(`INSERT INTO activity (id, created, workspace, item, actor, action, data)
		VALUES ({:id}, {:created}, {:ws}, {:item}, {:actor}, {:action}, {:data})`).
		Bind(dbx.Params{"id": core.GenerateDefaultRandomId(), "created": at, "ws": ev.Workspace, "item": ev.List, "actor": ev.Actor, "action": ev.Action, "data": string(encoded)}).Execute()
	return err
}

// withValue records the event's value in tos when its kind has one ("" is a value: a cleared due date, no assignee).
func withValue(tos map[string]string, ev TaskEvent) map[string]string {
	switch ev.Action {
	case TaskMoved, TaskDue, TaskAssigned, TaskPriority:
		if tos == nil {
			tos = map[string]string{}
		}
		tos[ev.Action] = ev.To
	}
	return tos
}
