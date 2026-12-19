// @file presence_state_test.go
// @description Presence relays a client's state payload and an unthrottled leave message to the other members.
package realtime_test

import (
	"net/http"
	"strings"
	"testing"

	"drift/internal/realtime"
	"drift/internal/testutil"
	"drift/internal/types"
)

func TestPresenceStateAndLeaveAreRelayed(t *testing.T) {
	v := newPresenceEnv(t)
	alice := testutil.CreateUser(t, v.s.App, "alice@example.com")
	bob := testutil.CreateUser(t, v.s.App, "bob@example.com")
	ws := testutil.CreateWorkspace(t, v.s.App, alice, "Team")
	testutil.AddMember(t, v.s.App, ws, bob, "member")
	page := testutil.CreateItem(t, v.s.App, ws, "", "Notes.dpage", types.TypePage)
	v.hub.Flush()

	bobClient := v.connect(testutil.Token(t, bob), realtime.PresenceTopicPrefix+page.Id)
	aliceToken := testutil.Token(t, alice)
	if rec := v.post(aliceToken, page.Id, `{"from":"t1","state":{"anchor":3,"head":5}}`); rec.Code != http.StatusNoContent {
		t.Fatalf("join: %d %s", rec.Code, rec.Body.String())
	}
	msg, ok := receive(bobClient)
	if !ok || !strings.Contains(string(msg.Data), `"state":{"anchor":3,"head":5}`) {
		t.Fatalf("state not relayed: %v %s", ok, msg.Data)
	}
	// Leaving right after a position is not throttled, so the others drop the person at once.
	if rec := v.post(aliceToken, page.Id, `{"from":"t1","leave":true}`); rec.Code != http.StatusNoContent {
		t.Fatalf("leave: %d", rec.Code)
	}
	msg, ok = receive(bobClient)
	if !ok || !strings.Contains(string(msg.Data), `"leave":true`) {
		t.Fatalf("leave not relayed: %v %s", ok, msg.Data)
	}
}
