// @file tus.go
// @description The resumable upload endpoint: tusd mounted at /api/uploads/, authenticated with PocketBase's token, finishing into the shared completion path.
// Used by: routes.go.
//
// Clients create an upload with Upload-Metadata (workspace, parent, name, conflict) and send it in chunks. tusd
// stages the bytes in <data dir>/tmp/tus. When the last chunk arrives, PreFinishResponseCallback runs Service.Complete
// before the final response goes out, so the client's last PATCH only succeeds once the item exists, and the response
// carries X-Drift-* headers describing it.
package uploads

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"
	"github.com/tus/tusd/v2/pkg/filestore"
	"github.com/tus/tusd/v2/pkg/handler"
	"github.com/tus/tusd/v2/pkg/memorylocker"
	"golang.org/x/exp/slog"

	"drift/internal/extract"
	"drift/internal/items"
	"drift/internal/types"
	"drift/internal/workspaces"
)

// BasePath is where the tus endpoint is mounted.
const BasePath = "/api/uploads/"

// Response headers describing the finished upload (names and warnings are URL-encoded).
const (
	HeaderStatus  = "X-Drift-Status"
	HeaderItem    = "X-Drift-Item"
	HeaderName    = "X-Drift-Name"
	HeaderType    = "X-Drift-Type"
	HeaderWarning = "X-Drift-Warning"
)

// StaleAfter is how long an unfinished upload may sit untouched before the janitor removes it. Resumes after a
// reload happen within hours or days, so a week is generous.
const StaleAfter = 7 * 24 * time.Hour

// actorKey carries the authenticated user id from the route into the tusd hooks.
type actorKey struct{}

// metaActor is the metadata key under which the creating user is recorded (the client cannot set it: the create
// hook replaces the metadata).
const metaActor = "driftActor"

// FinishedTTL is how long the server remembers a finished upload, so a client whose last PATCH response was lost can
// ask (HEAD) and learn that the item exists instead of sending the file again.
const FinishedTTL = 15 * time.Minute

// finishedUpload is what a HEAD on a finished upload answers.
type finishedUpload struct {
	actor   string
	size    int64
	header  handler.HTTPHeader
	expires time.Time
}

// tusServer is tusd configured for Drift.
type tusServer struct {
	svc     *Service
	dir     string
	handler *handler.Handler

	mu       sync.Mutex
	finished map[string]finishedUpload // upload id -> the answer of its last PATCH
}

// newTus creates the tus handler staging into dir.
func newTus(svc *Service, dir string) (*tusServer, error) {
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return nil, fmt.Errorf("create upload staging directory: %w", err)
	}
	composer := handler.NewStoreComposer()
	filestore.New(dir).UseIn(composer)
	memorylocker.New().UseIn(composer)

	t := &tusServer{svc: svc, dir: dir, finished: map[string]finishedUpload{}}
	h, err := handler.NewHandler(handler.Config{
		BasePath:                  BasePath,
		StoreComposer:             composer,
		DisableDownload:           true,
		Cors:                      &handler.CorsConfig{Disable: true}, // same origin
		Logger:                    slog.New(slog.NewTextHandler(io.Discard, nil)),
		PreUploadCreateCallback:   t.preCreate,
		PreFinishResponseCallback: t.preFinish,
	})
	if err != nil {
		return nil, fmt.Errorf("configure tus: %w", err)
	}
	t.handler = h
	return t, nil
}

// ServeHTTP hands the request to tusd with the user attached, and keeps Location headers relative so the client
// never leaves the origin it used (behind a dev proxy tusd would otherwise point at the backend's own address).
func (t *tusServer) serve(w http.ResponseWriter, r *http.Request, user string) {
	if r.Method == http.MethodHead && t.answerFinished(w, r, user) {
		return
	}
	ctx := context.WithValue(r.Context(), actorKey{}, user)
	http.StripPrefix(BasePath, t.handler).ServeHTTP(&relativeLocation{ResponseWriter: w}, r.WithContext(ctx))
}

// answerFinished answers a HEAD for an upload that finished but whose last PATCH response may have been lost: the full
// offset and the same X-Drift-* headers, so the client completes without sending the file again. Only the uploader
// gets the answer.
func (t *tusServer) answerFinished(w http.ResponseWriter, r *http.Request, user string) bool {
	id := strings.Trim(strings.TrimPrefix(r.URL.Path, BasePath), "/")
	t.mu.Lock()
	f, ok := t.finished[id]
	if ok && !f.expires.After(time.Now()) {
		delete(t.finished, id)
		ok = false
	}
	t.mu.Unlock()
	if !ok || f.actor != user {
		return false
	}
	for k, v := range f.header {
		w.Header().Set(k, v)
	}
	w.Header().Set("Tus-Resumable", "1.0.0")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Upload-Offset", strconv.FormatInt(f.size, 10))
	w.Header().Set("Upload-Length", strconv.FormatInt(f.size, 10))
	w.WriteHeader(http.StatusOK)
	return true
}

