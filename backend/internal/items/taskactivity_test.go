// @file taskactivity_test.go
// @description Tests that task writes through the record API feed the list's activity: create, complete, move, due date, assignee and delete, merged per task.
package items_test

import (
	"encoding/json"
	"net/http"
	"testing"
)

func (a *api) taskCall(method, id string, body map[string]any) map[string]any {
	a.t.Helper()
	raw, _ := json.Marshal(body)
	url := "/api/collections/tasks/records"
	if id != "" {
		url += "/" + id
	}
	code, resp := a.call(method, url, a.member, string(raw))
	if code != http.StatusOK && code != http.StatusNoContent {
		a.t.Fatalf("%s %s: %d %v", method, url, code, resp)
	}
	return resp
}

func rowsOf(resp map[string]any) []map[string]any {
	var out []map[string]any
	for _, it := range resp["items"].([]any) {
		out = append(out, it.(map[string]any))
	}
	return out
}

func TestTheTaskFilterNarrowsAListsFeedToOneTask(t *testing.T) {
	a := newAPI(t)
	list := a.create("", "Groceries.dtasks", "tasks")
	first := a.taskCall("POST", "", map[string]any{"workspace": a.ws.Id, "list": list, "title": "Milk"})["id"].(string)
	var others []string
	for _, title := range []string{"Eggs", "Bread", "Rice"} {
		others = append(others, a.taskCall("POST", "", map[string]any{"workspace": a.ws.Id, "list": list, "title": title})["id"].(string))
	}
	feed := "/api/items/" + list + "/activity"
	if n := len(rowsOf(a.get(feed))); n < 4 {
		t.Fatalf("the list's feed has %d rows, want at least 4", n)
	}

	// The first task's row is the oldest, so a page of two rows of the whole feed does not reach it; filtered, it is the first row.
	if rows := rowsOf(a.get(feed + "?limit=2")); len(rows) != 2 {
		t.Fatalf("unfiltered page: %v", rows)
	}
	rows := rowsOf(a.get(feed + "?limit=2&task=" + first))
	if len(rows) != 1 || rows[0]["data"].(map[string]any)["task"] != first {
		t.Fatalf("filtered to the first task: %v", rows)
	}
	if rows := rowsOf(a.get(feed + "?task=" + others[0])); len(rows) != 1 {
		t.Errorf("filtered to another task: %v", rows)
	}
	if rows := rowsOf(a.get(feed + "?task=nothing")); len(rows) != 0 {
		t.Errorf("an unknown task has no rows, got %v", rows)
	}
}

func TestTaskWritesFeedTheListsActivity(t *testing.T) {
	a := newAPI(t)
	list := a.create("", "Groceries.dtasks", "tasks")
	other := a.create("", "Chores.dtasks", "tasks")
	feed := "/api/items/" + list + "/activity"
	base := len(rowsOf(a.get(feed)))

	task := a.taskCall("POST", "", map[string]any{"workspace": a.ws.Id, "list": list, "title": "Milk"})["id"].(string)
	rows := rowsOf(a.get(feed))
	if len(rows) != base+1 || rows[0]["action"] != "task_created" {
		t.Fatalf("after create: %v", rows)
	}

	// Further changes by the same person to the same task join the row.
	a.taskCall("PATCH", task, map[string]any{"completed": true})
	a.taskCall("PATCH", task, map[string]any{"dueDate": "2026-11-02"})
	a.taskCall("PATCH", task, map[string]any{"assignee": a.memberUser.Id})
	rows = rowsOf(a.get(feed))
	if len(rows) != base+1 || rows[0]["action"] != "task_assigned" {
		t.Fatalf("after changes: %v", rows)
	}
	data := rows[0]["data"].(map[string]any)
	if data["task"] != task || data["title"] != "Milk" || len(data["steps"].([]any)) != 4 || data["to"] == "" {
		t.Errorf("data: %v", data)
	}
	if rows[0]["actor"] != a.memberUser.Id || rows[0]["actorName"] == nil {
		t.Errorf("actor: %v", rows[0])
	}

	// A different task gets its own row, and a plain edit (title) logs nothing.
	second := a.taskCall("POST", "", map[string]any{"workspace": a.ws.Id, "list": list, "title": "Eggs"})["id"].(string)
	a.taskCall("PATCH", second, map[string]any{"title": "Free-range eggs"})
	if n := len(rowsOf(a.get(feed))); n != base+2 {
		t.Errorf("rows: %d, want %d", n, base+2)
	}

	// A move to another list is logged in the destination list.
	a.taskCall("PATCH", second, map[string]any{"list": other})
	moved := rowsOf(a.get("/api/items/" + other + "/activity"))
	if len(moved) == 0 || moved[0]["action"] != "task_moved" {
		t.Errorf("destination feed: %v", moved)
	}

	a.taskCall("DELETE", task, nil)
	rows = rowsOf(a.get(feed))
	if rows[0]["action"] != "task_deleted" {
		t.Errorf("after delete: %v", rows[0])
	}

	// Task rows show in the workspace feed too, and an outsider cannot read the list's feed.
	ws := rowsOf(a.get("/api/workspaces/" + a.ws.Id + "/activity?action=task_deleted,task_created"))
	if len(ws) == 0 {
		t.Error("workspace feed has no task rows")
	}
	if code, _ := a.call("GET", feed, a.outsider, ""); code != http.StatusForbidden {
		t.Errorf("outsider: %d", code)
	}
}

func TestAPriorityChangeJoinsTheTasksRow(t *testing.T) {
	a := newAPI(t)
	list := a.create("", "Probes.dtasks", "tasks")
	feed := "/api/items/" + list + "/activity"
	task := a.taskCall("POST", "", map[string]any{"workspace": a.ws.Id, "list": list, "title": "Review", "priority": "High"})["id"].(string)
	a.taskCall("PATCH", task, map[string]any{"completed": true})
	a.taskCall("PATCH", task, map[string]any{"completed": false})
	a.taskCall("PATCH", task, map[string]any{"priority": "Low"})
	a.taskCall("PATCH", task, map[string]any{"priority": "Medium"})
	rows := rowsOf(a.get(feed + "?task=" + task))
	if len(rows) != 1 || rows[0]["action"] != "task_priority" {
		t.Fatalf("one row ending in the priority change, got %v", rows)
	}
	data := rows[0]["data"].(map[string]any)
	steps, _ := json.Marshal(data["steps"])
	if string(steps) != `["task_created","task_completed","task_reopened","task_priority"]` {
		t.Errorf("steps = %s", steps)
	}
	if tos := data["tos"].(map[string]any); tos["task_priority"] != "Medium" {
		t.Errorf("the priority last set is kept: %v", tos)
	}

	// Clearing it is a change too ("" is a value).
	a.taskCall("PATCH", task, map[string]any{"priority": ""})
	rows = rowsOf(a.get(feed + "?task=" + task))
	if tos := rows[0]["data"].(map[string]any)["tos"].(map[string]any); tos["task_priority"] != "" {
		t.Errorf("cleared priority: %v", tos)
	}
}
