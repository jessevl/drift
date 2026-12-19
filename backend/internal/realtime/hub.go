// @file hub.go
// @description Wires realtime into the app: message filtering, debounced folder events, and delivery to members of the right workspace.
// Used by: internal/server (Register, Start), internal/items (NotifyFolders).
//
// Folder events are custom messages on the topic "folders/<id>" (or "folders/root:<workspace>") with the data
// {"folder": <key>, "changed": <n>}. Clients subscribe to the topic like to any PocketBase topic; the server only
// delivers it to clients whose authenticated user is a member of the folder's workspace.
package realtime

import (
	"context"
	"encoding/json"
	"strings"
	"sync"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/apis"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/routine"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/subscriptions"

	"drift/internal/patch"
)

// Interval is how often the collected folder changes are broadcast.
const Interval = 250 * time.Millisecond

// TopicPrefix starts the topic of a folder.
const TopicPrefix = "folders/"

const storeKey = "drift.realtime"

// Hub owns the debouncer of one app.
type Hub struct {
	app  core.App
	deb  *Debouncer
	recs *recordSet

	kick chan struct{}

	mu     sync.Mutex
	cancel context.CancelFunc
	done   chan struct{}
}

// Register binds the message filter and the item hooks, and stores the hub for NotifyFolders. Call once at startup.
func Register(app core.App) *Hub {
	h := &Hub{app: app, deb: NewDebouncer(), recs: newRecordSet(), kick: make(chan struct{}, 1)}
	h.deb.wake, h.recs.wake = h.kick, h.kick
	app.Store().Set(storeKey, h)

	app.OnRealtimeMessageSend().BindFunc(func(e *core.RealtimeMessageEvent) error {
		out, keep := Filter(e.Message.Data, patch.Pending)
		if !keep {
			return nil // skip delivery: the connection loop only writes when Next runs
		}
		e.Message.Data = out
		return e.Next()
	})

	// Record writes announce their folder here; services that write with SQL call NotifyFolders themselves.
	notify := func(e *core.RecordEvent) error {
		rec := e.Record
		if !rec.GetBool("hidden") {
			workspace := rec.GetString("workspace")
			h.deb.Add(workspace, rec.GetString("parent"), rec.Original().GetString("parent"))
		}
		return e.Next()
	}
	app.OnRecordAfterCreateSuccess("items").BindFunc(notify)
	app.OnRecordAfterUpdateSuccess("items").BindFunc(notify)
	app.OnRecordAfterDeleteSuccess("items").BindFunc(notify)
	return h
}

// BaseKey is the folder key (and, after TopicPrefix, the topic) that announces changed rows of a base: clients
// subscribed to "folders/base:<id>" fetch the rows changed since their cursor. It rides the folder debouncer, so a
// burst of row writes sends one message per 250 ms.
func BaseKey(base string) string { return "base:" + base }

// Get returns the hub registered for the app, or nil.
func Get(app core.App) *Hub {
	h, _ := app.Store().Get(storeKey).(*Hub)
	return h
}

// NotifyFolders announces that the contents of the folders changed ("" is the workspace root). It does nothing
// when realtime is not registered, so services can call it unconditionally.
func NotifyFolders(app core.App, workspace string, folders ...string) {
	if h := Get(app); h != nil {
		h.deb.Add(workspace, folders...)
	}
}

// Start broadcasts the collected changes until Stop: a change starts a timer of Interval, so a burst goes out as one
// message per folder, and while nothing changes the loop sleeps (no ticker wakes an idle server).
func (h *Hub) Start() {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.cancel != nil {
		return
	}
	ctx, cancel := context.WithCancel(context.Background())
	h.cancel, h.done = cancel, make(chan struct{})
	go func() {
		defer close(h.done)
		for {
			select {
			case <-ctx.Done():
				return
			case <-h.kick:
			}
			t := time.NewTimer(Interval)
			select {
			case <-ctx.Done():
				t.Stop()
				return
			case <-t.C:
				h.Flush()
			}
		}
	}()
}

// Stop ends the broadcast loop.
func (h *Hub) Stop() {
	h.mu.Lock()
	cancel, done := h.cancel, h.done
	h.cancel = nil
	h.mu.Unlock()
	if cancel != nil {
		cancel()
		<-done
	}
}

// Flush broadcasts the changes collected so far: one message per folder and one per record written with SQL.
func (h *Hub) Flush() {
	if ids := h.recs.take(); len(ids) > 0 {
		broadcastRecords(h.app, ids)
	}
	changes := h.deb.Take()
	if len(changes) == 0 {
		return
	}
	broadcast(h.app, changes)
}

// broadcast sends each change to the clients that subscribed to its topic and belong to its workspace.
func broadcast(app core.App, changes []Change) {
	clients := app.SubscriptionsBroker().Clients()
	if len(clients) == 0 {
		return
	}
	members := map[[2]string]bool{} // (workspace, user) -> is member, per batch
	isMember := func(workspace, user string) bool {
		key := [2]string{workspace, user}
		if v, ok := members[key]; ok {
			return v
		}
		var n int
		err := app.DB().NewQuery("SELECT COUNT(*) FROM workspace_members WHERE workspace = {:w} AND user = {:u}").
			Bind(dbx.Params{"w": workspace, "u": user}).Row(&n)
		members[key] = err == nil && n > 0
		return members[key]
	}

	for _, c := range changes {
		data, err := json.Marshal(map[string]any{"folder": c.Folder, "changed": c.Count})
		if err != nil {
			continue
		}
		prefix := TopicPrefix + c.Folder + "?" // "?" ends the topic before any subscription options
		for _, client := range clients {
			subs := client.Subscriptions(prefix)
			if len(subs) == 0 {
				continue
			}
			user, _ := client.Get(apis.RealtimeClientAuthKey).(*core.Record)
			if user == nil || user.Collection().Name != "users" || !isMember(c.Workspace, user.Id) {
				continue
			}
			for name := range subs {
				if strings.HasPrefix(name, TopicPrefix) {
					// Send blocks until the connection takes the message; a slow client must not hold up the others.
					msg := subscriptions.Message{Name: name, Data: data}
					routine.FireAndForget(func() { client.Send(msg) })
				}
			}
		}
	}
}
