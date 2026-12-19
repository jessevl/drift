// @file tasks_test.go
// @description Tests task activity coalescing (same person, same task, 10 minutes) and that the reads and the coalescing lookup use idx_activity_item.
package activity

import (
	"strings"
	"testing"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/testutil"
)

func (f *fixture) task(actor, task, action string) {
	f.t.Helper()
	err := RecordTask(f.app.DB(), TaskEvent{Workspace: f.ws, List: "list1", Task: task, Actor: actor, Action: action, Title: task, ListName: "Groceries"})
	if err != nil {
		f.t.Fatal(err)
	}
}

func TestTaskChangesCoalesceWithinTenMinutes(t *testing.T) {
	f, advance := setup(t)
	f.task(f.user, "t1", TaskCreated)
	advance(4 * time.Minute)
	f.task(f.user, "t1", TaskCompleted)
	advance(9 * time.Minute) // the window slides from the last change
	f.task(f.user, "t1", TaskCompleted)
	f.task(f.user, "t1", TaskDue)
	rows := f.rows()
	if len(rows) != 1 || rows[0].Action != TaskDue || rows[0].Item != "list1" {
		t.Fatalf("rows: %+v", rows)
	}
	if !strings.Contains(rows[0].Data, `"steps":["task_created","task_completed","task_due"]`) {
		t.Errorf("steps: %s", rows[0].Data)
	}

	advance(11 * time.Minute)
	f.task(f.user, "t1", TaskReopened)
	if n := len(f.rows()); n != 2 {
		t.Errorf("after the window: %d rows, want 2", n)
	}
}

func TestTaskChangesKeepTheValueOfEachStep(t *testing.T) {
	f, _ := setup(t)
	for _, ev := range []TaskEvent{
		{Action: TaskDue, To: "2026-12-18"},
		{Action: TaskAssigned, To: "Sam"},
		{Action: TaskMoved, To: "Doing"},
		{Action: TaskDue, To: "2026-12-19 09:00"},
		{Action: TaskCompleted},
	} {
		ev.Workspace, ev.List, ev.Task, ev.Actor, ev.Title, ev.ListName = f.ws, "list1", "t1", f.user, "t1", "Groceries"
		if err := RecordTask(f.app.DB(), ev); err != nil {
			t.Fatal(err)
		}
	}
	rows := f.rows()
	if len(rows) != 1 {
		t.Fatalf("rows: %+v", rows)
	}
	// Each kind keeps the value it last set; a change without a value (completed) keeps none.
	if !strings.Contains(rows[0].Data, `"tos":{"task_assigned":"Sam","task_due":"2026-12-19 09:00","task_moved":"Doing"}`) {
		t.Errorf("tos: %s", rows[0].Data)
	}
}

func TestTaskChangesStaySeparatePerPersonAndTask(t *testing.T) {
	f, _ := setup(t)
	other := testutil.CreateUser(t, f.app, "b@example.com")
	f.task(f.user, "t1", TaskCreated)
	f.task(f.user, "t2", TaskCreated)
	f.task(other.Id, "t1", TaskCompleted)
	if n := len(f.rows()); n != 3 {
		t.Errorf("%d rows, want 3", n)
	}
	if err := RecordTask(f.app.DB(), TaskEvent{Workspace: f.ws, Actor: f.user, Action: TaskCreated}); err == nil {
		t.Error("an event without list and task was accepted")
	}
}

func TestTaskActivityReadsUseTheItemIndex(t *testing.T) {
	f, _ := setup(t)
	for name, query := range map[string]string{
		"find":      TaskFindSQL,
		"feed":      `SELECT a.id FROM activity a WHERE a.item = {:list} ORDER BY a.created DESC, a.id DESC LIMIT {:since}`,
		"feed-task": `SELECT a.id FROM activity a WHERE a.item = {:list} AND json_extract(a.data, '$.task') = {:task} ORDER BY a.created DESC, a.id DESC LIMIT 51`,
		"feed2":     `SELECT a.id FROM activity a WHERE a.item = {:list} AND (a.created < {:since} OR (a.created = {:since} AND a.id < {:actor})) ORDER BY a.created DESC, a.id DESC LIMIT 51`,
	} {
		plan := testutil.ExplainPlan(t, f.app, query, dbx.Params{"list": "l", "since": "2026-01-01", "actor": "a", "task": "t"})
		if !strings.Contains(plan, "idx_activity_item") || strings.Contains(plan, "SCAN") || strings.Contains(plan, "TEMP B-TREE") {
			t.Errorf("%s: expected a SEARCH on idx_activity_item without sorting, got:\n%s", name, plan)
		}
	}
}
