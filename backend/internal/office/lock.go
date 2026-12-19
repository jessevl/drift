// @file lock.go
// @description The editor's hold on a file: take the office lock when a file opens for editing, keep it with a heartbeat, release it on close. Contracts are documented in docs/api/office.md.
// Used by: service.go (route registration), save.go (ownLock).
//
// The lock lives in internal/officelock (table office_locks), so uploads that replace the file, WebDAV writes and
// version restores refuse while it is held, and a second window or person opens the file read-only with the holder's
// name. The lock id is made up here (officelock.IDPrefix) and lives officelock.Lifetime: the page renews it every 30
// seconds, so a tab that dies frees the file within two minutes. A save needs the caller's own live lock; if the lock
// lapsed (a laptop asleep) and nobody took the file meanwhile, the save takes it again.
package office

import (
	"errors"
	"net/http"
	"path"
	"strings"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/security"

	"drift/internal/officelock"
	"drift/internal/workspaces"
)

// extensions are the formats the editor opens. The lock is refused for anything else, so the endpoint cannot be used
// to hold other files against uploads and WebDAV writes.
var extensions = map[string]bool{"docx": true, "xlsx": true, "pptx": true}

// editableFile loads a live file for an editor call and checks that the caller is a member of its workspace and that
// the editor opens its format.
func (s *Service) editableFile(e *core.RequestEvent) (*file, error) {
	f, err := loadFile(s.App, e.Request.PathValue("id"))
	if err != nil {
		return nil, e.NotFoundError("File not found", nil)
	}
	if _, err := workspaces.RequireMember(e, f.Workspace, workspaces.RoleMember); err != nil {
		return nil, err
	}
	if !extensions[strings.TrimPrefix(strings.ToLower(path.Ext(f.Name)), ".")] {
		return nil, e.BadRequestError("The document editor opens .docx, .xlsx and .pptx files only", nil)
	}
	return f, nil
}

// heldBy describes the lock someone else holds, for the read-only notice.
func (s *Service) heldBy(e *core.RequestEvent, l *officelock.Lock) map[string]any {
	name := l.OwnerName
	if name == "" {
		name = s.userName(l.Owner)
	}
	return map[string]any{"mode": "view", "holder": name, "self": l.Owner == e.Auth.Id, "message": officelock.Message(name)}
}

// lock answers POST /api/items/{id}/office-lock: the lock for editing, or view mode with who holds the file.
func (s *Service) lock(e *core.RequestEvent) error {
	f, err := s.editableFile(e)
	if err != nil {
		return err
	}
	if s.DAVLocks != nil && s.DAVLocks.ItemLocked(e.Request.Context(), f.Workspace, f.ID) {
		return e.JSON(http.StatusOK, map[string]any{"mode": "view", "notice": "This file is locked by a desktop app over WebDAV, so it opens read-only."})
	}
	id := officelock.IDPrefix + security.RandomString(24)
	_, ok, err := officelock.Take(s.App, f.ID, id, e.Auth.Id, s.Now())
	if err != nil {
		return e.InternalServerError("Failed to lock the file", err)
	}
	if !ok {
		l, err := officelock.Current(s.App.DB(), f.ID, s.Now())
		if err != nil {
			return e.InternalServerError("Failed to read the lock", err)
		}
		if l == nil { // released between the two reads: the next open will get it
			return e.JSON(http.StatusOK, map[string]any{"mode": "view", "holder": "someone", "message": officelock.Message("someone")})
		}
		return e.JSON(http.StatusOK, s.heldBy(e, l))
	}
	s.audit("lock", e.Auth.Id, "item="+f.ID)
	if err := s.touchSession(f.ID, e.Auth.Id); err != nil {
		s.audit("presence write failed", e.Auth.Id, err.Error())
	} else {
		s.publishEditing(f, e.Auth.Id, true)
	}
	return e.JSON(http.StatusOK, map[string]any{"mode": "edit", "lock": id, "version": f.CurrentVersion})
}

// lockBody is the body of the heartbeat and the release.
type lockBody struct {
	Lock string `json:"lock"`
}

// ownLock checks that id is an editor lock id of the caller on the file and keeps it alive: the live lock is
// refreshed, a lapsed one nobody else took is taken again. It returns the lock someone else holds instead, or nil.
func (s *Service) ownLock(f *file, id, user string) (*officelock.Lock, error) {
	if !officelock.Valid(id) {
		return nil, errors.New("not an editor lock")
	}
	l, err := officelock.Current(s.App.DB(), f.ID, s.Now())
	if err != nil {
		return nil, err
	}
	if l != nil && (l.ID != id || l.Owner != user) {
		return l, nil
	}
	if l != nil {
		_, _, err = officelock.Refresh(s.App, f.ID, id, s.Now())
		return nil, err
	}
	_, ok, err := officelock.Take(s.App, f.ID, id, user, s.Now())
	if err != nil || ok {
		return nil, err
	}
	l, err = officelock.Current(s.App.DB(), f.ID, s.Now())
	if l == nil && err == nil {
		err = errors.New("the lock changed hands")
	}
	return l, err
}

// heartbeat answers POST /api/items/{id}/office-lock/refresh, every 30 seconds while the editor is open: it keeps the
// lock and the presence row fresh and returns the editors. 409 when someone else holds the file now.
func (s *Service) heartbeat(e *core.RequestEvent) error {
	f, err := s.editableFile(e)
	if err != nil {
		return err
	}
	var body lockBody
	if err := e.BindBody(&body); err != nil || !officelock.Valid(body.Lock) {
		return e.BadRequestError("A lock is required", err)
	}
	other, err := s.ownLock(f, body.Lock, e.Auth.Id)
	if err != nil {
		return e.InternalServerError("Failed to refresh the lock", err)
	}
	if other != nil {
		return e.JSON(http.StatusConflict, s.heldBy(e, other))
	}
	if err := s.touchSession(f.ID, e.Auth.Id); err != nil {
		return e.InternalServerError("Failed to record presence", err)
	}
	s.publishEditing(f, e.Auth.Id, true)
	list, err := s.editors(f.ID)
	if err != nil {
		return e.InternalServerError("Failed to read presence", err)
	}
	return e.JSON(http.StatusOK, map[string]any{"editors": list})
}

// release answers POST /api/items/{id}/office-lock/release, sent when the editor closes (also while the page
// unloads): the lock goes, which ends the editing session, and so does the caller's presence. A lock that is no longer
// the caller's is left alone.
func (s *Service) release(e *core.RequestEvent) error {
	f, err := s.editableFile(e)
	if err != nil {
		return err
	}
	var body lockBody
	if err := e.BindBody(&body); err != nil || !officelock.Valid(body.Lock) {
		return e.BadRequestError("A lock is required", err)
	}
	if l, err := officelock.Current(s.App.DB(), f.ID, s.Now()); err != nil {
		return e.InternalServerError("Failed to read the lock", err)
	} else if l != nil && l.ID == body.Lock && l.Owner == e.Auth.Id {
		if _, _, err := officelock.Release(s.App, f.ID, body.Lock, s.Now()); err != nil {
			return e.InternalServerError("Failed to release the lock", err)
		}
		s.audit("unlock", e.Auth.Id, "item="+f.ID)
	}
	if _, err := s.App.DB().NewQuery("DELETE FROM office_sessions WHERE item = {:item} AND user = {:user}").
		Bind(dbx.Params{"item": f.ID, "user": e.Auth.Id}).Execute(); err != nil {
		return e.InternalServerError("Failed to record presence", err)
	}
	s.publishEditing(f, e.Auth.Id, false)
	return e.NoContent(http.StatusNoContent)
}
