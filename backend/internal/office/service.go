// @file service.go
// @description The server side of Drift's document editor (the built-in, in-browser editor for .docx, .xlsx and .pptx): its dependencies, route registration, and the file row the handlers share. Contracts are documented in docs/api/office.md.
// Used by: internal/server (wiring), lock.go, save.go, presence.go and new.go (handlers hang off Service).
//
// Drift edits Word, Excel and PowerPoint files in the browser only: the page holds the office lock
// (internal/officelock) while a file is open, renews it with a heartbeat and saves under it. Nothing is
// edited on a server.
package office

import (
	"context"
	"database/sql"
	"log"
	"strings"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/apis"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"

	"drift/internal/blobs"
	"drift/internal/types"
	"drift/internal/uploads"
)

// maxBytes is the largest document the editor saves (100 MB). A variable so tests can lower it.
var maxBytes int64 = 100 << 20

// ExternalLocks tells whether a writer outside the editor (a WebDAV desktop client) holds a lock on a file.
type ExternalLocks interface {
	ItemLocked(ctx context.Context, workspace, item string) bool
}

// Service holds what the editor's handlers need.
type Service struct {
	// DAVLocks, when set, makes a file locked over WebDAV open read-only. Wired by internal/server.
	DAVLocks ExternalLocks

	App     core.App
	Store   *blobs.Store
	Uploads *uploads.Service
	Now     func() time.Time
}

// NewService creates the editor's service.
func NewService(app core.App, store *blobs.Store, up *uploads.Service) *Service {
	return &Service{App: app, Store: store, Uploads: up, Now: time.Now}
}

// RegisterRoutes binds the editor's lock, heartbeat, release and save, who is editing, and a blank document.
func (s *Service) RegisterRoutes(r *router.Router[*core.RequestEvent]) {
	auth := apis.RequireAuth("users")
	r.POST("/api/items/{id}/office-lock", s.lock).Bind(auth)
	r.POST("/api/items/{id}/office-lock/refresh", s.heartbeat).Bind(auth)
	r.POST("/api/items/{id}/office-lock/release", s.release).Bind(auth)
	r.POST("/api/items/{id}/office-save", s.save).Bind(auth, apis.BodyLimit(maxBytes))
	r.POST("/api/items/office/new", s.newDocument).Bind(auth)
	r.GET("/api/office/editing", s.editing).Bind(auth)
}

// file is the item row the handlers need.
type file struct {
	ID             string `db:"id"`
	Workspace      string `db:"workspace"`
	Parent         string `db:"parent"`
	Name           string `db:"name"`
	Type           string `db:"type"`
	Deleted        string `db:"deleted"`
	Mime           string `db:"mime"`
	Size           int64  `db:"size"`
	CurrentVersion string `db:"currentVersion"`
	SHA            string `db:"sha"`
}

const fileSQL = `SELECT i.id, i.workspace, i.parent, i.name, i.type, i.deleted, COALESCE(i.mime, '') AS mime, i.size,
		COALESCE(i.currentVersion, '') AS currentVersion, COALESCE(b.sha256, '') AS sha
	FROM items i LEFT JOIN file_versions v ON v.id = i.currentVersion LEFT JOIN blobs b ON b.id = v.blob
	WHERE i.id = {:id}`

// loadFile reads a live file item; anything else is sql.ErrNoRows.
func loadFile(app core.App, id string) (*file, error) {
	var f file
	if err := app.DB().NewQuery(fileSQL).Bind(dbx.Params{"id": id}).One(&f); err != nil {
		return nil, err
	}
	if f.Deleted != "" || f.Type != types.TypeFile {
		return nil, sql.ErrNoRows
	}
	return &f, nil
}

// audit writes one log line; it never contains file content.
func (s *Service) audit(event, user, detail string) {
	log.Printf("[office] %s user=%s %s", event, user, detail)
}

// userName reads a user's display name: the name, else the e-mail's local part.
func (s *Service) userName(id string) string {
	var name, email string
	if err := s.App.DB().NewQuery("SELECT COALESCE(name, ''), COALESCE(email, '') FROM users WHERE id = {:id}").Bind(dbx.Params{"id": id}).Row(&name, &email); err != nil {
		return "Someone"
	}
	if name != "" {
		return name
	}
	if i := strings.IndexByte(email, '@'); i > 0 {
		return email[:i]
	}
	return "Someone"
}