// remember records a finished upload and forgets the expired ones.
func (t *tusServer) remember(id, actor string, size int64, header handler.HTTPHeader) {
	now := time.Now()
	t.mu.Lock()
	defer t.mu.Unlock()
	for k, f := range t.finished {
		if !f.expires.After(now) {
			delete(t.finished, k)
		}
	}
	t.finished[id] = finishedUpload{actor: actor, size: size, header: header, expires: now.Add(FinishedTTL)}
}

type relativeLocation struct{ http.ResponseWriter }

func (w *relativeLocation) WriteHeader(code int) {
	if loc := w.Header().Get("Location"); loc != "" {
		if u, err := url.Parse(loc); err == nil && u.IsAbs() {
			w.Header().Set("Location", u.RequestURI())
		}
	}
	w.ResponseWriter.WriteHeader(code)
}

// Unwrap lets http.ResponseController reach the connection (tusd extends read deadlines through it).
func (w *relativeLocation) Unwrap() http.ResponseWriter { return w.ResponseWriter }

func actorOf(ctx context.Context) string {
	id, _ := ctx.Value(actorKey{}).(string)
	return id
}

// preCreate validates a new upload before any byte is accepted: membership, destination, conflict mode and quota.
func (t *tusServer) preCreate(hook handler.HookEvent) (handler.HTTPResponse, handler.FileInfoChanges, error) {
	actor := actorOf(hook.Context)
	meta := hook.Upload.MetaData
	workspace := meta["workspace"]

	if actor == "" {
		return handler.HTTPResponse{}, handler.FileInfoChanges{}, tusError("unauthorized", "Sign in to upload", http.StatusUnauthorized)
	}
	if ok, err := workspaces.HasRole(t.svc.App, actor, workspace, workspaces.RoleMember); err != nil {
		return handler.HTTPResponse{}, handler.FileInfoChanges{}, err
	} else if !ok {
		return handler.HTTPResponse{}, handler.FileInfoChanges{}, tusError("forbidden", "You are not a member of this workspace", http.StatusForbidden)
	}
	if hook.Upload.SizeIsDeferred {
		return handler.HTTPResponse{}, handler.FileInfoChanges{}, tusError("length_required", "The upload needs a known size", http.StatusBadRequest)
	}
	if meta["name"] == "" {
		return handler.HTTPResponse{}, handler.FileInfoChanges{}, tusError("missing_name", "The upload needs a name in its metadata", http.StatusBadRequest)
	}
	conflict, err := ParseConflict(meta["conflict"])
	if err != nil {
		return handler.HTTPResponse{}, handler.FileInfoChanges{}, tusError("bad_conflict", err.Error(), http.StatusBadRequest)
	}
	parent, err := items.ResolveParent(t.svc.App, workspace, meta["parent"])
	if err != nil {
		return handler.HTTPResponse{}, handler.FileInfoChanges{}, toTusError(err)
	}
	if meta["id"] != "" {
		// The file arrived before and its answer was lost: say so instead of taking the bytes again.
		done, _, err := t.svc.earlier(workspace, actor, meta["id"])
		if err != nil {
			return handler.HTTPResponse{}, handler.FileInfoChanges{}, err
		}
		if done != nil {
			return handler.HTTPResponse{}, handler.FileInfoChanges{}, settled(*done)
		}
	}
	// Only a client that names its uploads knows the outcome in a refusal; for the others a skip ends like any upload.
	early := conflict == Skip && meta["id"] != ""
	if conflict == Ask || early {
		// Answered before the first byte when the name is taken, so the client can ask the user, or move on.
		guess := guessName(meta["name"])
		if name, err := types.NormalizeName(types.FromName(guess), guess); err == nil {
			existing, err := items.FindByName(t.svc.App, workspace, parent, name)
			if err != nil {
				return handler.HTTPResponse{}, handler.FileInfoChanges{}, err
			}
			if existing != nil {
				same, err := t.svc.samePhotoBySize(existing, hook.Upload.Size)
				if err != nil {
					return handler.HTTPResponse{}, handler.FileInfoChanges{}, err
				}
				if same {
					if err := t.svc.adoptDate(workspace, parent, existing.ID, extract.StartDate(existing.Name, ParseModified(meta["modified"], time.Now()))); err != nil {
						return handler.HTTPResponse{}, handler.FileInfoChanges{}, err
					}
				}
				if same || early {
					return handler.HTTPResponse{}, handler.FileInfoChanges{}, settled(Result{Name: existing.Name, Status: Skipped, Item: existing.ID, Type: existing.Type})
				}
				return handler.HTTPResponse{}, handler.FileInfoChanges{}, tusError("name_taken", fmt.Sprintf("%q already exists in this folder", name), http.StatusConflict)
			}
		}
	}
	if err := t.svc.CheckQuota(workspace, hook.Upload.Size); err != nil {
		return handler.HTTPResponse{}, handler.FileInfoChanges{}, toTusError(err)
	}

	kept := handler.MetaData{metaActor: actor}
	for _, k := range []string{"workspace", "parent", "name", "conflict", "filetype", "modified", "id"} {
		if v, ok := meta[k]; ok {
			kept[k] = v
		}
	}
	return handler.HTTPResponse{}, handler.FileInfoChanges{MetaData: kept}, nil
}

