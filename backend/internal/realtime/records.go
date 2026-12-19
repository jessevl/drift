// @file records.go
// @description Debounced record events for items written with SQL: the record is read when the batch is flushed and sent to the workspace's subscribers of `items/*` and `items/<id>`, stripped by Filter.
// Used by: hub.go (Flush), internal/items (a task write updates its list's lastEditedBy).
//
// PocketBase announces a record when it is saved through the record API. Some writes change a row with SQL on purpose (a
// task write sets its list's `lastEditedBy` and keeps `updated` alone), so nothing went out and other devices learned of
// the change at their next listing. NotifyRecords closes that gap; a burst of writes to one record sends one event per
// Interval, like the folder events.
package realtime

import (
	"encoding/json"
	"sync"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/apis"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/routine"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/subscriptions"
)

// recordSet collects the ids of items whose rows changed, until take is called.
type recordSet struct {
	mu   sync.Mutex
	ids  map[string]struct{}
	wake chan<- struct{} // as Debouncer.wake
}

func newRecordSet() *recordSet { return &recordSet{ids: make(map[string]struct{})} }

func (s *recordSet) add(ids ...string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	signal(s.wake)
	for _, id := range ids {
		s.ids[id] = struct{}{}
	}
}

func (s *recordSet) take() []string {
	s.mu.Lock()
	defer s.mu.Unlock()
	if len(s.ids) == 0 {
		return nil
	}
	out := make([]string, 0, len(s.ids))
	for id := range s.ids {
		out = append(out, id)
	}
	s.ids = make(map[string]struct{})
	return out
}

// NotifyRecords announces that these items changed in place (written with SQL, so PocketBase sent no event). It does
// nothing when realtime is not registered.
func NotifyRecords(app core.App, ids ...string) {
	if h := Get(app); h != nil {
		h.recs.add(ids...)
	}
}

// broadcastRecords sends an update event for each item to the clients of its workspace that subscribed to it.
func broadcastRecords(app core.App, ids []string) {
	clients := app.SubscriptionsBroker().Clients()
	if len(clients) == 0 {
		return
	}
	members := map[[2]string]bool{}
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

	for _, id := range ids {
		record, err := app.FindRecordById("items", id)
		if err != nil || record.GetBool("hidden") {
			continue
		}
		raw, err := json.Marshal(map[string]any{"action": "update", "record": record.PublicExport()})
		if err != nil {
			continue
		}
		// The same filter the delivery hook applies: `doc` and the other heavy fields never travel.
		data, keep := Filter(raw, nil)
		if !keep {
			continue
		}
		workspace := record.GetString("workspace")
		for _, prefix := range []string{"items/" + id + "?", "items/*?"} {
			for _, client := range clients {
				subs := client.Subscriptions(prefix)
				if len(subs) == 0 {
					continue
				}
				user, _ := client.Get(apis.RealtimeClientAuthKey).(*core.Record)
				if user == nil || user.Collection().Name != "users" || !isMember(workspace, user.Id) {
					continue
				}
				for name := range subs {
					msg := subscriptions.Message{Name: name, Data: data}
					routine.FireAndForget(func() { client.Send(msg) })
				}
			}
		}
	}
}
