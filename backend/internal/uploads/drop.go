// @file drop.go
// @description Anonymous uploads for file requests: POST /api/public/r/{token}/upload (a multipart batch) and a tus mount at /api/public/r-tus/, both asking a Drop which request the token opens and where its files land.
// Used by: internal/sharing (it supplies the Drop), internal/server (RegisterDropRoutes).
//
// The sender has no account, so everything an upload needs comes from the Drop: the request's workspace, the folder
// (a subfolder named after the sender when the request asks for names), a size cap per file, and the rate limit. Files
// are always stored as plain files with the "(2)" suffix on a clash, so a sender can neither overwrite what is there nor
// have an uploaded package parsed as a document. The upload has no actor: the items are created by nobody, and the Drop's
// Received callback records the activity.
package uploads

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"

	"ganigeorgiev.com/pocketbase/pocketbase/apis"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"
	"github.com/tus/tusd/v2/pkg/filestore"
	"github.com/tus/tusd/v2/pkg/handler"
	"github.com/tus/tusd/v2/pkg/memorylocker"
	"golang.org/x/exp/slog"
)

// DropBasePath is where the anonymous tus endpoint is mounted.
const DropBasePath = "/api/public/r-tus/"

// DropTarget says where the files of one upload land and what they may be.
type DropTarget struct {
	Workspace string
	// Parent is the folder the files are stored in.
	Parent string
	// MaxFileSize is the cap per file in bytes; 0 means the workspace quota is the only limit.
	MaxFileSize int64
}

// Drop is the policy behind anonymous uploads. Both functions return *router.ApiError for refusals the sender should see.
type Drop struct {
	// Open checks the token (existence, expiry, revocation, rate limit by token and ip) and returns where files go.
	// uploader is the name the sender gave; Open resolves it to a subfolder when the request asks for names.
	Open func(token, uploader, ip string) (DropTarget, error)
	// Resolve is Open without the rate limit: a resumable upload checks the request again when its last chunk arrives.
	Resolve func(token, uploader string) (DropTarget, error)
	// Received is called after each stored file.
	Received func(token string, target DropTarget, uploader string, res Result)
}

type dropKey struct{}

type dropCtx struct{ ip string }

// RegisterDropRoutes binds the anonymous endpoints of drop.
func (s *Server) RegisterDropRoutes(r *router.Router[*core.RequestEvent], drop *Drop) error {
	t, err := newDropTus(s.svc, stagingDir(s.svc.App), drop)
	if err != nil {
		return err
	}
	for _, method := range []string{http.MethodPost, http.MethodHead, http.MethodPatch, http.MethodDelete, http.MethodOptions} {
		r.Route(method, DropBasePath+"{path...}", func(e *core.RequestEvent) error {
			ctx := context.WithValue(e.Request.Context(), dropKey{}, dropCtx{ip: e.RealIP()})
			http.StripPrefix(strings.TrimSuffix(DropBasePath, "/"), t).ServeHTTP(&relativeLocation{ResponseWriter: e.Response}, e.Request.WithContext(ctx))
			return nil
		}).Bind(apis.BodyLimit(0))
	}
	r.POST("/api/public/r/{token}/upload", func(e *core.RequestEvent) error { return s.dropBatch(e, drop) }).Bind(apis.BodyLimit(MaxBatchBytes + 2<<20))
	return nil
}

// dropBatch accepts the files of one multipart request. The `name` field, if any, must come before the first file.
func (s *Server) dropBatch(e *core.RequestEvent, drop *Drop) error {
	e.Request.Body = http.MaxBytesReader(e.Response, e.Request.Body, MaxBatchBytes+1<<20)
	mr, err := e.Request.MultipartReader()
	if err != nil {
		return e.BadRequestError("Expected a multipart/form-data body", err)
	}
	dir := filepath.Join(s.svc.App.DataDir(), "tmp")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return e.InternalServerError("Failed to stage the upload", err)
	}
	token := e.Request.PathValue("token")
	uploader := ""
	var target DropTarget
	opened := false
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
		if part.FileName() == "" {
			buf, _ := io.ReadAll(io.LimitReader(part, 512))
			if part.FormName() == "name" {
				uploader = strings.TrimSpace(string(buf))
			}
			continue
		}
		if !opened {
			if target, err = drop.Open(token, uploader, e.RealIP()); err != nil {
				return err
			}
			opened = true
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
		results = append(results, s.dropOne(e.Request.Context(), drop, token, target, uploader, fileName, staged, size))
		os.Remove(staged)
	}
	if !opened {
		return e.BadRequestError("The batch has no files", nil)
	}
	return e.JSON(http.StatusOK, map[string]any{"results": results})
}

