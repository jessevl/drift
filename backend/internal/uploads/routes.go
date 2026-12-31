// @file routes.go
// @description HTTP endpoints of uploads: the tus mount, POST /api/uploads/batch for small files, POST /api/uploads/known (known.go), and POST /api/folders/ensure.
// Used by: internal/server (RegisterRoutes). Contracts are documented in docs/api/uploads.md.
package uploads

import (
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"ganigeorgiev.com/pocketbase/pocketbase/apis"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"

	"drift/internal/items"
	"drift/internal/workspaces"
)

// Limits of one batch request (docs/api/uploads.md).
const (
	MaxBatchFiles = 50
	MaxBatchBytes = 32 << 20
)

// Server owns the upload endpoints of one app.
type Server struct {
	svc *Service
	tus *tusServer
}

// New creates the upload endpoints; tus stages its files in <data dir>/tmp/tus.
func New(svc *Service) (*Server, error) {
	t, err := newTus(svc, stagingDir(svc.App))
	if err != nil {
		return nil, err
	}
	return &Server{svc: svc, tus: t}, nil
}

// stagingDir is where tus keeps unfinished uploads.
func stagingDir(app core.App) string { return filepath.Join(app.DataDir(), "tmp", "tus") }

// SweepStale removes abandoned tus uploads (scheduled daily by the server).
func SweepStale(app core.App) (int, error) { return sweep(stagingDir(app), StaleAfter) }

// RegisterRoutes binds the endpoints. The batch route is more specific than the tus mount and wins for its path.
func (s *Server) RegisterRoutes(r *router.Router[*core.RequestEvent]) {
	auth := apis.RequireAuth("users")
	// Listed by method: an any-method pattern would overlap the SPA fallback (GET /{path...}) and panic at startup.
	for _, method := range []string{http.MethodPost, http.MethodHead, http.MethodPatch, http.MethodDelete, http.MethodOptions} {
		r.Route(method, "/api/uploads/{path...}", func(e *core.RequestEvent) error {
			s.tus.serve(e.Response, e.Request, e.Auth.Id)
			return nil
		}).Bind(auth, apis.BodyLimit(0)) // PocketBase's default body limit would cut a large chunk; tus bounds it by the upload's size
	}
	r.POST("/api/uploads/batch", s.batch).Bind(auth, apis.BodyLimit(MaxBatchBytes+2<<20))
	r.POST("/api/uploads/known", s.known).Bind(auth)
	r.POST("/api/folders/ensure", s.ensure).Bind(auth)
	r.GET("/api/workspaces/{id}/storage", s.storage).Bind(auth)
}

type ensureBody struct {
	Workspace string   `json:"workspace"`
	Parent    string   `json:"parent"`
	Paths     []string `json:"paths"`
}

// ensure creates the missing folders of the relative paths in one transaction and returns each path's folder id.
func (s *Server) ensure(e *core.RequestEvent) error {
	var body ensureBody
	if err := e.BindBody(&body); err != nil || len(body.Paths) == 0 {
		return e.BadRequestError("Send {\"workspace\", \"parent\", \"paths\": [...]}", nil)
	}
	if _, err := workspaces.RequireMember(e, body.Workspace, workspaces.RoleMember); err != nil {
		return err
	}
	var folders map[string]string
	err := e.App.RunInTransaction(func(tx core.App) (err error) {
		folders, err = items.EnsureFolders(tx, e.Auth.Id, body.Workspace, body.Parent, body.Paths)
		return err
	})
	if err != nil {
		return err
	}
	return e.JSON(http.StatusOK, map[string]any{"folders": folders})
}

// batch accepts several small files in one multipart request. The workspace, parent and conflict fields must come
// before the first file, so every file can stream straight to disk.
func (s *Server) batch(e *core.RequestEvent) error {
	e.Request.Body = http.MaxBytesReader(e.Response, e.Request.Body, MaxBatchBytes+1<<20)
	mr, err := e.Request.MultipartReader()
	if err != nil {
		return e.BadRequestError("Expected a multipart/form-data body", err)
	}
	dir := filepath.Join(s.svc.App.DataDir(), "tmp")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return e.InternalServerError("Failed to stage the upload", err)
	}

	fields := map[string]string{}
	var conflict Conflict
	results := []Result{}
	var total int64
	for {
		part, err := mr.NextPart()
		if err == io.EOF {
			break
		}
		if err != nil {
			return router.NewApiError(http.StatusRequestEntityTooLarge, "The batch is larger than 32 MB; send big files with the resumable endpoint", err)
		}
		name := part.FormName()
		if part.FileName() == "" {
			buf, _ := io.ReadAll(io.LimitReader(part, 512))
			fields[name] = strings.TrimSpace(string(buf))
			continue
		}

		if conflict == "" {
			if _, err := workspaces.RequireMember(e, fields["workspace"], workspaces.RoleMember); err != nil {
				return err
			}
			if conflict, err = ParseConflict(fields["conflict"]); err != nil {
				return e.BadRequestError(err.Error(), nil)
			}
		}
		fileName := part.FileName()
		if len(results) >= MaxBatchFiles {
			results = append(results, Result{Name: fileName, Status: Failed, Code: http.StatusBadRequest, Error: fmt.Sprintf("A batch holds at most %d files", MaxBatchFiles)})
			io.Copy(io.Discard, part)
			continue
		}

		staged, size, err := stage(dir, part)
		if err != nil {
			return router.NewApiError(http.StatusRequestEntityTooLarge, "The batch is larger than 32 MB; send big files with the resumable endpoint", err)
		}
		total += size
		if total > MaxBatchBytes {
			os.Remove(staged)
			return router.NewApiError(http.StatusRequestEntityTooLarge, "The batch is larger than 32 MB; send big files with the resumable endpoint", nil)
		}

		res := s.one(e, fields, conflict, fileName, staged, size)
		delete(fields, "modified") // these two belong to the one file after them
		delete(fields, "id")
		os.Remove(staged)
		results = append(results, res)
	}
	if conflict == "" {
		return e.BadRequestError("The batch has no files", nil)
	}
	return e.JSON(http.StatusOK, map[string]any{"results": results})
}

// one completes a single staged file of a batch; problems with the file become its result, not the request's error.
func (s *Server) one(e *core.RequestEvent, fields map[string]string, conflict Conflict, name, staged string, size int64) Result {
	if err := s.svc.CheckQuota(fields["workspace"], size); err != nil {
		return failFrom(Result{Name: name}, err)
	}
	res, err := s.svc.Complete(e.Request.Context(), Input{
		Workspace: fields["workspace"], Parent: fields["parent"], Name: name, Conflict: conflict, Actor: e.Auth.Id, Path: staged, IfVersion: fields["ifVersion"], ID: fields["id"],
		Modified: ParseModified(fields["modified"], time.Now()),
	})
	if err != nil {
		e.App.Logger().Error("batch upload failed", "name", name, "error", err)
		return Result{Name: name, Status: Failed, Code: http.StatusInternalServerError, Error: "The server could not store this file"}
	}
	return res
}

// stage copies a multipart part into a temporary file.
func stage(dir string, part io.Reader) (string, int64, error) {
	f, err := os.CreateTemp(dir, "batch-*")
	if err != nil {
		return "", 0, err
	}
	n, err := io.Copy(f, part)
	if cerr := f.Close(); err == nil {
		err = cerr
	}
	if err != nil {
		os.Remove(f.Name())
		return "", 0, err
	}
	return f.Name(), n, nil
}
