// @file presence_test.go
// @description Tests whiteboard presence: the throttle (five a second per user and board), the endpoint's checks (membership, type, body), and delivery only to members of the board's workspace who subscribed to it.
package realtime_test

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tests"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/subscriptions"

	"drift/internal/items"
	"drift/internal/realtime"
	"drift/internal/testutil"
	"drift/internal/types"
	"drift/internal/workspaces"
)

func TestThrottleAllowsFivePerSecondPerKey(t *testing.T) {
	th := realtime.NewThrottle(200 * time.Millisecond)
	start := time.Unix(1000, 0)
	allowed := 0
	// 50 attempts spread over one second: one every 20 ms.
	for i := 0; i < 50; i++ {
		if th.Allow("board|alice", start.Add(time.Duration(i)*20*time.Millisecond)) {
			allowed++
		}
	}
	if allowed != 5 {
		t.Fatalf("%d positions accepted in a second, want 5", allowed)
	}
	if !th.Allow("board|bob", start) {
		t.Fatal("another user shares the limit")
	}
	if !th.Allow("other|alice", start) {
		t.Fatal("another board shares the limit")
	}
}

func newPresenceEnv(t *testing.T) *env {
	var hub *realtime.Hub
	s := testutil.NewServer(t, func(app *tests.TestApp) {
		workspaces.RegisterHooks(app)
		items.RegisterHooks(app)
		hub = realtime.Register(app)
		app.OnServe().BindFunc(func(se *core.ServeEvent) error {
			items.RegisterRoutes(se.Router)
			realtime.RegisterPresenceRoutes(se.Router)
			return se.Next()
		})
	})
	return &env{t: t, s: s, hub: hub}
}

func (v *env) post(token, id, body string) *httptest.ResponseRecorder {
	v.t.Helper()
	return v.s.Do(testutil.Request{Method: http.MethodPost, URL: "/api/items/" + id + "/presence", Token: token, Body: body})
}

func TestPresenceChecksAndDelivery(t *testing.T) {
	v := newPresenceEnv(t)
	alice := testutil.CreateUser(t, v.s.App, "alice@example.com")
	bob := testutil.CreateUser(t, v.s.App, "bob@example.com")
	mallory := testutil.CreateUser(t, v.s.App, "mallory@example.com")
	ws := testutil.CreateWorkspace(t, v.s.App, alice, "Team")
	testutil.AddMember(t, v.s.App, ws, bob, "member")
	testutil.CreateWorkspace(t, v.s.App, mallory, "Elsewhere")
	board := testutil.CreateItem(t, v.s.App, ws, "", "Plan.dboard", types.TypeWhiteboard)
	folder := testutil.CreateItem(t, v.s.App, ws, "", "Docs", types.TypeFolder)
	page := testutil.CreateItem(t, v.s.App, ws, "", "Notes.dpage", types.TypePage)
	v.hub.Flush()

	topic := realtime.PresenceTopicPrefix + board.Id
	bobClient := v.connect(testutil.Token(t, bob), topic)
	outsider := v.connect(testutil.Token(t, mallory), topic)
	anon := v.connect("", topic)

	aliceToken := testutil.Token(t, alice)
	cases := []struct {
		name  string
		token string
		id    string
		body  string
		want  int
	}{
		{"anonymous", "", board.Id, `{"from":"t1","x":1,"y":2,"tool":"selection"}`, http.StatusUnauthorized},
		{"outsider", testutil.Token(t, mallory), board.Id, `{"from":"t1","x":1,"y":2,"tool":"selection"}`, http.StatusForbidden},
		{"a folder", aliceToken, folder.Id, `{"from":"t1"}`, http.StatusBadRequest},
		{"a page with a cursor", aliceToken, page.Id, `{"from":"t1","state":{"anchor":3,"head":5}}`, http.StatusNoContent},
		{"state that is not an object", aliceToken, board.Id, `{"from":"t1","state":[1,2]}`, http.StatusBadRequest},
		{"state over the limit", aliceToken, board.Id, `{"from":"t1","state":{"a":"` + strings.Repeat("x", 2000) + `"}}`, http.StatusBadRequest},
		{"unknown item", aliceToken, "nonexistent0000", `{"from":"t1","x":1,"y":2,"tool":"selection"}`, http.StatusNotFound},
		{"no sender", aliceToken, board.Id, `{"x":1,"y":2,"tool":"selection"}`, http.StatusBadRequest},
		{"out of range", aliceToken, board.Id, `{"from":"t1","x":1e12,"y":2,"tool":"selection"}`, http.StatusBadRequest},
		{"a long tool name", aliceToken, board.Id, `{"from":"t1","x":1,"y":2,"tool":"` + strings.Repeat("x", 40) + `"}`, http.StatusBadRequest},
		{"ok", aliceToken, board.Id, `{"from":"t1","x":10.5,"y":-4,"tool":"rectangle"}`, http.StatusNoContent},
		{"throttled", aliceToken, board.Id, `{"from":"t1","x":11,"y":-4,"tool":"rectangle"}`, http.StatusTooManyRequests},
	}
	for _, c := range cases {
		if rec := v.post(c.token, c.id, c.body); rec.Code != c.want {
			t.Errorf("%s: %d %s, want %d", c.name, rec.Code, rec.Body.String(), c.want)
		}
	}

	msg, ok := receive(bobClient)
	if !ok {
		t.Fatal("the other member received no position")
	}
	for _, want := range []string{`"from":"t1"`, `"x":10.5`, `"y":-4`, `"tool":"rectangle"`, `"name":"alice@example.com"`} {
		if !strings.Contains(string(msg.Data), want) {
			t.Errorf("message %s lacks %s", msg.Data, want)
		}
	}
	if m, got := receive(bobClient); got {
		t.Errorf("a throttled position was delivered: %s", m.Data)
	}

	// The throttle is per tab: the same person's other tab is not held back by t1's turn, so it can answer a newcomer at once.
	if rec := v.post(aliceToken, board.Id, `{"from":"t2"}`); rec.Code != http.StatusNoContent {
		t.Errorf("another tab of the same person: %d %s, want 204", rec.Code, rec.Body.String())
	}
	if m, got := receive(bobClient); !got || !strings.Contains(string(m.Data), `"from":"t2"`) {
		t.Errorf("the other tab's announcement did not arrive (got %v)", got)
	}
	for name, c := range map[string]*subscriptions.DefaultClient{"outsider": outsider, "anonymous": anon} {
		if m, got := receive(c); got {
			t.Errorf("%s received %s", name, m.Data)
		}
	}
}
