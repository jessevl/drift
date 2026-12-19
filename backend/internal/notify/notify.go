// @file notify.go
// @description The inbox: notifications for one person in one workspace (mentions, replies in threads they take part in), their unread count, marking them read, and the realtime nudge on "notifications/<userId>".
// Used by: internal/bases (row comments and long-text mentions), internal/server (RegisterRoutes). Contract in docs/api/notifications.md.
//
// Rows live in the plain table `notifications` (migration 044f). Writers call Add inside their own transaction and
// Publish after it commits, so a notification never points at a comment that was rolled back. The inbox is per
// workspace: what a notification opens lives in that workspace. Read notifications older than 90 days and all older
// than 180 days are pruned nightly with the row history (Prune).
package notify

import (
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/apis"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"

	"drift/internal/realtime"
	"drift/internal/workspaces"
)

// Kinds of notification.
const (
	KindMention = "mention" // someone mentioned you in a comment
	KindComment = "comment" // someone commented in a thread you take part in
	KindCell    = "cell"    // someone mentioned you in a record's long text
)

// Limits.
const (
	DefaultLimit = 30
	MaxLimit     = 100
	maxExcerpt   = 200
)

// Notification is one entry of the inbox.
type Notification struct {
	ID        string `db:"id" json:"id"`
	User      string `db:"user" json:"-"`
	Workspace string `db:"workspace" json:"workspace"`
	Kind      string `db:"kind" json:"kind"`
	Actor     string `db:"actor" json:"actor"`
	Base      string `db:"base" json:"base,omitempty"`
	Row       string `db:"row" json:"row,omitempty"`
	Comment   string `db:"comment" json:"comment,omitempty"`
	Item      string `db:"item" json:"item,omitempty"`
	Title     string `db:"title" json:"title"`
	Excerpt   string `db:"excerpt" json:"excerpt"`
	Read      string `db:"read" json:"read"`
	Created   string `db:"created" json:"created"`
}

func now() string { return time.Now().UTC().Format("2006-01-02 15:04:05.000Z") }

// Excerpt shortens text for a notification.
func Excerpt(s string) string {
	s = strings.Join(strings.Fields(s), " ")
	if utf8.RuneCountInString(s) <= maxExcerpt {
		return s
	}
	r := []rune(s)
	return string(r[:maxExcerpt-1]) + "…"
}

// Add stores a notification for each recipient (never for the actor, and once per person). Run it in the writer's
// transaction; call Publish with the returned recipients once it commits.
func Add(tx core.App, n Notification, recipients []string) ([]string, error) {
	seen := map[string]bool{n.Actor: true}
	var out []string
	stamp := now()
	for _, user := range recipients {
		if user == "" || seen[user] {
			continue
		}
		seen[user] = true
		_, err := tx.DB().NewQuery(`INSERT INTO notifications (id, user, workspace, kind, actor, base, row, comment, item, title, excerpt, read, created)
			VALUES ({:id}, {:user}, {:ws}, {:kind}, {:actor}, {:base}, {:row}, {:comment}, {:item}, {:title}, {:excerpt}, '', {:created})`).
			Bind(dbx.Params{"id": core.GenerateDefaultRandomId(), "user": user, "ws": n.Workspace, "kind": n.Kind, "actor": n.Actor, "base": n.Base, "row": n.Row,
				"comment": n.Comment, "item": n.Item, "title": n.Title, "excerpt": Excerpt(n.Excerpt), "created": stamp}).Execute()
		if err != nil {
			return nil, fmt.Errorf("notify %s: %w", user, err)
		}
		out = append(out, user)
	}
	return out, nil
}

// Publish nudges the recipients' open apps to reload their inbox.
func Publish(app core.App, workspace string, recipients []string) {
	for _, user := range recipients {
		realtime.PublishUser(app, user, map[string]any{"workspace": workspace, "action": "new"})
	}
}

// RegisterRoutes binds the inbox endpoints.
func RegisterRoutes(r *router.Router[*core.RequestEvent]) {
	auth := apis.RequireAuth("users")
	r.GET("/api/me/notifications", handleList).Bind(auth)
	r.POST("/api/me/notifications/read", handleRead).Bind(auth)
}

// Unread counts the person's unread notifications in the workspace.
func Unread(app core.App, user, workspace string) (int, error) {
	var n int
	err := app.DB().NewQuery("SELECT COUNT(*) FROM notifications WHERE user = {:u} AND workspace = {:w} AND read = ''").
		Bind(dbx.Params{"u": user, "w": workspace}).Row(&n)
	return n, err
}

