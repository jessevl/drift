// @file topics.go
// @description Small custom topics beyond folders and presence: a message for one person ("notifications/<userId>") and a message for the members of a workspace on a named topic ("comments/<baseId>").
// Used by: internal/notify (the inbox), internal/bases (row comments).
//
// Like presence, nothing is stored and delivery is best effort: a client that was offline reloads what it shows when
// it reconnects. A person's topic is delivered only to that person's own connections, whatever else subscribes to it.
package realtime

import (
	"encoding/json"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/apis"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/routine"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/subscriptions"
)

// UserTopic is the topic of one person's notifications.
func UserTopic(user string) string { return "notifications/" + user }

// CommentsTopic is the topic of the comment threads of a base.
func CommentsTopic(base string) string { return "comments/" + base }

// PublishUser sends the payload on the person's topic to that person's own connections.
func PublishUser(app core.App, user string, payload map[string]any) {
	publish(app, UserTopic(user), payload, func(id string) bool { return id == user })
}

// PublishMembers sends the payload on the topic to the subscribed connections of the workspace's members.
func PublishMembers(app core.App, topic, workspace string, payload map[string]any) {
	members := map[string]bool{}
	publish(app, topic, payload, func(user string) bool {
		if v, ok := members[user]; ok {
			return v
		}
		var n int
		err := app.DB().NewQuery("SELECT COUNT(*) FROM workspace_members WHERE workspace = {:w} AND user = {:u}").
			Bind(dbx.Params{"w": workspace, "u": user}).Row(&n)
		members[user] = err == nil && n > 0
		return members[user]
	})
}

func publish(app core.App, topic string, payload map[string]any, allowed func(user string) bool) {
	clients := app.SubscriptionsBroker().Clients()
	if len(clients) == 0 {
		return
	}
	data, err := json.Marshal(payload)
	if err != nil {
		return
	}
	for _, client := range clients {
		subs := client.Subscriptions(topic + "?") // "?" ends the topic before any subscription options
		if len(subs) == 0 {
			continue
		}
		user, _ := client.Get(apis.RealtimeClientAuthKey).(*core.Record)
		if user == nil || user.Collection().Name != "users" || !allowed(user.Id) {
			continue
		}
		for name := range subs {
			msg := subscriptions.Message{Name: name, Data: data}
			routine.FireAndForget(func() { client.Send(msg) })
		}
	}
}
