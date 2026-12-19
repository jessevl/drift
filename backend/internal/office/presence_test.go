// @file presence_test.go
// @description Editing presence: pushed over the realtime presence layer (topic presence/office:<workspace>) to members only when someone takes, keeps and releases a file; the heartbeat lists fresh editors only; GET /api/office/editing lists fresh sessions per file, for members only.
package office_test

import (
	"net/http"
	"strings"
	"testing"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/subscriptions"

	"drift/internal/realtime"
	"drift/internal/testutil"
)

func (h *harness) listen(token, topic string) *subscriptions.DefaultClient {
	h.t.Helper()
	client := subscriptions.NewDefaultClient()
	h.s.App.SubscriptionsBroker().Register(client)
	rec := h.s.Do(testutil.Request{Method: http.MethodPost, URL: "/api/realtime", Token: token, Body: `{"clientId":"` + client.Id() + `","subscriptions":["` + topic + `"]}`})
	if rec.Code != http.StatusNoContent {
		h.t.Fatalf("subscribe = %d %s", rec.Code, rec.Body)
	}
	return client
}

func next(c *subscriptions.DefaultClient) (string, bool) {
	select {
	case m := <-c.Channel():
		return string(m.Data), true
	case <-time.After(500 * time.Millisecond):
		return "", false
	}
}

func TestEditingPresenceIsPushedToMembers(t *testing.T) {
	h := newHarness(t)
	a := h.newFile("Plan.docx", []byte("v1"))
	stranger := testutil.CreateUser(t, h.s.App, "stranger@example.com")
	testutil.CreateWorkspace(t, h.s.App, stranger, "Elsewhere")

	topic := realtime.PresenceTopicPrefix + realtime.EditingTopicKey(h.ws.Id)
	watcher := h.listen(testutil.Token(t, h.owner), topic)
	outsider := h.listen(testutil.Token(t, stranger), topic)

	member := testutil.Token(t, h.member)
	lock := h.lockID(a, member)
	msg, ok := next(watcher)
	if !ok || !strings.Contains(msg, `"editing":true`) || !strings.Contains(msg, `"item":"`+a.Id+`"`) || !strings.Contains(msg, `"user":"`+h.member.Id+`"`) {
		t.Fatalf("opening the editor must be pushed: %q %v", msg, ok)
	}
	h.api("POST", "/api/items/"+a.Id+"/office-lock/refresh", member, `{"lock":"`+lock+`"}`)
	if msg, ok := next(watcher); !ok || !strings.Contains(msg, `"editing":true`) {
		t.Errorf("the heartbeat repeats the presence: %q %v", msg, ok)
	}
	// Closing the editor ends this person's presence at once.
	h.release(a, member, lock)
	if msg, ok := next(watcher); !ok || !strings.Contains(msg, `"editing":false`) {
		t.Errorf("leaving must be pushed: %q %v", msg, ok)
	}
	if n := h.count("SELECT COUNT(*) FROM office_sessions WHERE item = {:i}", dbx.Params{"i": a.Id}); n != 0 {
		t.Errorf("the session row stays after leaving: %d", n)
	}
	if msg, ok := next(outsider); ok {
		t.Errorf("a stranger received %s", msg)
	}
}

func TestPresenceHeartbeatListsFreshEditors(t *testing.T) {
	h := newHarness(t)
	a := h.newFile("Plan.docx", []byte("v1"))
	member := testutil.Token(t, h.member)
	lock := h.lockID(a, member)
	// The owner looked at it in the editor a minute ago (read-only, but present).
	h.exec("INSERT INTO office_sessions (id, item, user, ping) VALUES ('s-owner', {:i}, {:u}, {:p})",
		dbx.Params{"i": a.Id, "u": h.owner.Id, "p": time.Now().Add(-time.Minute).UTC().Format("2006-01-02 15:04:05.000Z")})
	out := h.api("POST", "/api/items/"+a.Id+"/office-lock/refresh", member, `{"lock":"`+lock+`"}`)
	if editors, _ := out["editors"].([]any); len(editors) != 2 {
		t.Fatalf("editors %v", out)
	}
	h.exec("UPDATE office_sessions SET ping = '2020-01-01 00:00:00.000Z' WHERE user = {:u}", dbx.Params{"u": h.owner.Id})
	out = h.api("POST", "/api/items/"+a.Id+"/office-lock/refresh", member, `{"lock":"`+lock+`"}`)
	if editors, _ := out["editors"].([]any); len(editors) != 1 {
		t.Errorf("a stale heartbeat drops out: %v", out)
	}
}

func TestEditingListsFreshSessionsPerFile(t *testing.T) {
	h := newHarness(t)
	a := h.newFile("Plan.docx", []byte("v1"))
	b := h.newFile("Other.docx", []byte("v1"))
	h.lockID(a, testutil.Token(t, h.member))
	h.lockID(b, testutil.Token(t, h.owner))
	h.exec("UPDATE office_sessions SET ping = '2020-01-01 00:00:00.000Z' WHERE item = {:i}", dbx.Params{"i": b.Id})

	out := h.api("GET", "/api/office/editing?workspace="+h.ws.Id, testutil.Token(t, h.owner), "")
	items, _ := out["items"].(map[string]any)
	if len(items) != 1 || items[a.Id] == nil {
		t.Fatalf("only the fresh session counts: %v", out)
	}
	if first, _ := items[a.Id].([]any); len(first) != 1 || first[0].(map[string]any)["name"] != "member@example.com" {
		t.Errorf("editors %v", items[a.Id])
	}
	outsider := testutil.Token(t, testutil.CreateUser(t, h.s.App, "x@example.com"))
	if rec := h.call("GET", "/api/office/editing?workspace="+h.ws.Id, outsider, ""); rec.Code != http.StatusForbidden {
		t.Errorf("outsider: %d", rec.Code)
	}
}