// List returns the person's notifications in the workspace, newest first, before the cursor (a created time).
func List(app core.App, user, workspace, before string, limit int) ([]Notification, error) {
	if limit <= 0 {
		limit = DefaultLimit
	}
	limit = min(limit, MaxLimit)
	params := dbx.Params{"u": user, "w": workspace, "n": limit}
	where := "user = {:u} AND workspace = {:w}"
	if before != "" {
		where += " AND created < {:before}"
		params["before"] = before
	}
	out := []Notification{}
	err := app.DB().NewQuery("SELECT * FROM notifications WHERE " + where + " ORDER BY created DESC LIMIT {:n}").Bind(params).All(&out)
	if err != nil {
		return nil, fmt.Errorf("list notifications: %w", err)
	}
	return out, nil
}

func handleList(e *core.RequestEvent) error {
	q := e.Request.URL.Query()
	ws := q.Get("workspace")
	if ws == "" {
		return router.NewBadRequestError("Query parameter 'workspace' is required", nil)
	}
	if _, err := workspaces.RequireMember(e, ws, workspaces.RoleMember); err != nil {
		return err
	}
	limit, _ := strconv.Atoi(q.Get("limit"))
	if limit <= 0 {
		limit = DefaultLimit
	}
	limit = min(limit, MaxLimit)
	list, err := List(e.App, e.Auth.Id, ws, q.Get("before"), limit)
	if err != nil {
		return err
	}
	unread, err := Unread(e.App, e.Auth.Id, ws)
	if err != nil {
		return err
	}
	next := ""
	if len(list) > 0 && len(list) == limit {
		next = list[len(list)-1].Created
	}
	return e.JSON(http.StatusOK, map[string]any{"notifications": list, "unread": unread, "next": next})
}

// handleRead marks the listed notifications read, or every one of the workspace with all, or unread again with unread.
func handleRead(e *core.RequestEvent) error {
	var body struct {
		Workspace string   `json:"workspace"`
		IDs       []string `json:"ids"`
		All       bool     `json:"all"`
		Unread    bool     `json:"unread"`
	}
	if err := e.BindBody(&body); err != nil {
		return router.NewBadRequestError("Invalid request body", nil)
	}
	if _, err := workspaces.RequireMember(e, body.Workspace, workspaces.RoleMember); err != nil {
		return err
	}
	if !body.All && len(body.IDs) == 0 {
		return router.NewBadRequestError("Send ids or all", nil)
	}
	if len(body.IDs) > MaxLimit {
		return router.NewBadRequestError("At most 100 ids", nil)
	}
	value := now()
	if body.Unread {
		value = ""
	}
	params := dbx.Params{"u": e.Auth.Id, "w": body.Workspace, "v": value}
	where := "user = {:u} AND workspace = {:w}"
	if !body.All {
		marks := make([]string, len(body.IDs))
		for i, id := range body.IDs {
			key := "id" + strconv.Itoa(i)
			params[key] = id
			marks[i] = "{:" + key + "}"
		}
		where += " AND id IN (" + strings.Join(marks, ",") + ")"
	} else {
		where += " AND read = ''"
	}
	if _, err := e.App.DB().NewQuery("UPDATE notifications SET read = {:v} WHERE " + where).Bind(params).Execute(); err != nil {
		return fmt.Errorf("mark notifications read: %w", err)
	}
	unread, err := Unread(e.App, e.Auth.Id, body.Workspace)
	if err != nil {
		return err
	}
	realtime.PublishUser(e.App, e.Auth.Id, map[string]any{"workspace": body.Workspace, "action": "read"})
	return e.JSON(http.StatusOK, map[string]any{"unread": unread})
}

// Prune deletes read notifications older than readCutoff and every notification older than allCutoff.
func Prune(app core.App, readCutoff, allCutoff string) error {
	_, err := app.DB().NewQuery("DELETE FROM notifications WHERE (read != '' AND created < {:r}) OR created < {:a}").
		Bind(dbx.Params{"r": readCutoff, "a": allCutoff}).Execute()
	if err != nil {
		return fmt.Errorf("prune notifications: %w", err)
	}
	return nil
}

// ForgetRows deletes the notifications about rows that no longer exist (after the nightly purge of trashed rows).
func ForgetRows(app core.App) error {
	_, err := app.DB().NewQuery("DELETE FROM notifications WHERE base != '' AND row != '' AND NOT EXISTS (SELECT 1 FROM base_rows r WHERE r.id = notifications.row)").Execute()
	if err != nil {
		return fmt.Errorf("forget notifications of purged rows: %w", err)
	}
	return nil
}
