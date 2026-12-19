// @file routes.go
// @description The linked-folder endpoints under /api/linked: the list of folders a person sees, live directory pages, file and thumbnail reads, name search, Copy into Drive and the owners' choice of who sees a folder. Every write to a linked folder is refused.
// Used by: internal/server. Contracts are documented in docs/api/linked.md.
package linked

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"net/http"
	"os"
	"strconv"
	"strings"
	"time"

	"ganigeorgiev.com/pocketbase/pocketbase/apis"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"

	"drift/internal/blobs"
	"drift/internal/export"
	"drift/internal/workspaces"
)

// RegisterRoutes binds the endpoints. Without linked folders the list answers an empty array and every other
// endpoint is a 404, so a server that links nothing shows nothing.
func (s *Service) RegisterRoutes(r *router.Router[*core.RequestEvent]) {
	auth := apis.RequireAuth("users")
	r.GET("/api/linked", s.list).Bind(auth)
	base := "/api/linked/{workspace}/{name}"
	r.GET(base+"/entries", s.entries).Bind(auth)
	r.GET(base+"/search", s.search).Bind(auth)
	r.POST(base+"/open", s.open).Bind(auth)
	r.POST(base+"/token", s.token).Bind(auth)
	r.POST(base+"/copy", s.copy).Bind(auth)
	r.GET(base+"/access", s.getAccess).Bind(auth)
	r.PUT(base+"/access", s.putAccess).Bind(auth)
	// File and thumbnail reads take a token (for <img> and <video>) or the sign-in, so no RequireAuth here.
	r.GET(base+"/file", s.file)
	r.GET(base+"/thumb", s.thumb)
	// Nothing else can be written to: every other write is refused the same way, whatever the path.
	for _, method := range []string{http.MethodPost, http.MethodPut, http.MethodPatch, http.MethodDelete} {
		r.Route(method, base+"/{rest...}", s.readOnly).Bind(auth)
	}
}

func (s *Service) readOnly(e *core.RequestEvent) error {
	return e.ForbiddenError(ReadOnlyMessage, nil)
}

// gate checks the signed-in member may see the folder and returns it. Not seeing it and not existing look alike.
func (s *Service) gate(e *core.RequestEvent, minRole workspaces.Role) (Folder, string, error) {
	workspace := e.Request.PathValue("workspace")
	if _, err := workspaces.RequireMember(e, workspace, minRole); err != nil {
		return Folder{}, "", err
	}
	return s.visible(e, e.Auth.Id, workspace)
}

func (s *Service) visible(e *core.RequestEvent, user, workspace string) (Folder, string, error) {
	f, ok := Find(s.Folders, e.Request.PathValue("name"))
	if !ok {
		return Folder{}, "", e.NotFoundError("No such linked folder", nil)
	}
	allowed, err := Allowed(e.App, user, workspace, f.Name)
	if err != nil {
		return Folder{}, "", e.InternalServerError("Failed to check access", err)
	}
	if !allowed {
		return Folder{}, "", e.NotFoundError("No such linked folder", nil)
	}
	return f, user, nil
}

// reader is gate for the reads that <img> and <video> make: a token minted by POST .../token, or the sign-in.
func (s *Service) reader(e *core.RequestEvent) (Folder, error) {
	workspace := e.Request.PathValue("workspace")
	user := ""
	if token := e.Request.URL.Query().Get("t"); token != "" {
		u, scope, err := blobs.VerifyToken(e.App, token, s.now())
		if err != nil || scope != tokenScope(workspace, e.Request.PathValue("name")) {
			return Folder{}, e.UnauthorizedError("Invalid or expired token", nil)
		}
		user = u
	} else if e.Auth != nil && e.Auth.Collection().Name == "users" {
		user = e.Auth.Id
	} else {
		return Folder{}, e.UnauthorizedError("A token or sign-in is required", nil)
	}
	if ok, err := workspaces.HasRole(e.App, user, workspace, workspaces.RoleMember); err != nil {
		return Folder{}, e.InternalServerError("Failed to check membership", err)
	} else if !ok {
		return Folder{}, e.ForbiddenError("You are not a member of this workspace", nil)
	}
	f, _, err := s.visible(e, user, workspace)
	return f, err
}