// dropOne stores one staged file; refusals about the file become its result.
func (s *Server) dropOne(ctx context.Context, drop *Drop, token string, target DropTarget, uploader, name, staged string, size int64) Result {
	if target.MaxFileSize > 0 && size > target.MaxFileSize {
		return Result{Name: name, Status: Failed, Code: http.StatusRequestEntityTooLarge, Error: fmt.Sprintf("This file is larger than the %s this request accepts", formatBytes(target.MaxFileSize))}
	}
	if err := s.svc.CheckQuota(target.Workspace, size); err != nil {
		return failFrom(Result{Name: name}, err)
	}
	res, err := s.svc.Complete(ctx, Input{Workspace: target.Workspace, Parent: target.Parent, Name: name, Conflict: Suffix, Path: staged, Plain: true})
	if err != nil {
		s.svc.App.Logger().Error("file request upload failed", "name", name, "error", err)
		return Result{Name: name, Status: Failed, Code: http.StatusInternalServerError, Error: "The server could not store this file"}
	}
	if res.Status != Failed && drop.Received != nil {
		drop.Received(token, target, uploader, res)
	}
	return res
}

// dropTus is tusd configured for anonymous senders.
type dropTus struct {
	svc     *Service
	drop    *Drop
	handler *handler.Handler
}

func newDropTus(svc *Service, dir string, drop *Drop) (http.Handler, error) {
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return nil, fmt.Errorf("create upload staging directory: %w", err)
	}
	composer := handler.NewStoreComposer()
	filestore.New(dir).UseIn(composer)
	memorylocker.New().UseIn(composer)
	t := &dropTus{svc: svc, drop: drop}
	h, err := handler.NewHandler(handler.Config{
		BasePath:                  DropBasePath,
		StoreComposer:             composer,
		DisableDownload:           true,
		Cors:                      &handler.CorsConfig{Disable: true},
		Logger:                    slog.New(slog.NewTextHandler(io.Discard, nil)),
		PreUploadCreateCallback:   t.preCreate,
		PreFinishResponseCallback: t.preFinish,
	})
	if err != nil {
		return nil, fmt.Errorf("configure the request tus endpoint: %w", err)
	}
	t.handler = h
	return h, nil
}

const metaToken = "requestToken"

func ipOf(ctx context.Context) string {
	c, _ := ctx.Value(dropKey{}).(dropCtx)
	return c.ip
}

// preCreate asks the Drop before any byte is accepted. The token and the sender's name are the only metadata kept.
func (t *dropTus) preCreate(hook handler.HookEvent) (handler.HTTPResponse, handler.FileInfoChanges, error) {
	meta := hook.Upload.MetaData
	if hook.Upload.SizeIsDeferred {
		return handler.HTTPResponse{}, handler.FileInfoChanges{}, tusError("length_required", "The upload needs a known size", http.StatusBadRequest)
	}
	if meta["name"] == "" {
		return handler.HTTPResponse{}, handler.FileInfoChanges{}, tusError("missing_name", "The upload needs a name in its metadata", http.StatusBadRequest)
	}
	target, err := t.drop.Open(meta[metaToken], meta["uploader"], ipOf(hook.Context))
	if err != nil {
		return handler.HTTPResponse{}, handler.FileInfoChanges{}, toTusError(err)
	}
	if target.MaxFileSize > 0 && hook.Upload.Size > target.MaxFileSize {
		return handler.HTTPResponse{}, handler.FileInfoChanges{}, tusError("too_large", fmt.Sprintf("This file is larger than the %s this request accepts", formatBytes(target.MaxFileSize)), http.StatusRequestEntityTooLarge)
	}
	if err := t.svc.CheckQuota(target.Workspace, hook.Upload.Size); err != nil {
		return handler.HTTPResponse{}, handler.FileInfoChanges{}, toTusError(err)
	}
	kept := handler.MetaData{metaToken: meta[metaToken], "uploader": meta["uploader"], "name": meta["name"]}
	return handler.HTTPResponse{}, handler.FileInfoChanges{MetaData: kept}, nil
}

// preFinish stores the file; the request is checked again, because it may have been revoked while the file was sent.
func (t *dropTus) preFinish(hook handler.HookEvent) (handler.HTTPResponse, error) {
	meta := hook.Upload.MetaData
	staged := hook.Upload.Storage["Path"]
	defer func() {
		if staged != "" {
			os.Remove(staged)
			os.Remove(staged + ".info")
		}
	}()
	target, err := t.drop.Resolve(meta[metaToken], meta["uploader"])
	if err != nil {
		return handler.HTTPResponse{}, toTusError(err)
	}
	res, err := t.svc.Complete(context.WithoutCancel(hook.Context), Input{
		Workspace: target.Workspace, Parent: target.Parent, Name: meta["name"], Conflict: Suffix, Path: staged, Plain: true,
	})
	if err != nil {
		return handler.HTTPResponse{}, fmt.Errorf("complete request upload %q: %w", meta["name"], err)
	}
	if res.Status == Failed {
		return handler.HTTPResponse{}, tusError("rejected", res.Error, max(res.Code, http.StatusBadRequest))
	}
	if t.drop.Received != nil {
		t.drop.Received(meta[metaToken], target, meta["uploader"], res)
	}
	return handler.HTTPResponse{Header: handler.HTTPHeader{HeaderStatus: string(res.Status), HeaderName: url.PathEscape(res.Name)}}, nil
}
