// @file hub_test.go
// @description Tests the debounce with a fake clock and delivery of folder events: only members of the folder's workspace receive them.
package realtime_test

import (
	"net/http"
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

// fakeClock is the elapsed time of the simulated second; the test flushes at every interval boundary, as the hub's ticker does.
type fakeClock struct{ now time.Duration }

func TestFiveThousandCreatesInOneSecondMakeAtMostFiveFolderMessages(t *testing.T) {
	d := realtime.NewDebouncer()
	var messages []realtime.Change
	clock := &fakeClock{}

	const creates = 5000
	for i := 0; i < creates; i++ {
		// Creates are spread evenly over one second; the flush fires at every interval boundary.
		at := time.Second * time.Duration(i) / creates
		for clock.now+realtime.Interval <= at {
			clock.now += realtime.Interval
			messages = append(messages, d.Take()...)
		}
		d.Add("ws", "folder", "folder") // old and new parent are the same folder
	}
	for clock.now < time.Second {
		clock.now += realtime.Interval
		messages = append(messages, d.Take()...)
	}

	if len(messages) == 0 || len(messages) > 5 {
		t.Fatalf("%d folder messages, want 1 to 5", len(messages))
	}
	total := 0
	for _, m := range messages {
		if m.Folder != "folder" || m.Workspace != "ws" {
			t.Fatalf("message = %+v", m)
		}
		total += m.Count
	}
	if total != creates {
		t.Fatalf("messages account for %d changes, want %d", total, creates)
	}
}

func TestDebouncerKeysAndEmptyTake(t *testing.T) {
	d := realtime.NewDebouncer()
	if d.Take() != nil {
		t.Fatal("empty debouncer returned changes")
	}
	d.Add("w1", "", "f1")
	d.Add("w1", "")
	got := map[string]int{}
	for _, c := range d.Take() {
		got[c.Folder] = c.Count
	}
	if got["root:w1"] != 2 || got["f1"] != 1 || len(got) != 2 {
		t.Fatalf("got %v", got)
	}
	if d.Take() != nil {
		t.Fatal("Take did not reset")
	}
}

type env struct {
	t   *testing.T
	s   *testutil.Server
	hub *realtime.Hub
}

func newEnv(t *testing.T) *env {
	var hub *realtime.Hub
	s := testutil.NewServer(t, func(app *tests.TestApp) {
		workspaces.RegisterHooks(app)
		items.RegisterHooks(app)
		hub = realtime.Register(app)
		app.OnServe().BindFunc(func(se *core.ServeEvent) error {
			items.RegisterRoutes(se.Router)
			return se.Next()
		})
	})
	return &env{t: t, s: s, hub: hub}
}

// connect registers a realtime client and subscribes it through the real endpoint, as the SDK does.
func (v *env) connect(token string, topics ...string) *subscriptions.DefaultClient {
	v.t.Helper()
	client := subscriptions.NewDefaultClient()
	v.s.App.SubscriptionsBroker().Register(client)
	body := `{"clientId":"` + client.Id() + `","subscriptions":[`
	for i, topic := range topics {
		if i > 0 {
			body += ","
		}
		body += `"` + topic + `"`
	}
	body += `]}`
	rec := v.s.Do(testutil.Request{Method: "POST", URL: "/api/realtime", Token: token, Body: body})
	if rec.Code != http.StatusNoContent {
		v.t.Fatalf("subscribe = %d %s", rec.Code, rec.Body.String())
	}
	return client
}

func receive(c *subscriptions.DefaultClient) (subscriptions.Message, bool) {
	select {
	case m := <-c.Channel():
		return m, true
	case <-time.After(150 * time.Millisecond):
		return subscriptions.Message{}, false
	}
}

func TestFolderEventsReachOnlyMembersOfTheWorkspace(t *testing.T) {
	v := newEnv(t)
	alice := testutil.CreateUser(t, v.s.App, "alice@example.com")
	mallory := testutil.CreateUser(t, v.s.App, "mallory@example.com")
	wsA := testutil.CreateWorkspace(t, v.s.App, alice, "A")
	testutil.CreateWorkspace(t, v.s.App, mallory, "B")
	folder := testutil.CreateItem(t, v.s.App, wsA, "", "Shared", types.TypeFolder)
	v.hub.Flush() // the setup writes announced themselves

	topic := realtime.TopicPrefix + folder.Id
	member := v.connect(testutil.Token(t, alice), topic)
	outsider := v.connect(testutil.Token(t, mallory), topic)

	testutil.CreateItem(t, v.s.App, wsA, folder.Id, "photo.png", types.TypeFile)
	testutil.CreateItem(t, v.s.App, wsA, folder.Id, "other.png", types.TypeFile)
	v.hub.Flush()

	msg, ok := receive(member)
	if !ok {
		t.Fatal("the member received nothing")
	}
	if msg.Name != topic || string(msg.Data) != `{"changed":2,"folder":"`+folder.Id+`"}` {
		t.Fatalf("message = %s %s", msg.Name, msg.Data)
	}
	if m, got := receive(outsider); got {
		t.Fatalf("a member of another workspace received %s", m.Data)
	}
}

func TestAnonymousSubscribersAndOtherTopicsReceiveNothing(t *testing.T) {
	v := newEnv(t)
	alice := testutil.CreateUser(t, v.s.App, "alice@example.com")
	ws := testutil.CreateWorkspace(t, v.s.App, alice, "A")
	folder := testutil.CreateItem(t, v.s.App, ws, "", "F", types.TypeFolder)
	v.hub.Flush()

	anon := v.connect("", realtime.TopicPrefix+folder.Id)
	elsewhere := v.connect(testutil.Token(t, alice), realtime.TopicPrefix+"someotherfolder")

	testutil.CreateItem(t, v.s.App, ws, folder.Id, "a.png", types.TypeFile)
	v.hub.Flush()
	for name, c := range map[string]*subscriptions.DefaultClient{"anonymous": anon, "other topic": elsewhere} {
		if m, got := receive(c); got {
			t.Errorf("%s client received %s", name, m.Data)
		}
	}
}

func TestRootEventsAndServiceMovesAreAnnounced(t *testing.T) {
	v := newEnv(t)
	alice := testutil.CreateUser(t, v.s.App, "alice@example.com")
	ws := testutil.CreateWorkspace(t, v.s.App, alice, "A")
	v.hub.Flush()
	client := v.connect(testutil.Token(t, alice), realtime.TopicPrefix+realtime.RootPrefix+ws.Id)

	testutil.CreateItem(t, v.s.App, ws, "", "top.png", types.TypeFile)
	v.hub.Flush()
	if _, ok := receive(client); !ok {
		t.Fatal("no root event")
	}

	realtime.NotifyFolders(v.s.App, ws.Id, "")
	v.hub.Flush()
	if _, ok := receive(client); !ok {
		t.Fatal("NotifyFolders for the root was not delivered")
	}

	// Without a registered hub the call is a no-op.
	realtime.NotifyFolders(testutil.NewApp(t), ws.Id, "x")
}

func TestItemMessagesAreFilteredBeforeDelivery(t *testing.T) {
	v := newEnv(t)
	alice := testutil.CreateUser(t, v.s.App, "alice@example.com")
	ws := testutil.CreateWorkspace(t, v.s.App, alice, "A")
	client := v.connect(testutil.Token(t, alice), "items/*")

	testutil.CreateItem(t, v.s.App, ws, "", "Doc.dpage", types.TypePage)
	file := testutil.CreateItem(t, v.s.App, ws, "", "x.bin", types.TypeFile)

	// The hook runs where PocketBase writes the message to the connection, so run it directly on what was queued.
	var delivered []string
	deadline := time.After(500 * time.Millisecond)
loop:
	for {
		select {
		case m := <-client.Channel():
			event := &core.RealtimeMessageEvent{Message: &m}
			err := v.s.App.OnRealtimeMessageSend().Trigger(event, func(e *core.RealtimeMessageEvent) error {
				delivered = append(delivered, string(e.Message.Data))
				return nil
			})
			if err != nil {
				t.Fatal(err)
			}
		case <-deadline:
			break loop
		}
	}
	for _, d := range delivered {
		if strings.Contains(d, `"doc"`) || strings.Contains(d, `"docText"`) || strings.Contains(d, file.Id) {
			t.Errorf("unfiltered message delivered: %s", d)
		}
	}
	if len(delivered) == 0 {
		t.Fatal("the page message was not delivered at all")
	}
}

func TestMovesAnnounceBothFolders(t *testing.T) {
	v := newEnv(t)
	alice := testutil.CreateUser(t, v.s.App, "alice@example.com")
	token := testutil.Token(t, alice)
	ws := testutil.CreateWorkspace(t, v.s.App, alice, "A")
	from := testutil.CreateItem(t, v.s.App, ws, "", "From", types.TypeFolder)
	to := testutil.CreateItem(t, v.s.App, ws, "", "To", types.TypeFolder)
	file := testutil.CreateItem(t, v.s.App, ws, from.Id, "x.bin", types.TypeFile)
	v.hub.Flush()
	fromClient := v.connect(token, realtime.TopicPrefix+from.Id)
	toClient := v.connect(token, realtime.TopicPrefix+to.Id)

	rec := v.s.Do(testutil.Request{Method: "POST", URL: "/api/items/move", Token: token, Body: `{"ids":["` + file.Id + `"],"target":"` + to.Id + `"}`})
	if rec.Code != http.StatusOK {
		t.Fatalf("move = %d %s", rec.Code, rec.Body.String())
	}
	v.hub.Flush()
	for name, c := range map[string]*subscriptions.DefaultClient{"source": fromClient, "target": toClient} {
		if _, ok := receive(c); !ok {
			t.Errorf("no event for the %s folder", name)
		}
	}
}

func TestStructuralChangesSignalTheWorkspaceToItsMembersOnly(t *testing.T) {
	v := newEnv(t)
	alice := testutil.CreateUser(t, v.s.App, "alice@example.com")
	mallory := testutil.CreateUser(t, v.s.App, "mallory@example.com")
	ws := testutil.CreateWorkspace(t, v.s.App, alice, "A")
	page := testutil.CreateItem(t, v.s.App, ws, "", "Doomed.dpage", types.TypePage)
	v.hub.Flush()
	topic := realtime.TopicPrefix + realtime.StructureKey(ws.Id)
	member := v.connect(testutil.Token(t, alice), topic)
	outsider := v.connect(testutil.Token(t, mallory), topic)

	rec := v.s.Do(testutil.Request{Method: "DELETE", URL: "/api/items/" + page.Id, Token: testutil.Token(t, alice)})
	if rec.Code != http.StatusNoContent {
		t.Fatalf("trash = %d %s", rec.Code, rec.Body.String())
	}
	v.hub.Flush()
	if _, ok := receive(member); !ok {
		t.Error("the member got no structure event for the trash")
	}
	if msg, ok := receive(outsider); ok {
		t.Errorf("an outsider got %s", msg.Data)
	}
}
