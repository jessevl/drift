// @file notify_test.go
// @description Tests of the inbox: Add skips the actor and duplicates, the list and unread count are per person and workspace, marking read (some, all, unread again), access, and pruning.
package notify_test

import (
	"encoding/json"
	"net/http"
	"testing"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tests"

	"drift/internal/notify"
	"drift/internal/testutil"
	"drift/internal/workspaces"
)

func TestInbox(t *testing.T) {
	s := testutil.NewServer(t, func(app *tests.TestApp) {
		workspaces.RegisterHooks(app)
		app.OnServe().BindFunc(func(se *core.ServeEvent) error {
			notify.RegisterRoutes(se.Router)
			return se.Next()
		})
	})
	me := testutil.CreateUser(t, s.App, "me@example.com")
	ana := testutil.CreateUser(t, s.App, "ana@example.com")
	outsider := testutil.CreateUser(t, s.App, "out@example.com")
	ws := testutil.CreateWorkspace(t, s.App, me, "Team")
	testutil.AddMember(t, s.App, ws, ana, "member")
	other := testutil.CreateWorkspace(t, s.App, me, "Other")

	sent, err := notify.Add(s.App, notify.Notification{Workspace: ws.Id, Kind: notify.KindMention, Actor: ana.Id, Base: "b", Row: "r", Title: "Base › Row", Excerpt: "hi"}, []string{me.Id, me.Id, ana.Id, ""})
	if err != nil || len(sent) != 1 || sent[0] != me.Id {
		t.Fatalf("sent = %v (%v)", sent, err)
	}
	if _, err := notify.Add(s.App, notify.Notification{Workspace: other.Id, Kind: notify.KindComment, Actor: ana.Id, Title: "x"}, []string{me.Id}); err != nil {
		t.Fatal(err)
	}

	get := func(token, workspace string) (int, map[string]json.RawMessage) {
		rec := s.Get("/api/me/notifications?workspace="+workspace, token)
		var out map[string]json.RawMessage
		_ = json.Unmarshal(rec.Body.Bytes(), &out)
		return rec.Code, out
	}
	mine := testutil.Token(t, me)
	code, out := get(mine, ws.Id)
	var list []notify.Notification
	_ = json.Unmarshal(out["notifications"], &list)
	if code != http.StatusOK || len(list) != 1 || list[0].Title != "Base › Row" || string(out["unread"]) != "1" {
		t.Fatalf("list = %d %s", code, out)
	}
	if _, out := get(testutil.Token(t, ana), ws.Id); string(out["unread"]) != "0" {
		t.Errorf("Ana sees %s unread", out["unread"])
	}
	if code, _ := get(testutil.Token(t, outsider), ws.Id); code != http.StatusForbidden {
		t.Errorf("an outsider read the inbox: %d", code)
	}

	read := func(body string) map[string]json.RawMessage {
		rec := s.Do(testutil.Request{Method: "POST", URL: "/api/me/notifications/read", Token: mine, Body: body})
		var out map[string]json.RawMessage
		_ = json.Unmarshal(rec.Body.Bytes(), &out)
		if rec.Code != http.StatusOK {
			t.Fatalf("read %s = %d %s", body, rec.Code, rec.Body.String())
		}
		return out
	}
	if out := read(`{"workspace":"` + ws.Id + `","ids":["` + list[0].ID + `"]}`); string(out["unread"]) != "0" {
		t.Errorf("after reading one: %s", out["unread"])
	}
	if out := read(`{"workspace":"` + ws.Id + `","ids":["` + list[0].ID + `"],"unread":true}`); string(out["unread"]) != "1" {
		t.Errorf("after marking unread: %s", out["unread"])
	}
	if out := read(`{"workspace":"` + ws.Id + `","all":true}`); string(out["unread"]) != "0" {
		t.Errorf("after reading all: %s", out["unread"])
	}
	if _, out := get(mine, other.Id); string(out["unread"]) != "1" {
		t.Errorf("reading all touched another workspace: %s", out["unread"])
	}

	if err := notify.Prune(s.App, "2999-01-01", "2000-01-01"); err != nil {
		t.Fatal(err)
	}
	if _, out := get(mine, ws.Id); string(out["notifications"]) != "[]" {
		t.Errorf("a read notification survived the prune: %s", out["notifications"])
	}
	if _, out := get(mine, other.Id); string(out["unread"]) != "1" {
		t.Errorf("the prune took an unread one: %s", out["unread"])
	}
}
