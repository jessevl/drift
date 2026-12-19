// @file server.go
// @description The WebDAV endpoint at /dav/<workspaceId>/: Basic auth with app passwords, the middleware in front of golang.org/x/net/webdav, and route registration.
// Used by: internal/server (Register).
//
// Order of work for a request: OPTIONS is answered without credentials (clients probe with it); everything else needs a
// valid app password and workspace membership, passes a per-password rate limit, and is refused when it asks for a
// PROPFIND of unbounded depth. COPY is handled here (the library would copy file by file through PUT); every other
// method goes to the library with a filesystem over the item tree.
package webdav

import (
	"bytes"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"os"
	"path"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"ganigeorgiev.com/pocketbase/pocketbase/apis"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"
	"golang.org/x/net/webdav"

	"drift/internal/blobs"
	"drift/internal/items"
	"drift/internal/realtime"
	"drift/internal/uploads"
	"drift/internal/workspaces"
)

// Options tune the endpoint.
type Options struct {
	// RatePerSecond is the sustained request rate allowed per app password (burst: four seconds' worth).
	RatePerSecond int
	// LogRequests prints one line per request (method, path, status, time); errors are always logged.
	LogRequests bool
}

// DefaultRatePerSecond is generous: rclone with 8 checkers and 4 transfers stays far below it.
const DefaultRatePerSecond = 200

// Server serves WebDAV for every workspace.
type Server struct {
	app   core.App
	store *blobs.Store
	svc   *uploads.Service
	pw    *Passwords
	cache *pathCache
	opts  Options

	limits   *buckets
	failures *failureCounter

	// locks holds one in-memory lock system per workspace. Locks do not survive a restart (documented in
	// docs/guides/WEBDAV.md): clients re-lock when a lock disappears.
	locks sync.Map
}

// New creates the server.
func New(app core.App, store *blobs.Store, svc *uploads.Service, pw *Passwords, opts Options) *Server {
	if opts.RatePerSecond < 1 {
		opts.RatePerSecond = DefaultRatePerSecond
	}
	return &Server{
		app: app, store: store, svc: svc, pw: pw, opts: opts,
		cache:    newPathCache(50_000),
		limits:   newBuckets(opts.RatePerSecond, time.Now),
		failures: newFailureCounter(20, time.Minute, time.Now),
	}
}

// Passwords returns the app password service the server verifies against.
func (s *Server) Passwords() *Passwords { return s.pw }

// RegisterRoutes binds every WebDAV method under /dav/{workspace}.
func (s *Server) RegisterRoutes(r *router.Router[*core.RequestEvent]) {
	// Listed by method: an any-method pattern would overlap the SPA fallback and panic at startup.
	for _, method := range []string{
		http.MethodGet, http.MethodHead, http.MethodPut, http.MethodDelete, http.MethodOptions,
		"PROPFIND", "PROPPATCH", "MKCOL", "COPY", "MOVE", "LOCK", "UNLOCK",
	} {
		for _, p := range []string{"/dav/{workspace}", "/dav/{workspace}/{path...}"} {
			// PocketBase's rejectUnknownToken answers 401 to any Authorization header that is not a session token, so
			// it is unbound on these routes only: serve checks the Basic credentials itself and never reads e.Auth.
			r.Route(method, p, s.serve).
				Unbind(apis.DefaultRejectUnknownTokenMiddlewareId).
				Bind(apis.BodyLimit(0)) // bodies are streamed to a staging file, not buffered
		}
	}
}

func (s *Server) logf(format string, args ...any) {
	log.Printf("[webdav] "+format, args...)
}

const allowed = "OPTIONS, GET, HEAD, PUT, DELETE, PROPFIND, PROPPATCH, MKCOL, COPY, MOVE, LOCK, UNLOCK"

