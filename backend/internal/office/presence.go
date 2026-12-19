// @file presence.go
// @description Who has a file open in the editor: the presence rows the lock and heartbeat write, the realtime push to the workspace's open listings, and GET /api/office/editing for the "Editing" chip and the file view's facepile.
// Used by: lock.go (lock, heartbeat, release), service.go (route registration).
package office

import (
	"net/http"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/officelock"
	"drift/internal/realtime"
	"drift/internal/workspaces"
)

// PresenceStale is how long after its last heartbeat an editor no longer counts as having the file open.
const PresenceStale = 90 * time.Second

// Editor is one person who has the file open in the editor.
type Editor struct {
	User string `json:"user" db:"user"`
	Name string `json:"name" db:"name"`
}

// touchSession records that the user has the file open now.
func (s *Service) touchSession(item, user string) error {
	_, err := s.App.DB().NewQuery(`INSERT INTO office_sessions (id, item, user, ping) VALUES ({:id}, {:item}, {:user}, {:now})
		ON CONFLICT (item, user) DO UPDATE SET ping = {:now}`).
		Bind(dbx.Params{"id": core.GenerateDefaultRandomId(), "item": item, "user": user, "now": officelock.Format(s.Now())}).Execute()
	return err
}

// publishEditing pushes "this person is editing this file" (or has stopped) to the workspace's open listings.
func (s *Service) publishEditing(f *file, user string, editing bool) {
	realtime.PublishEditing(s.App, f.Workspace, map[string]any{"item": f.ID, "user": user, "name": s.userName(user), "editing": editing})
}

// editors lists the people whose heartbeat on the file is fresh.
func (s *Service) editors(item string) ([]Editor, error) {
	out := []Editor{}
	err := s.App.DB().NewQuery(`SELECT w.user AS user, COALESCE(u.name, '') AS name FROM office_sessions w JOIN users u ON u.id = w.user
		WHERE w.item = {:item} AND w.ping > {:since} ORDER BY w.ping`).
		Bind(dbx.Params{"item": item, "since": officelock.Format(s.Now().Add(-PresenceStale))}).All(&out)
	return out, err
}

// editingIn lists, per file of the workspace, the people whose editor heartbeat is fresh.
func (s *Service) editingIn(workspace string) (map[string][]Editor, error) {
	var rows []struct {
		Item string `db:"item"`
		User string `db:"user"`
		Name string `db:"name"`
	}
	err := s.App.DB().NewQuery(`SELECT w.item AS item, w.user AS user, COALESCE(u.name, '') AS name FROM office_sessions w
		JOIN items i ON i.id = w.item JOIN users u ON u.id = w.user
		WHERE i.workspace = {:ws} AND i.deleted = '' AND w.ping > {:since} ORDER BY w.ping`).
		Bind(dbx.Params{"ws": workspace, "since": officelock.Format(s.Now().Add(-PresenceStale))}).All(&rows)
	if err != nil {
		return nil, err
	}
	out := map[string][]Editor{}
	for _, r := range rows {
		out[r.Item] = append(out[r.Item], Editor{User: r.User, Name: r.Name})
	}
	return out, nil
}

// editing answers GET /api/office/editing?workspace=ID: which files have an editor open, and for whom. The Drive
// rows show an "Editing" chip from it and the file view a facepile.
func (s *Service) editing(e *core.RequestEvent) error {
	ws := e.Request.URL.Query().Get("workspace")
	if _, err := workspaces.RequireMember(e, ws, workspaces.RoleMember); err != nil {
		return err
	}
	byItem, err := s.editingIn(ws)
	if err != nil {
		return e.InternalServerError("Failed to read presence", err)
	}
	return e.JSON(http.StatusOK, map[string]any{"items": byItem})
}
