// @file routes.go
// @description Endpoints the file viewers need beyond the raw bytes: the current content of a file (hash, type, size), the entry listing of a zip read from its central directory with Range requests, the pages of a comic archive (CBZ) decoded and scaled in Go, the outline of Office files and single entries of a zip (office.go).
// Used by: internal/server (RegisterRoutes). Contracts are documented in docs/api/previews.md.
//
// Nothing here writes: previews read the blob store. Access follows the item's workspace: a member signed in with an
// Authorization header, or (for the page images an <img> loads) a blob token minted for the file's hash.
package filepreview

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"strings"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/apis"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"

	"drift/internal/blobs"
	"drift/internal/types"
	"drift/internal/workspaces"
)

// Source is the current content of a file.
type Source struct {
	Workspace string `db:"workspace" json:"-"`
	Name      string `db:"name" json:"name"`
	Deleted   string `db:"deleted" json:"-"`
	Type      string `db:"type" json:"-"`
	Version   string `db:"version" json:"version"`
	SHA       string `db:"sha" json:"sha"`
	Mime      string `db:"mime" json:"mime"`
	Size      int64  `db:"size" json:"size"`
	// ThumbsJSON is the item's `thumbs` column; the response carries it parsed.
	ThumbsJSON string `db:"thumbs" json:"-"`
}

// Server holds what the handlers read from.
type Server struct {
	Store *blobs.Store
	// renders bounds the page images decoded at once: a decoded page takes 4 bytes per pixel.
	renders chan struct{}
}

// maxConcurrentRenders is how many pages decode at the same time.
const maxConcurrentRenders = 2

// RegisterRoutes binds the preview endpoints.
func RegisterRoutes(r *router.Router[*core.RequestEvent], store *blobs.Store) {
	s := &Server{Store: store, renders: make(chan struct{}, maxConcurrentRenders)}
	auth := apis.RequireAuth("users")
	r.GET("/api/items/{id}/source", s.source).Bind(auth)
	r.GET("/api/items/{id}/archive", s.archive).Bind(auth)
	r.GET("/api/items/{id}/outline", s.outline).Bind(auth)
	r.GET("/api/items/{id}/audio-info", s.audioInfo).Bind(auth)
	// Page images load through <img>, which cannot send Authorization: no RequireAuth, the handler checks a token itself.
	r.GET("/api/items/{id}/pages/{page}", s.page)
	// Pictures inside a presentation or archive load the same way, so the entry endpoint takes a token too.
	r.GET("/api/items/{id}/entry", s.entry)
}

// loadSource reads the current version of a live file.
func loadSource(db dbx.Builder, id string) (*Source, error) {
	var src Source
	err := db.NewQuery(`SELECT i.workspace AS workspace, i.name AS name, i.deleted AS deleted, i.type AS type,
			v.id AS version, b.sha256 AS sha, COALESCE(NULLIF(v.mime, ''), b.mime, '') AS mime, v.size AS size,
			COALESCE(CAST(i.thumbs AS TEXT), '') AS thumbs
		FROM items i
		JOIN file_versions v ON v.id = i.currentVersion
		JOIN blobs b ON b.id = v.blob
		WHERE i.id = {:id}`).Bind(dbx.Params{"id": id}).One(&src)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, router.NewNotFoundError("File not found", nil)
	}
	if err != nil {
		return nil, fmt.Errorf("load file %s: %w", id, err)
	}
	if src.Deleted != "" || src.Type != types.TypeFile {
		return nil, router.NewNotFoundError("File not found", nil)
	}
	if src.Mime == "" {
		src.Mime = "application/octet-stream"
	}
	return &src, nil
}

// sourceOf loads the file of the request and checks the caller may read it. With allowToken, a blob token for the
// file's hash stands in for the Authorization header.
func (s *Server) sourceOf(e *core.RequestEvent, allowToken bool) (*Source, error) {
	src, err := loadSource(e.App.DB(), e.Request.PathValue("id"))
	if err != nil {
		return nil, err
	}
	if e.Auth != nil {
		if _, err := workspaces.RequireMember(e, src.Workspace, workspaces.RoleMember); err != nil {
			return nil, err
		}
		return src, nil
	}
	token := e.Request.URL.Query().Get("t")
	if !allowToken || token == "" {
		return nil, e.UnauthorizedError("A token or sign-in is required", nil)
	}
	user, sha, err := blobs.VerifyToken(e.App, token, s.Store.Now())
	if err != nil || sha != src.SHA {
		return nil, e.UnauthorizedError("Invalid or expired token", nil)
	}
	ok, err := workspaces.HasRole(e.App, user, src.Workspace, workspaces.RoleMember)
	if err != nil {
		return nil, e.InternalServerError("Failed to check access", err)
	}
	if !ok {
		return nil, e.ForbiddenError("You cannot read this file", nil)
	}
	return src, nil
}

// source answers with the file's current hash, type and size, which is all a viewer needs to fetch the bytes
// (`/api/blobs/<sha>` with a token).
func (s *Server) source(e *core.RequestEvent) error {
	src, err := s.sourceOf(e, false)
	if err != nil {
		return err
	}
	// The variants the server has made so far (a listing may predate them): the viewers pick the size they need.
	thumbs := map[string]string{}
	if src.ThumbsJSON != "" {
		_ = json.Unmarshal([]byte(src.ThumbsJSON), &thumbs)
	}
	e.Response.Header().Set("Cache-Control", "private, no-cache")
	return e.JSON(http.StatusOK, struct {
		*Source
		Thumbs map[string]string `json:"thumbs"`
	}{src, thumbs})
}

// notModified answers a conditional request for content addressed by the hash.
func notModified(e *core.RequestEvent, sha string) bool {
	etag := `"` + sha + `"`
	e.Response.Header().Set("ETag", etag)
	e.Response.Header().Set("Cache-Control", "private, max-age=31536000, immutable")
	return e.Request.Header.Get("If-None-Match") == etag
}

// pageNumber reads "3.webp" (or "3") as the page number 3.
func pageNumber(segment string) (int, bool) {
	n, err := strconv.Atoi(strings.TrimSuffix(segment, ".webp"))
	return n, err == nil && n >= 1
}
