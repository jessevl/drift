// @file helpers_test.go
// @description Test world for the device routes: a PocketBase test server with the device and app-password routes, two people, a movable clock and counting limiters.
package devices_test

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tests"

	"drift/internal/devices"
	"drift/internal/testutil"
	"drift/internal/webdav"
)

// budget is a limiter that allows n calls per key, then refuses (no window: tests are short).
type budget struct {
	mu   sync.Mutex
	n    int
	used map[string]int
}

func newBudget(n int) *budget { return &budget{n: n, used: map[string]int{}} }

func (b *budget) Allow(key string) bool {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.used[key]++
	return b.used[key] <= b.n
}

type world struct {
	t          *testing.T
	s          *testutil.Server
	svc        *devices.Service
	pw         *webdav.Passwords
	alice, bob *core.Record
	aliceTok   string
	bobTok     string
	mu         sync.Mutex
	now        time.Time
}

func (w *world) clock() time.Time {
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.now
}

func (w *world) advance(d time.Duration) {
	w.mu.Lock()
	w.now = w.now.Add(d)
	w.mu.Unlock()
}

func newWorld(t *testing.T) *world {
	t.Helper()
	w := &world{t: t, now: time.Now().UTC().Truncate(time.Second)}
	w.s = testutil.NewServer(t, func(app *tests.TestApp) {
		w.pw = webdav.NewPasswords(app)
		w.svc = &devices.Service{
			Passwords: w.pw,
			Limits:    devices.Limits{SessionIP: newBudget(1000), SessionID: newBudget(1000), ClaimIP: newBudget(1000), GrantUser: newBudget(1000)},
			Now:       w.clock,
			Info:      func(*core.RequestEvent) (string, string) { return "Test Drift", "9.9.9" },
		}
		app.OnServe().BindFunc(func(se *core.ServeEvent) error {
			w.svc.RegisterRoutes(se.Router)
			webdav.RegisterPasswordRoutes(se.Router, w.pw)
			return se.Next()
		})
	})
	w.alice = testutil.CreateUser(t, w.s.App, "alice@example.com")
	w.bob = testutil.CreateUser(t, w.s.App, "bob@example.com")
	w.aliceTok, w.bobTok = testutil.Token(t, w.alice), testutil.Token(t, w.bob)
	return w
}

func (w *world) post(path, token, body string) *httptest.ResponseRecorder {
	w.t.Helper()
	return w.s.Do(testutil.Request{Method: http.MethodPost, URL: path, Token: token, Body: body})
}

// obj decodes a JSON object answer.
func (w *world) obj(rec *httptest.ResponseRecorder) map[string]any {
	w.t.Helper()
	var out map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
		w.t.Fatalf("not a JSON object (%d): %s", rec.Code, rec.Body.String())
	}
	return out
}

// grant makes a grant as the token's owner and returns its code.
func (w *world) grant(token, body string) string {
	w.t.Helper()
	rec := w.post("/api/devices/grants", token, body)
	if rec.Code != http.StatusOK {
		w.t.Fatalf("grant = %d %s", rec.Code, rec.Body.String())
	}
	return w.obj(rec)["code"].(string)
}

func jsonBody(kv map[string]string) string {
	b, _ := json.Marshal(kv)
	return string(b)
}

// claim claims a code as a phone would (no sign-in).
func (w *world) claim(code, verifier, name string) *httptest.ResponseRecorder {
	w.t.Helper()
	m := map[string]string{"code": code, "name": name, "platform": "Android 15", "model": "Pixel 9"}
	if verifier != "" {
		m["verifier"] = verifier
	}
	return w.post("/api/devices/claim", "", jsonBody(m))
}

// link claims a fresh grant of the person and returns the device secret.
func (w *world) link(token, name string) string {
	w.t.Helper()
	rec := w.claim(w.grant(token, "{}"), "", name)
	if rec.Code != http.StatusOK {
		w.t.Fatalf("claim = %d %s", rec.Code, rec.Body.String())
	}
	return w.obj(rec)["device"].(string)
}

func (w *world) session(device string) *httptest.ResponseRecorder {
	w.t.Helper()
	return w.post("/api/devices/session", "", jsonBody(map[string]string{"device": device}))
}

func (w *world) count(query string, args ...any) int {
	w.t.Helper()
	params := map[string]any{}
	for i := 0; i+1 < len(args); i += 2 {
		params[args[i].(string)] = args[i+1]
	}
	var n int
	if err := w.s.App.DB().NewQuery(query).Bind(params).Row(&n); err != nil {
		w.t.Fatal(err)
	}
	return n
}

func idOf(device string) string { id, _, _ := strings.Cut(device, "."); return id }
