// @file presence.go
// @description Item presence: POST /api/items/{id}/presence announces that this person has an item open, with an optional pointer and a small state payload (a text cursor or selection), and fans it out as a realtime message on the topic "presence/<itemId>" to members of the item's workspace who have it open. Nothing is stored; the only state is the throttle.
// Used by: internal/server (RegisterRoutes). Contract in docs/api/presence.md.
//
// The realtime hub only sends record events, so presence needs its own small channel. A client subscribes to
// `presence/<itemId>` like to any PocketBase topic; the server delivers only to clients whose authenticated user is a
// member of the item's workspace, as folder events do. A sender (a tab) is limited to five accepted positions per second per
// board; the rest are answered 429 and dropped, which is right for a pointer (the next position replaces them).
package realtime

import (
	"encoding/json"
	"math"
	"net/http"
	"strings"
	"sync"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/apis"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/routine"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/subscriptions"

	"drift/internal/types"
	"drift/internal/workspaces"
)

// PresenceTopicPrefix starts the topic of a board.
const PresenceTopicPrefix = "presence/"

// presenceInterval is the least time between two accepted positions of one user on one board (5 per second).
const presenceInterval = 200 * time.Millisecond

// presenceTTL is how long an idle throttle entry is kept before it is swept.
const presenceTTL = time.Minute

// maxStateBytes bounds the free-form state a client sends with its presence (a cursor, a selection).
const maxStateBytes = 1024

// maxCoordinate bounds a scene coordinate; Excalidraw scenes stay far inside it.
const maxCoordinate = 1e7

// Throttle limits how often a key may act.
type Throttle struct {
	mu       sync.Mutex
	interval time.Duration
	last     map[string]time.Time
}

// NewThrottle returns a limiter that lets a key through once per interval.
func NewThrottle(interval time.Duration) *Throttle {
	return &Throttle{interval: interval, last: map[string]time.Time{}}
}

// Allow reports whether the key may act at now, and records it when it may. Idle keys are swept as the map grows.
func (t *Throttle) Allow(key string, now time.Time) bool {
	t.mu.Lock()
	defer t.mu.Unlock()
	if prev, ok := t.last[key]; ok && now.Sub(prev) < t.interval {
		return false
	}
	if len(t.last) > 1024 {
		for k, at := range t.last {
			if now.Sub(at) > presenceTTL {
				delete(t.last, k)
			}
		}
	}
	t.last[key] = now
	return true
}

type presenceBody struct {
	// From identifies the sending tab, so a client can skip its own message (a user may have several tabs open).
	From string  `json:"from"`
	X    float64 `json:"x"`
	Y    float64 `json:"y"`
	Tool string  `json:"tool"`
	// State is an optional JSON object the client defines (a text cursor, a selection); the server only relays it.
	State json.RawMessage `json:"state"`
	// Leave tells the others this tab closed the item; it is not throttled.
	Leave bool `json:"leave"`
}

// RegisterPresenceRoutes binds the presence endpoint.
func RegisterPresenceRoutes(r *router.Router[*core.RequestEvent]) {
	throttle := NewThrottle(presenceInterval)
	r.POST("/api/items/{id}/presence", postPresence(throttle, time.Now)).Bind(apis.RequireAuth("users"))
}

func postPresence(throttle *Throttle, now func() time.Time) func(e *core.RequestEvent) error {
	return func(e *core.RequestEvent) error {
		id := e.Request.PathValue("id")
		rec, err := e.App.FindRecordById("items", id)
		if err != nil || rec.GetString("deleted") != "" {
			return router.NewNotFoundError("Item not found", nil)
		}
		if _, err := workspaces.RequireMember(e, rec.GetString("workspace"), workspaces.RoleMember); err != nil {
			return err
		}
		if rec.GetString("type") == types.TypeFolder {
			return router.NewBadRequestError("Presence is for documents and files, not folders", nil)
		}
		var body presenceBody
		if err := e.BindBody(&body); err != nil {
			return router.NewBadRequestError("Invalid body", nil)
		}
		if bad(body.X) || bad(body.Y) || len(body.Tool) > 24 || len(body.From) > 64 || body.From == "" || !validState(body.State) {
			return router.NewBadRequestError("Invalid position", nil)
		}
		// Per tab (`from`), not per person: someone with the item open on two devices answers a newcomer from each, and one
		// tab's pointer must not use up the other's turn.
		if !body.Leave && !throttle.Allow(id+"|"+e.Auth.Id+"|"+body.From, now()) {
			e.Response.Header().Set("Retry-After", "1")
			return router.NewApiError(http.StatusTooManyRequests, "Too many positions; the next one replaces this one", nil)
		}
		name := e.Auth.GetString("name")
		if name == "" {
			name, _, _ = strings.Cut(e.Auth.GetString("email"), "@")
		}
		fanOutPresence(e.App, id, rec.GetString("workspace"), map[string]any{
			"from": body.From, "user": e.Auth.Id, "name": name, "x": body.X, "y": body.Y, "tool": body.Tool,
			"state": body.State, "leave": body.Leave,
		})
		return e.NoContent(http.StatusNoContent)
	}
}

// validState accepts no state, JSON null, or a small JSON object.
func validState(raw json.RawMessage) bool {
	if len(raw) == 0 || string(raw) == "null" {
		return true
	}
	var obj map[string]json.RawMessage
	return len(raw) <= maxStateBytes && json.Unmarshal(raw, &obj) == nil
}

func bad(v float64) bool { return math.IsNaN(v) || math.IsInf(v, 0) || math.Abs(v) > maxCoordinate }

// EditingTopicKey is the "item" part of the topic that carries document-editor presence for a whole workspace
// (`presence/office:<workspaceId>`): a Drive listing shows who edits any of its files, so it cannot subscribe per file.
func EditingTopicKey(workspace string) string { return "office:" + workspace }

// PublishEditing tells the members of the workspace that someone started, kept or stopped editing a file in the
// document editor. Nothing is stored; the clients' tables expire entries that stop being repeated.
func PublishEditing(app core.App, workspace string, payload map[string]any) {
	fanOutPresence(app, EditingTopicKey(workspace), workspace, payload)
}

// fanOutPresence sends the message to every subscribed client whose user belongs to the workspace.
func fanOutPresence(app core.App, item, workspace string, payload map[string]any) {
	clients := app.SubscriptionsBroker().Clients()
	if len(clients) == 0 {
		return
	}
	data, err := json.Marshal(payload)
	if err != nil {
		return
	}
	topic := PresenceTopicPrefix + item
	members := map[string]bool{}
	isMember := func(user string) bool {
		if v, ok := members[user]; ok {
			return v
		}
		var n int
		err := app.DB().NewQuery("SELECT COUNT(*) FROM workspace_members WHERE workspace = {:w} AND user = {:u}").
			Bind(dbx.Params{"w": workspace, "u": user}).Row(&n)
		members[user] = err == nil && n > 0
		return members[user]
	}
	for _, client := range clients {
		subs := client.Subscriptions(topic + "?") // "?" ends the topic before any subscription options
		if len(subs) == 0 {
			continue
		}
		user, _ := client.Get(apis.RealtimeClientAuthKey).(*core.Record)
		if user == nil || user.Collection().Name != "users" || !isMember(user.Id) {
			continue
		}
		for name := range subs {
			// The message name is the subscription string, which is how the SDK finds its listener.
			msg := subscriptions.Message{Name: name, Data: data}
			routine.FireAndForget(func() { client.Send(msg) })
		}
	}
}