func (s *Server) serve(e *core.RequestEvent) error {
	w, r := e.Response, e.Request
	start := time.Now()
	ws := r.PathValue("workspace")

	if r.Method == http.MethodOptions {
		h := w.Header()
		h.Set("DAV", "1, 2")
		h.Set("MS-Author-Via", "DAV")
		h.Set("Allow", allowed)
		w.WriteHeader(http.StatusOK)
		return nil
	}

	cred, ok := s.authenticate(w, r, ws, e.RealIP())
	if !ok {
		return nil
	}
	if !s.limits.allow(cred.PasswordID) {
		w.Header().Set("Retry-After", "1")
		http.Error(w, "Too many requests", http.StatusTooManyRequests)
		return nil
	}

	st := &reqState{ifMatch: strings.TrimSpace(r.Header.Get("If-Match"))}
	r = r.WithContext(withState(r.Context(), st))
	sw := &statusWriter{ResponseWriter: w, st: st, prefix: "/dav/" + ws}
	defer func() {
		if s.opts.LogRequests || sw.status >= 500 {
			s.logf("%s %s -> %d (%s)%s", r.Method, r.URL.Path, sw.status, time.Since(start).Round(time.Millisecond), st.errSuffix())
		}
	}()

	if r.Method == "PROPFIND" {
		// Depth is bounded: an unbounded walk of a large workspace would hold the server for minutes. A missing header
		// is read as depth 1, not as the "infinity" the RFC assumes.
		switch strings.ToLower(strings.TrimSpace(r.Header.Get("Depth"))) {
		case "infinity":
			sw.Header().Set("Content-Type", `application/xml; charset="utf-8"`)
			sw.WriteHeader(http.StatusForbidden)
			io.WriteString(sw, `<?xml version="1.0" encoding="utf-8"?><D:error xmlns:D="DAV:"><D:propfind-finite-depth/></D:error>`)
			return nil
		case "":
			r.Header.Set("Depth", "1")
		}
	}

	var asked []byte
	if r.Method == "PROPFIND" || r.Method == "PROPPATCH" {
		body, ok := guardXMLBody(sw, r)
		if !ok {
			return nil
		}
		asked = body
	}

	fsys := newFileSystem(s, ws, cred.UserID)
	fsys.quotaAsked = r.Method == "PROPFIND" && asksQuota(asked)
	switch r.Method {
	case "COPY":
		s.copy(sw, r, fsys, s.locksFor(ws))
		return nil
	}

	h := &webdav.Handler{
		Prefix:     "/dav/" + ws,
		FileSystem: fsys,
		LockSystem: s.locksFor(ws),
		Logger: func(_ *http.Request, err error) {
			if err != nil {
				st.noteError(err)
			}
		},
	}
	h.ServeHTTP(sw, r)
	return nil
}

// authenticate checks the Basic credentials and the membership. On failure it has answered the request.
func (s *Server) authenticate(w http.ResponseWriter, r *http.Request, ws, ip string) (*Credential, bool) {
	challenge := func(status int, msg string) {
		w.Header().Set("WWW-Authenticate", `Basic realm="Drift WebDAV", charset="UTF-8"`)
		http.Error(w, msg, status)
	}
	if s.failures.blocked(ip) {
		w.Header().Set("Retry-After", "60")
		http.Error(w, "Too many failed sign-ins", http.StatusTooManyRequests)
		return nil, false
	}
	user, pass, ok := r.BasicAuth()
	if !ok {
		challenge(http.StatusUnauthorized, "Sign in with your email address and an app password")
		return nil, false
	}
	cred, err := s.pw.Verify(user, pass)
	if err != nil {
		if errors.Is(err, ErrBadCredentials) {
			s.failures.add(ip)
			challenge(http.StatusUnauthorized, "Invalid email address or app password")
		} else {
			s.logf("verify: %v", err)
			http.Error(w, "Internal error", http.StatusInternalServerError)
		}
		return nil, false
	}
	member, err := workspaces.HasRole(s.app, cred.UserID, ws, workspaces.RoleMember)
	if err != nil {
		s.logf("membership: %v", err)
		http.Error(w, "Internal error", http.StatusInternalServerError)
		return nil, false
	}
	if !member {
		http.Error(w, "You are not a member of this workspace", http.StatusForbidden)
		return nil, false
	}
	return cred, true
}

func (s *Server) locksFor(ws string) webdav.LockSystem {
	if ls, ok := s.locks.Load(ws); ok {
		return ls.(webdav.LockSystem)
	}
	ls, _ := s.locks.LoadOrStore(ws, newTrackedLocks())
	return ls.(webdav.LockSystem)
}

// tempFile creates a staging file under the data directory.
func (s *Server) tempFile() (*os.File, error) {
	dir := filepath.Join(s.app.DataDir(), "tmp", "webdav")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return nil, fmt.Errorf("create staging directory: %w", err)
	}
	return os.CreateTemp(dir, "put-*")
}

