// @file imageedit.go
// @description The photo editor's endpoints: what to open (GET /api/items/{id}/image-edit), the original's pixels (GET …/image-edit/source), saving a rendered edit with its recipe (POST …/image-edit) and Revert to original (POST …/image-edit/revert).
// Used by: internal/server (RegisterRoutes). Contracts are documented in docs/api/image-edit.md.
//
// The editor is non-destructive and renders in the browser. A save stores the browser's full-size render as a new
// version whose meta holds `{"edit": {"v", "recipe", "base"}}`: the recipe and the version it was applied to. Opening
// the editor again reads that base version's pixels and the recipe, so every slider is where it was left. Drive,
// WebDAV, share links and thumbnails all see the rendered picture; no renderer runs on the server.
package imageedit

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"image/jpeg"
	"io"
	"net/http"
	"os"
	"path/filepath"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/apis"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"

	"drift/internal/blobs"
	"drift/internal/thumbs"
	"drift/internal/types"
	"drift/internal/uploads"
	"drift/internal/workspaces"
)

// Service serves the photo editor.
type Service struct {
	App     core.App
	Store   *blobs.Store
	Uploads *uploads.Service
}

// RegisterRoutes binds the endpoints.
func (s *Service) RegisterRoutes(r *router.Router[*core.RequestEvent]) {
	auth := apis.RequireAuth("users")
	r.GET("/api/items/{id}/image-edit", s.open).Bind(auth)
	r.GET("/api/items/{id}/image-edit/source", s.source).Bind(auth)
	r.POST("/api/items/{id}/image-edit", s.save).Bind(auth, apis.BodyLimit(maxBody))
	r.POST("/api/items/{id}/image-edit/revert", s.revert).Bind(auth)
}

// file is the edited item with its current version.
type file struct {
	ID        string `db:"id"`
	Workspace string `db:"workspace"`
	Parent    string `db:"parent"`
	Name      string `db:"name"`
	Type      string `db:"type"`
	Deleted   string `db:"deleted"`
	Version   string `db:"version"`
	Mime      string `db:"mime"`
	Meta      string `db:"meta"`
}

// version is one version of the file with its blob.
type version struct {
	ID   string `db:"id"`
	Blob string `db:"blob"`
	SHA  string `db:"sha"`
	Mime string `db:"mime"`
	Size int64  `db:"size"`
	Meta string `db:"meta"`
}

// Edit is meta.edit of an edited version.
type Edit struct {
	V      int             `json:"v"`
	Recipe json.RawMessage `json:"recipe"`
	Base   string          `json:"base"`
}

// versionMeta is the meta of a version written by the editor.
type versionMeta struct {
	Edit *Edit `json:"edit,omitempty"`
	// RenamedFrom is the name before an edit changed the extension (HEIC saved as JPEG); Revert restores it.
	RenamedFrom string `json:"renamedFrom,omitempty"`
}

func parseMeta(raw string) versionMeta {
	var m versionMeta
	if raw != "" && raw != "null" {
		_ = json.Unmarshal([]byte(raw), &m)
	}
	if m.Edit != nil && m.Edit.Base == "" {
		m.Edit = nil
	}
	return m
}

// loadFile reads the live file of the request and checks membership; anything else is 404.
func (s *Service) loadFile(e *core.RequestEvent) (*file, error) {
	var f file
	err := e.App.DB().NewQuery(`SELECT i.id, i.workspace, i.parent, i.name, i.type, i.deleted, COALESCE(v.id, '') AS version,
			COALESCE(NULLIF(v.mime, ''), b.mime, '') AS mime, COALESCE(v.meta, '') AS meta
		FROM items i LEFT JOIN file_versions v ON v.id = i.currentVersion LEFT JOIN blobs b ON b.id = v.blob WHERE i.id = {:id}`).
		Bind(dbx.Params{"id": e.Request.PathValue("id")}).One(&f)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, router.NewNotFoundError("File not found", nil)
	}
	if err != nil {
		return nil, fmt.Errorf("load file: %w", err)
	}
	if _, err := workspaces.RequireMember(e, f.Workspace, workspaces.RoleMember); err != nil {
		return nil, err
	}
	if f.Deleted != "" || f.Type != types.TypeFile || f.Version == "" {
		return nil, router.NewNotFoundError("File not found", nil)
	}
	return &f, nil
}

