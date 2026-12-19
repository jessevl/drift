// @file last_edited_by_test.go
// @description Tests that the server alone writes items.lastEditedBy: a new item, a rename, a document change and a task change set it to the signed-in person; metadata changes and client values do not; listings carry it.
package items_test

import (
	"encoding/json"
	"net/http"
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/testutil"
)

func (a *api) lastEditedBy(id string) string {
	a.t.Helper()
	var v string
	if err := a.s.App.DB().NewQuery("SELECT COALESCE(lastEditedBy, '') FROM items WHERE id = {:id}").Bind(dbx.Params{"id": id}).Row(&v); err != nil {
		a.t.Fatal(err)
	}
	return v
}

func (a *api) forceEditor(id, user string) {
	a.t.Helper()
	if _, err := a.s.App.DB().NewQuery("UPDATE items SET lastEditedBy = {:u} WHERE id = {:id}").Bind(dbx.Params{"u": user, "id": id}).Execute(); err != nil {
		a.t.Fatal(err)
	}
}

func (a *api) patchItem(id string, body map[string]any) {
	a.t.Helper()
	raw, _ := json.Marshal(body)
	if code, resp := a.call("PATCH", "/api/collections/items/records/"+id, a.member, string(raw)); code != http.StatusOK {
		a.t.Fatalf("patch %s: %d %v", id, code, resp)
	}
}

func TestLastEditedByIsServerWritten(t *testing.T) {
	a := newAPI(t)
	me := a.memberUser.Id
	other := testutil.CreateUser(t, a.s.App, "mila@example.com").Id

	// A client cannot choose the editor of a new item.
	raw, _ := json.Marshal(map[string]any{"workspace": a.ws.Id, "parent": "", "name": "Plan.dpage", "type": "page", "lastEditedBy": other})
	code, resp := a.call("POST", "/api/collections/items/records", a.member, string(raw))
	if code != http.StatusOK {
		t.Fatalf("create: %d %v", code, resp)
	}
	page := resp["id"].(string)
	if got := a.lastEditedBy(page); got != me {
		t.Fatalf("new item: lastEditedBy %q, want the creator", got)
	}

	// Metadata does not make a person the editor, and a client value is ignored.
	a.forceEditor(page, other)
	a.patchItem(page, map[string]any{"color": "teal", "lastEditedBy": me})
	if got := a.lastEditedBy(page); got != other {
		t.Errorf("after a color change: %q", got)
	}

	a.patchItem(page, map[string]any{"name": "Roadmap.dpage"})
	if got := a.lastEditedBy(page); got != me {
		t.Errorf("after a rename: %q", got)
	}

	a.forceEditor(page, other)
	a.patchItem(page, map[string]any{"doc": map[string]any{"type": "doc", "content": []any{}}})
	if got := a.lastEditedBy(page); got != me {
		t.Errorf("after a document change: %q", got)
	}
}

func TestTaskWriteSetsTheListsEditor(t *testing.T) {
	a := newAPI(t)
	list := a.create("", "Groceries.dtasks", "tasks")
	a.forceEditor(list, testutil.CreateUser(t, a.s.App, "mila@example.com").Id)
	a.taskCall("POST", "", map[string]any{"workspace": a.ws.Id, "list": list, "title": "Milk"})
	if got := a.lastEditedBy(list); got != a.memberUser.Id {
		t.Errorf("after adding a task: %q", got)
	}
}

func TestListingsCarryTheEditor(t *testing.T) {
	a := newAPI(t)
	folder := a.create("", "Docs", "folder")
	a.create(folder, "One.dpage", "page")
	resp := a.get("/api/folders/" + folder + "/children?view=table")
	rows := resp["items"].([]any)
	if len(rows) != 1 {
		t.Fatalf("rows: %v", resp)
	}
	if got := rows[0].(map[string]any)["lastEditedBy"]; got != a.memberUser.Id {
		t.Errorf("listing row lastEditedBy %v", got)
	}
}