// preFinish turns the staged file into an item before the last PATCH is answered.
func (t *tusServer) preFinish(hook handler.HookEvent) (handler.HTTPResponse, error) {
	meta := hook.Upload.MetaData
	staged := hook.Upload.Storage["Path"]
	defer t.discard(staged)

	actor := actorOf(hook.Context)
	if actor == "" || actor != meta[metaActor] {
		return handler.HTTPResponse{}, tusError("forbidden", "This upload belongs to someone else", http.StatusForbidden)
	}
	conflict, _ := ParseConflict(meta["conflict"])

	// Finishing must not stop halfway if the client hangs up: the bytes are all here and a retry would not run this again.
	res, err := t.svc.Complete(context.WithoutCancel(hook.Context), Input{
		Workspace: meta["workspace"], Parent: meta["parent"], Name: meta["name"], Conflict: conflict, Actor: actor, Path: staged,
		Modified: ParseModified(meta["modified"], time.Now()), ID: meta["id"],
	})
	if err != nil {
		return handler.HTTPResponse{}, fmt.Errorf("complete upload %q: %w", meta["name"], err)
	}
	if res.Status == Failed {
		return handler.HTTPResponse{}, tusError("rejected", res.Error, max(res.Code, http.StatusBadRequest))
	}
	header := resultHeader(res)
	t.remember(hook.Upload.ID, actor, hook.Upload.Size, header)
	return handler.HTTPResponse{Header: header}, nil
}

// resultHeader is the outcome of an upload as response headers.
func resultHeader(res Result) handler.HTTPHeader {
	header := handler.HTTPHeader{
		HeaderStatus: string(res.Status),
		HeaderItem:   res.Item,
		HeaderName:   url.PathEscape(res.Name),
		HeaderType:   res.Type,
	}
	if res.Warning != "" {
		header[HeaderWarning] = url.PathEscape(res.Warning)
	}
	return header
}

// settled refuses to create an upload whose outcome is known without its bytes: a 409 that carries the outcome in the
// same headers a finished upload does.
func settled(res Result) error {
	err := handler.NewError("ERR_DRIFT_settled", "This file is already here", http.StatusConflict)
	err.HTTPResponse.Header = resultHeader(res)
	return err
}

// discard removes a finished upload's staged data and info files.
func (t *tusServer) discard(staged string) {
	if staged == "" {
		return
	}
	os.Remove(staged)
	os.Remove(staged + ".info")
}

// sweep removes staged uploads in dir that have not been touched for maxAge and returns how many files it removed.
func sweep(dir string, maxAge time.Duration) (int, error) {
	entries, err := os.ReadDir(dir)
	if err != nil {
		if os.IsNotExist(err) {
			return 0, nil
		}
		return 0, err
	}
	removed := 0
	for _, e := range entries {
		info, err := e.Info()
		if err != nil || e.IsDir() || time.Since(info.ModTime()) < maxAge {
			continue
		}
		if err := os.Remove(filepath.Join(dir, e.Name())); err == nil {
			removed++
		}
	}
	return removed, nil
}

func tusError(code, message string, status int) error {
	return handler.NewError("ERR_DRIFT_"+code, message, status)
}

// toTusError keeps the status and message of a domain error.
func toTusError(err error) error {
	var apiErr *router.ApiError
	if errors.As(err, &apiErr) {
		return tusError("rejected", apiErr.Message, apiErr.Status)
	}
	return err
}