// loadVersion reads a version of the file, or nil when the file has no such version.
func loadVersion(db dbx.Builder, item, id string) (*version, error) {
	var v version
	err := db.NewQuery(`SELECT v.id, v.blob, b.sha256 AS sha, COALESCE(NULLIF(v.mime, ''), b.mime, '') AS mime, b.size, COALESCE(v.meta, '') AS meta
		FROM file_versions v JOIN blobs b ON b.id = v.blob WHERE v.id = {:v} AND v.item = {:i}`).
		Bind(dbx.Params{"v": id, "i": item}).One(&v)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("load version %s: %w", id, err)
	}
	return &v, nil
}

// open answers what the editor needs: the current version, its recipe if it is an edit, and the base to render from.
func (s *Service) open(e *core.RequestEvent) error {
	f, err := s.loadFile(e)
	if err != nil {
		return err
	}
	if !thumbs.Decodable(f.Mime) {
		return e.BadRequestError("This file is not a picture the editor can open", nil)
	}
	edit := parseMeta(f.Meta).Edit
	baseID := f.Version
	if edit != nil {
		baseID = edit.Base
	}
	base, err := loadVersion(e.App.DB(), f.ID, baseID)
	if err != nil {
		return err
	}
	if base == nil { // the original is gone (it should be pinned): start again from the current picture
		edit = nil
		if base, err = loadVersion(e.App.DB(), f.ID, f.Version); err != nil || base == nil {
			return fmt.Errorf("load the current version of %s: %w", f.ID, err)
		}
	}
	return e.JSON(http.StatusOK, map[string]any{
		"version": f.Version, "name": f.Name, "mime": f.Mime, "edit": edit,
		"base": map[string]any{"version": base.ID, "mime": base.Mime, "size": base.Size, "browser": thumbs.BrowserDecodable(base.Mime)},
	})
}

// source streams a version's original bytes, or for formats browsers cannot decode the picture as a JPEG.
func (s *Service) source(e *core.RequestEvent) error {
	f, err := s.loadFile(e)
	if err != nil {
		return err
	}
	v, err := loadVersion(e.App.DB(), f.ID, e.Request.URL.Query().Get("version"))
	if err != nil {
		return err
	}
	if v == nil {
		return e.NotFoundError("Version not found", nil)
	}
	if !thumbs.Decodable(v.Mime) {
		return e.BadRequestError("This version is not a picture the editor can open", nil)
	}
	rc, size, _, err := s.Store.Open(v.SHA)
	if err != nil {
		return fmt.Errorf("open version %s: %w", v.ID, err)
	}
	defer rc.Close()
	h := e.Response.Header()
	h.Set("Cache-Control", "private, max-age=31536000, immutable")
	if thumbs.BrowserDecodable(v.Mime) {
		h.Set("Content-Type", v.Mime)
		h.Set("Content-Length", fmt.Sprint(size))
		e.Response.WriteHeader(http.StatusOK)
		_, err := io.Copy(e.Response, rc)
		return err
	}
	staged, err := s.stage(rc)
	if err != nil {
		return err
	}
	defer os.Remove(staged)
	img, err := thumbs.DecodeForEdit(staged, v.Mime, filepath.Dir(staged))
	if err != nil {
		return e.BadRequestError("This picture could not be decoded", err)
	}
	h.Set("Content-Type", "image/jpeg")
	e.Response.WriteHeader(http.StatusOK)
	return jpeg.Encode(e.Response, img, &jpeg.Options{Quality: 95})
}

// stage copies stored bytes to a temporary file, which the decoders read by path.
func (s *Service) stage(r io.Reader) (string, error) {
	dir := filepath.Join(s.App.DataDir(), "tmp")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return "", fmt.Errorf("staging directory: %w", err)
	}
	f, err := os.CreateTemp(dir, "imageedit-src-*")
	if err != nil {
		return "", fmt.Errorf("stage the picture: %w", err)
	}
	if _, err := io.Copy(f, r); err != nil {
		f.Close()
		os.Remove(f.Name())
		return "", fmt.Errorf("stage the picture: %w", err)
	}
	return f.Name(), f.Close()
}