// tokenScope stands in for a blob hash in the shared token format: it binds a token to one folder in one workspace.
func tokenScope(workspace, name string) string {
	sum := sha256.Sum256([]byte("linked:" + workspace + ":" + strings.ToLower(name)))
	return hex.EncodeToString(sum[:])
}

type folderRow struct {
	Name     string    `json:"name"`
	ReadOnly bool      `json:"readOnly"`
	Index    IndexInfo `json:"index"`
}

// list answers the folders the signed-in member sees in the workspace.
func (s *Service) list(e *core.RequestEvent) error {
	workspace := e.Request.URL.Query().Get("workspace")
	if _, err := workspaces.RequireMember(e, workspace, workspaces.RoleMember); err != nil {
		return err
	}
	out := []folderRow{}
	for _, f := range s.Folders {
		ok, err := Allowed(e.App, e.Auth.Id, workspace, f.Name)
		if err != nil {
			return e.InternalServerError("Failed to check access", err)
		}
		if ok {
			out = append(out, folderRow{Name: f.Name, ReadOnly: true, Index: s.Info(f)})
		}
	}
	return e.JSON(http.StatusOK, map[string]any{"folders": out})
}

func (s *Service) entries(e *core.RequestEvent) error {
	f, _, err := s.gate(e, workspaces.RoleMember)
	if err != nil {
		return err
	}
	q := e.Request.URL.Query()
	offset, _ := strconv.Atoi(q.Get("offset"))
	limit, _ := strconv.Atoi(q.Get("limit"))
	sortBy := Sort{By: q.Get("sort"), Desc: q.Get("dir") == "desc"}
	switch sortBy.By {
	case "name", "size", "updated", "kind":
	default:
		sortBy.By = "name"
	}
	page, err := List(f, q.Get("path"), sortBy, offset, limit)
	if err != nil {
		return s.failure(e, err)
	}
	return e.JSON(http.StatusOK, page)
}

// failure turns a filesystem error into the API's answer; a path that leaves the folder is a 404 like a missing one.
func (s *Service) failure(e *core.RequestEvent, err error) error {
	switch {
	case errors.Is(err, ErrOutside):
		return e.NotFoundError("No such file or folder", nil)
	case errors.Is(err, os.ErrNotExist):
		return e.NotFoundError("No such file or folder", nil)
	case errors.Is(err, ErrNotDir):
		return e.BadRequestError("That is a file, not a folder", nil)
	}
	return e.InternalServerError("Failed to read the linked folder", err)
}

func (s *Service) search(e *core.RequestEvent) error {
	f, _, err := s.gate(e, workspaces.RoleMember)
	if err != nil {
		return err
	}
	limit, _ := strconv.Atoi(e.Request.URL.Query().Get("limit"))
	return e.JSON(http.StatusOK, map[string]any{"entries": s.Search(f, e.Request.URL.Query().Get("q"), limit), "index": s.Info(f)})
}

// open is what a view calls when it opens a folder: it starts a refresh of the name index when that is stale.
func (s *Service) open(e *core.RequestEvent) error {
	f, _, err := s.gate(e, workspaces.RoleMember)
	if err != nil {
		return err
	}
	s.Touch(f)
	return e.JSON(http.StatusOK, map[string]any{"index": s.Info(f)})
}

func (s *Service) token(e *core.RequestEvent) error {
	if _, _, err := s.gate(e, workspaces.RoleMember); err != nil {
		return err
	}
	token, err := blobs.MintToken(e.App, e.Auth.Id, tokenScope(e.Request.PathValue("workspace"), e.Request.PathValue("name")), s.now().Add(blobs.TokenTTL))
	if err != nil {
		return e.InternalServerError("Failed to make a token", err)
	}
	return e.JSON(http.StatusOK, map[string]string{"token": token})
}

