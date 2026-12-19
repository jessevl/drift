// @file records_test.go
// @description Tests that a task write sends its list's record event (SQL update of lastEditedBy), without `doc`, once per burst, and only to members of the workspace.
package realtime_test

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"

	"drift/internal/testutil"
	"drift/internal/types"
)

func (v *env) addTask(token, workspace, list, title string) {
	v.t.Helper()
	body, _ := json.Marshal(map[string]any{"workspace": workspace, "list": list, "title": title})
	rec := v.s.Do(testutil.Request{Method: "POST", URL: "/api/collections/tasks/records", Token: token, Body: string(body)})
	if rec.Code != http.StatusOK {
		v.t.Fatalf("add task = %d %s", rec.Code, rec.Body.String())
	}
}

func TestTaskWritesSendTheListsRecordEventOncePerBurst(t *testing.T) {
	v := newEnv(t)
	alice := testutil.CreateUser(t, v.s.App, "alice@example.com")
	mallory := testutil.CreateUser(t, v.s.App, "mallory@example.com")
	ws := testutil.CreateWorkspace(t, v.s.App, alice, "A")
	testutil.CreateWorkspace(t, v.s.App, mallory, "B")
	list := testutil.CreateItem(t, v.s.App, ws, "", "Groceries.dtasks", types.TypeTasks)
	v.hub.Flush()

	token := testutil.Token(t, alice)
	member := v.connect(token, "items/*")
	outsider := v.connect(testutil.Token(t, mallory), "items/*")

	v.addTask(token, ws.Id, list.Id, "Milk")
	v.addTask(token, ws.Id, list.Id, "Eggs")
	v.addTask(token, ws.Id, list.Id, "Bread")
	v.hub.Flush()

	msg, ok := receive(member)
	if !ok {
		t.Fatal("the member received no record event for the list")
	}
	var event struct {
		Action string         `json:"action"`
		Record map[string]any `json:"record"`
	}
	if err := json.Unmarshal(msg.Data, &event); err != nil {
		t.Fatal(err)
	}
	if event.Action != "update" || event.Record["id"] != list.Id || event.Record["lastEditedBy"] != alice.Id {
		t.Fatalf("event = %s", msg.Data)
	}
	for _, field := range []string{"doc", "docText", "previewStructured"} {
		if strings.Contains(string(msg.Data), `"`+field+`"`) {
			t.Errorf("the event carries %s: %s", field, msg.Data)
		}
	}
	if again, got := receive(member); got {
		t.Fatalf("three task writes sent a second list event: %s", again.Data)
	}
	if m, got := receive(outsider); got {
		t.Fatalf("a member of another workspace received %s", m.Data)
	}
}
