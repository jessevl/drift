// @file tasktimes_test.go
// @description Tests the time of day and length of a task through the record API: valid and invalid values, a cleared date dropping the time, and the activity text.
package items_test

import (
	"encoding/json"
	"net/http"
	"testing"
)

func TestTaskTimes(t *testing.T) {
	a := newAPI(t)
	list := a.create("", "Plan.dtasks", "tasks")
	post := func(body map[string]any) (int, map[string]any) {
		body["workspace"], body["list"] = a.ws.Id, list
		raw, _ := json.Marshal(body)
		return a.call("POST", "/api/collections/tasks/records", a.member, string(raw))
	}

	// An untimed task reads as null and no length.
	plain := a.taskCall("POST", "", map[string]any{"workspace": a.ws.Id, "list": list, "title": "Plain"})
	if plain["dueTime"] != nil || plain["durationMinutes"].(float64) != 0 {
		t.Errorf("untimed task: %v %v", plain["dueTime"], plain["durationMinutes"])
	}

	// Midnight is a time, not "none".
	code, resp := post(map[string]any{"title": "Midnight", "dueDate": "2026-10-19", "dueTime": 0})
	if code != http.StatusOK || resp["dueTime"] == nil || resp["dueTime"].(float64) != 0 {
		t.Fatalf("midnight: %d %v", code, resp)
	}

	timed := a.taskCall("POST", "", map[string]any{"workspace": a.ws.Id, "list": list, "title": "Call", "dueDate": "2026-10-19", "dueTime": 600, "durationMinutes": 30})
	id := timed["id"].(string)
	if timed["dueTime"].(float64) != 600 || timed["durationMinutes"].(float64) != 30 {
		t.Errorf("timed task: %v", timed)
	}

	for name, body := range map[string]map[string]any{
		"negative":    {"title": "x", "dueDate": "2026-10-19", "dueTime": -5},
		"past a day":  {"title": "x", "dueDate": "2026-10-19", "dueTime": 1440},
		"fractional":  {"title": "x", "dueDate": "2026-10-19", "dueTime": 10.5},
		"not numeric": {"title": "x", "dueDate": "2026-10-19", "dueTime": "10:00"},
		"long":        {"title": "x", "dueDate": "2026-10-19", "durationMinutes": 1441},
	} {
		if code, _ := post(body); code != http.StatusBadRequest {
			t.Errorf("%s: status %d, want 400", name, code)
		}
	}

	// Dropping the day drops the time but keeps the length.
	cleared := a.taskCall("PATCH", id, map[string]any{"dueDate": ""})
	if cleared["dueTime"] != nil || cleared["durationMinutes"].(float64) != 30 {
		t.Errorf("after clearing the date: %v %v", cleared["dueTime"], cleared["durationMinutes"])
	}

	// A time on a task with no day is dropped too.
	if code, resp := post(map[string]any{"title": "No day", "dueTime": 90}); code != http.StatusOK || resp["dueTime"] != nil {
		t.Errorf("time without a day: %d %v", code, resp["dueTime"])
	}

	// Scheduling is logged with the time.
	a.taskCall("PATCH", id, map[string]any{"dueDate": "2026-10-20", "dueTime": 615})
	rows := rowsOf(a.get("/api/items/" + list + "/activity"))
	found := false
	for _, r := range rows {
		if data, ok := r["data"].(map[string]any); ok && data["task"] == id && data["to"] == "2026-10-20 10:15" {
			found = true
		}
	}
	if !found {
		t.Errorf("activity has no row for 2026-10-20 10:15: %v", rows)
	}
}
