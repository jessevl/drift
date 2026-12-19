// @file activitylog.go
// @description Feeds the activity log from the item domain: created, renamed, moved, deleted, restored.
// Used by: the item hooks (create, rename) and the move, trash and restore endpoints.
//
// Only people's actions are logged: a write without an actor (starter content, imports run by the server) is skipped,
// and so are hidden items (WebDAV client junk) and system folders. A failure to log never fails the action itself.
package items

import (
	"log"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/activity"
)

// logActivity records one action on an item. parent is the folder the item lives in after the action; to names the
// destination of a move or restore and from the old name of a rename.
func logActivity(db dbx.Builder, actor, action string, r *row, parent, to, from string) {
	if actor == "" || r.Hidden || r.isSystem() {
		return
	}
	err := activity.Record(db, activity.Event{
		Workspace: r.Workspace, Item: r.ID, Actor: actor, Action: action,
		Name: r.Name, Type: r.Type, Parent: parent, To: to, From: from,
	})
	if err != nil {
		log.Printf("[activity] %s %s: %v", action, r.ID, err)
	}
}

// folderName is the name of a folder for display ("" for the workspace root).
func folderName(db dbx.Builder, id string) string {
	if isRootTarget(id) {
		return ""
	}
	var name string
	_ = db.NewQuery("SELECT name FROM items WHERE id = {:id}").Bind(dbx.Params{"id": id}).Row(&name)
	return name
}

// logMoves records the moves of the given items into target.
func logMoves(app core.App, actor string, ids []string, target string) {
	if len(ids) == 0 {
		return
	}
	parent := target
	if isRootTarget(parent) {
		parent = ""
	}
	to := folderName(app.DB(), parent)
	loaded, err := loadRows(app.DB(), ids)
	if err != nil {
		log.Printf("[activity] load moved items: %v", err)
		return
	}
	for _, id := range ids {
		if r, ok := loaded[id]; ok {
			logActivity(app.DB(), actor, activity.Moved, r, parent, to, "")
		}
	}
}