// copy implements COPY with the item domain's deep copy: files share their blobs, so no bytes move.
func (s *Server) copy(w http.ResponseWriter, r *http.Request, fsys *fileSystem, locks webdav.LockSystem) {
	ctx, st := r.Context(), stateOf(r.Context())
	prefix := path.Join("/dav", fsys.ws)
	reply := func(status int, msg string) { http.Error(w, msg, status) }

	dest := r.Header.Get("Destination")
	u, err := url.Parse(dest)
	if dest == "" || err != nil {
		reply(http.StatusBadRequest, "Missing or invalid Destination header")
		return
	}
	if u.Path != prefix && !strings.HasPrefix(u.Path, prefix+"/") {
		reply(http.StatusBadGateway, "The destination is not in this workspace")
		return
	}
	depth := strings.ToLower(strings.TrimSpace(r.Header.Get("Depth")))
	if depth != "" && depth != "0" && depth != "infinity" {
		reply(http.StatusBadRequest, "Invalid Depth")
		return
	}

	from := cleanPath(strings.TrimPrefix(r.URL.Path, prefix))
	to := cleanPath(strings.TrimPrefix(u.Path, prefix))
	src, err := fsys.t.lookup(ctx, from)
	if err != nil {
		reply(http.StatusNotFound, "Not found")
		return
	}
	if from == "/" || to == "/" || fold(from) == fold(to) || strings.HasPrefix(fold(to), fold(from)+"/") {
		reply(http.StatusForbidden, "The destination cannot be the source or inside it")
		return
	}
	dstParent, err := fsys.parentOf(ctx, to)
	if err != nil {
		reply(http.StatusConflict, "The destination folder does not exist")
		return
	}

	release, lockStatus, err := confirmDestination(locks, r, to)
	if err != nil {
		reply(lockStatus, "The destination is locked")
		return
	}
	defer release()

	status := http.StatusCreated
	if _, err := fsys.t.lookup(ctx, to); err == nil {
		if strings.EqualFold(r.Header.Get("Overwrite"), "F") {
			reply(http.StatusPreconditionFailed, "The destination exists")
			return
		}
		if err := fsys.RemoveAll(ctx, to); err != nil {
			s.replyErr(w, st, err)
			return
		}
		status = http.StatusNoContent
	}
	st.forget()

	if src.Dir && depth == "0" {
		if err := fsys.Mkdir(ctx, to, 0o755); err != nil {
			s.replyErr(w, st, err)
			return
		}
	} else if err := fsys.copyTo(src, dstParent.ID, path.Base(to)); err != nil {
		s.replyErr(w, st, fsys.report(st, err))
		return
	}
	realtime.NotifyFolders(s.app, fsys.ws, dstParent.ID)
	w.WriteHeader(status)
}

// replyErr answers with the status the filesystem recorded, or a conflict/not found/500 derived from the error.
func (s *Server) replyErr(w http.ResponseWriter, st *reqState, err error) {
	out := st.outcome()
	switch {
	case out.status != 0:
		http.Error(w, out.message, out.status)
	case errors.Is(err, os.ErrNotExist):
		http.Error(w, "Conflict", http.StatusConflict)
	default:
		http.Error(w, "Internal error", http.StatusInternalServerError)
	}
}

// copyTo deep-copies the node into the folder and gives the copy the requested name.
func (f *fileSystem) copyTo(src *node, targetParent, leaf string) error {
	want, err := f.storedName(src, leaf)
	if err != nil {
		return router.NewApiError(http.StatusForbidden, err.Error(), nil)
	}
	ids, err := items.CopyAll(f.s.app, f.actor, []string{src.ID}, targetParent)
	if err != nil {
		return err
	}
	return f.s.app.RunInTransaction(func(tx core.App) error {
		rec, err := tx.FindRecordById("items", ids[0])
		if err != nil {
			return err
		}
		if rec.GetString("name") == want {
			return nil
		}
		rec.Set("name", want)
		rec.Set("updatedBy", f.actor)
		return tx.Save(rec)
	})
}

// statusWriter lets the filesystem's recorded outcome replace the status the library derived from a generic error,
// and adds the conflict copy's location to a PUT response.
type statusWriter struct {
	http.ResponseWriter
	st       *reqState
	prefix   string
	status   int
	override []byte
}

func (w *statusWriter) WriteHeader(code int) {
	if w.status != 0 {
		return
	}
	out := w.st.outcome()
	if code >= 400 && out.status != 0 {
		code = out.status
		w.override = []byte(out.message + "\n")
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	}
	if code/100 == 2 && out.conflict != "" {
		// The upload was kept as a copy; the original is unchanged. 201 plus the copy's location tells the client.
		code = http.StatusCreated
		w.Header().Set("Location", (&url.URL{Path: w.prefix + out.conflict}).EscapedPath())
		w.Header().Set("X-Drift-Conflict", "true")
		if out.etag != "" {
			w.Header().Set("ETag", out.etag)
		}
	}
	w.status = code
	w.ResponseWriter.WriteHeader(code)
}

func (w *statusWriter) Write(b []byte) (int, error) {
	if w.status == 0 {
		w.WriteHeader(http.StatusOK)
	}
	if w.override != nil {
		msg := w.override
		w.override = nil
		if _, err := io.Copy(w.ResponseWriter, bytes.NewReader(msg)); err != nil {
			return 0, err
		}
		return len(b), nil
	}
	return w.ResponseWriter.Write(b)
}

func (w *statusWriter) Flush() {
	if f, ok := w.ResponseWriter.(http.Flusher); ok {
		f.Flush()
	}
}

func (w *statusWriter) Unwrap() http.ResponseWriter { return w.ResponseWriter }