// file streams a file with Range support, inline where the browser can show it.
func (s *Service) file(e *core.RequestEvent) error {
	f, err := s.reader(e)
	if err != nil {
		return err
	}
	real, err := Resolve(f.Root, e.Request.URL.Query().Get("path"))
	if err != nil {
		return s.failure(e, err)
	}
	fh, err := os.Open(real)
	if err != nil {
		return s.failure(e, err)
	}
	defer fh.Close()
	info, err := fh.Stat()
	if err != nil {
		return s.failure(e, err)
	}
	if !info.Mode().IsRegular() {
		return e.NotFoundError("No such file", nil)
	}
	name := info.Name()
	mime := MimeOf(name)
	if mime == "application/octet-stream" {
		var head [512]byte
		n, _ := io.ReadFull(fh, head[:])
		mime = http.DetectContentType(head[:n])
		if _, err := fh.Seek(0, io.SeekStart); err != nil {
			return e.InternalServerError("Failed to read the file", err)
		}
	}
	disposition := export.InlineDisposition(mime)
	if e.Request.URL.Query().Get("download") == "1" {
		disposition = "attachment"
	}
	h := e.Response.Header()
	h.Set("Content-Type", mime)
	h.Set("Content-Disposition", export.ContentDisposition(disposition, name))
	h.Set("Cache-Control", "private, no-cache")
	h.Set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; sandbox") // files on a disk never run scripts
	http.ServeContent(e.Response, e.Request, name, info.ModTime(), fh)
	return nil
}

func (s *Service) thumb(e *core.RequestEvent) error {
	f, err := s.reader(e)
	if err != nil {
		return err
	}
	real, err := Resolve(f.Root, e.Request.URL.Query().Get("path"))
	if err != nil {
		return s.failure(e, err)
	}
	variant := e.Request.URL.Query().Get("v")
	if variant != "s" && variant != "l" {
		variant = "m"
	}
	out, err := s.ThumbPath(e.Request.Context(), real, variant)
	if errors.Is(err, ErrNoThumbnail) {
		return e.NotFoundError("No thumbnail", nil)
	}
	if err != nil {
		return s.failure(e, err)
	}
	fh, err := os.Open(out)
	if err != nil {
		return s.failure(e, err)
	}
	defer fh.Close()
	info, err := fh.Stat()
	if err != nil {
		return s.failure(e, err)
	}
	e.Response.Header().Set("Content-Type", "image/webp")
	e.Response.Header().Set("Cache-Control", "private, max-age=3600")
	http.ServeContent(e.Response, e.Request, "", info.ModTime().Truncate(time.Second), fh)
	return nil
}

// copy starts Copy into Drive of a file or folder. It needs write access to the Drive (member), not ownership.
func (s *Service) copy(e *core.RequestEvent) error {
	f, user, err := s.gate(e, workspaces.RoleMember)
	if err != nil {
		return err
	}
	var body struct {
		Path   string `json:"path"`
		Parent string `json:"parent"`
	}
	if err := e.BindBody(&body); err != nil {
		return e.BadRequestError("Invalid request body", err)
	}
	id, err := s.StartCopy(e.Request.Context(), f, e.Request.PathValue("workspace"), user, body.Path, body.Parent)
	if err != nil {
		var api *router.ApiError
		if errors.As(err, &api) {
			return err
		}
		return s.failure(e, err)
	}
	return e.JSON(http.StatusAccepted, map[string]string{"job": id})
}

func (s *Service) getAccess(e *core.RequestEvent) error {
	f, _, err := s.gate(e, workspaces.RoleOwner)
	if err != nil {
		return err
	}
	users, err := Chosen(e.App, e.Request.PathValue("workspace"), f.Name)
	if err != nil {
		return e.InternalServerError("Failed to read access", err)
	}
	return e.JSON(http.StatusOK, map[string]any{"users": users})
}

func (s *Service) putAccess(e *core.RequestEvent) error {
	f, _, err := s.gate(e, workspaces.RoleOwner)
	if err != nil {
		return err
	}
	var body struct {
		Users []string `json:"users"`
	}
	if err := e.BindBody(&body); err != nil {
		return e.BadRequestError("Invalid request body", err)
	}
	workspace := e.Request.PathValue("workspace")
	if err := SetChosen(e.App, workspace, f.Name, body.Users); err != nil {
		return e.BadRequestError(err.Error(), nil)
	}
	users, err := Chosen(e.App, workspace, f.Name)
	if err != nil {
		return e.InternalServerError("Failed to read access", err)
	}
	return e.JSON(http.StatusOK, map[string]any{"users": users})
}
