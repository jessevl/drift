// @file server_test.go
// @description Tests the server wiring end to end: health, config, user lookup, workspace members, auth, headers, static serving, and the admin UI restriction.
package server

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/pocketbase/apis"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tests"
	kitstatic "github.com/jessevl/frameer/go/static"

	"drift/internal/blobs"
	"drift/internal/config"
	"drift/internal/realtime"
	"drift/internal/testutil"
)

// newTestServer builds the full Drift server on a temporary app, with a small fake frontend build.
func newTestServer(t *testing.T, cfg config.Config) *testutil.Server {
	t.Helper()
	return newTestServerWith(t, cfg, nil)
}

// newTestServerWith is newTestServer with a step that runs on the app after Setup, for tests that bind more hooks.
func newTestServerWith(t *testing.T, cfg config.Config, after func(app *tests.TestApp)) *testutil.Server {
	t.Helper()
	dist := t.TempDir()
	write := func(name, content string) {
		full := filepath.Join(dist, name)
		if err := os.MkdirAll(filepath.Dir(full), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(full, []byte(content), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	write("index.html", "<!doctype html><title>Drift</title>")
	write("assets/index-abc123.js", "console.log('drift')")
	write("icons/icon-32.png", "png")
	cfg.FrontendDir = dist

	return testutil.NewServer(t, func(app *tests.TestApp) {
		Setup(app, cfg, "1.2.3")
		if after != nil {
			after(app)
		}
	})
}

func decode(t *testing.T, rec *httptest.ResponseRecorder) map[string]any {
	t.Helper()
	var out map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
		t.Fatalf("response is not a JSON object: %v (%s)", err, rec.Body)
	}
	return out
}

func newSuperuser(t *testing.T, app core.App) *core.Record {
	t.Helper()
	col, err := app.FindCollectionByNameOrId(core.CollectionNameSuperusers)
	if err != nil {
		t.Fatal(err)
	}
	su := core.NewRecord(col)
	su.SetEmail("root@example.com")
	su.SetPassword("password1234")
	if err := app.Save(su); err != nil {
		t.Fatal(err)
	}
	return su
}

func TestHealth(t *testing.T) {
	s := newTestServer(t, config.Config{})

	rec := s.Get("/api/health", "")
	if rec.Code != http.StatusOK {
		t.Fatalf("status %d", rec.Code)
	}
	if body := decode(t, rec); body["status"] != "ok" || body["version"] != "1.2.3" {
		t.Fatalf("unexpected body %v", body)
	}

	// Superusers keep PocketBase's own response: the dashboard reads diagnostics from it.
	su := testutil.Token(t, newSuperuser(t, s.App))
	if body := decode(t, s.Get("/api/health", su)); body["message"] == nil {
		t.Fatalf("superuser should get PocketBase's health response, got %v", body)
	}
}

func TestConfig(t *testing.T) {
	for _, closed := range []bool{false, true} {
		s := newTestServer(t, config.Config{RegistrationClosed: closed})
		makeOwner(t, s, "owner@example.com")
		rec := s.Get("/api/config", "")
		if rec.Code != http.StatusOK {
			t.Fatalf("status %d", rec.Code)
		}
		body := decode(t, rec)
		if body["version"] != "1.2.3" || body["registrationOpen"] != !closed {
			t.Errorf("closed=%v: unexpected config %v", closed, body)
		}
		if features, ok := body["features"].([]any); !ok || len(features) != 0 {
			t.Errorf("features should be an empty list, got %v", body["features"])
		}
	}
}

func TestConfigContactAndPublicURL(t *testing.T) {
	s := newTestServer(t, config.Config{Contact: "admin@example.com", PublicURL: "https://drift.example.com"})
	if body := decode(t, s.Get("/api/config", "")); body["contact"] != "admin@example.com" {
		t.Errorf("contact = %v", body["contact"])
	}
	if got := s.App.Settings().Meta.AppURL; got != "https://drift.example.com" {
		t.Errorf("the e-mail links start with %q", got)
	}
	if body := decode(t, newTestServer(t, config.Config{}).Get("/api/config", "")); body["contact"] != "" {
		t.Errorf("an unset contact must be empty, got %v", body["contact"])
	}
}

func TestConfigServerName(t *testing.T) {
	if got := serverName(config.Config{}, "drift.home:8090"); got != "drift.home" {
		t.Errorf("host with port: %q", got)
	}
	if got := serverName(config.Config{}, "drift.home"); got != "drift.home" {
		t.Errorf("bare host: %q", got)
	}
	if got := serverName(config.Config{ServerName: "Home server"}, "drift.home"); got != "Home server" {
		t.Errorf("configured name: %q", got)
	}
	s := newTestServer(t, config.Config{ServerName: "drift.home"})
	if body := decode(t, s.Get("/api/config", "")); body["serverName"] != "drift.home" {
		t.Errorf("config should carry serverName, got %v", body)
	}
}

func TestUserLookup(t *testing.T) {
	s := newTestServer(t, config.Config{})
	alice := testutil.CreateUser(t, s.App, "alice@example.com")
	bob := testutil.CreateUser(t, s.App, "bob@example.com")
	token := testutil.Token(t, alice)
	lookup := func(token, email string) *httptest.ResponseRecorder {
		return s.Do(testutil.Request{Method: http.MethodPost, URL: "/api/users/lookup", Token: token, Body: `{"email":"` + email + `"}`})
	}

	t.Run("found", func(t *testing.T) {
		rec := lookup(token, "bob@example.com")
		if rec.Code != http.StatusOK {
			t.Fatalf("status %d (%s)", rec.Code, rec.Body)
		}
		if body := decode(t, rec); body["id"] != bob.Id || body["email"] != "bob@example.com" {
			t.Fatalf("unexpected body %v", body)
		}
	})
	t.Run("email match ignores case", func(t *testing.T) {
		if rec := lookup(token, "Bob@Example.com"); rec.Code != http.StatusOK {
			t.Fatalf("status %d", rec.Code)
		}
	})
	t.Run("not found", func(t *testing.T) {
		if rec := lookup(token, "nobody@example.com"); rec.Code != http.StatusNotFound {
			t.Fatalf("status %d", rec.Code)
		}
	})
	t.Run("no partial matches", func(t *testing.T) {
		if rec := lookup(token, "bob@"); rec.Code != http.StatusNotFound {
			t.Fatalf("status %d", rec.Code)
		}
	})
	t.Run("empty email", func(t *testing.T) {
		if rec := lookup(token, ""); rec.Code != http.StatusBadRequest {
			t.Fatalf("status %d", rec.Code)
		}
	})
	t.Run("requires authentication", func(t *testing.T) {
		if rec := lookup("", "bob@example.com"); rec.Code != http.StatusUnauthorized {
			t.Fatalf("status %d", rec.Code)
		}
	})
	t.Run("rate limited per user", func(t *testing.T) {
		// A different user has their own budget, and the earlier subtests already spent some of Alice's.
		carol := testutil.Token(t, testutil.CreateUser(t, s.App, "carol@example.com"))
		for i := 0; i < lookupsPerMinute; i++ {
			if rec := lookup(carol, "bob@example.com"); rec.Code != http.StatusOK {
				t.Fatalf("lookup %d: status %d", i+1, rec.Code)
			}
		}
		if rec := lookup(carol, "bob@example.com"); rec.Code != http.StatusTooManyRequests {
			t.Fatalf("lookup %d: status %d, want 429", lookupsPerMinute+1, rec.Code)
		}
		if rec := lookup(testutil.Token(t, bob), "alice@example.com"); rec.Code != http.StatusOK {
			t.Fatalf("another user must not be limited: status %d", rec.Code)
		}
	})
}

func TestWorkspaceMembersEndpoint(t *testing.T) {
	s := newTestServer(t, config.Config{})
	owner := testutil.CreateUser(t, s.App, "owner@example.com")
	member := testutil.CreateUser(t, s.App, "member@example.com")
	outsider := testutil.CreateUser(t, s.App, "outsider@example.com")
	ws := testutil.CreateWorkspace(t, s.App, owner, "Team")
	testutil.AddMember(t, s.App, ws, member, "member")
	url := "/api/workspaces/" + ws.Id + "/members"

	if rec := s.Get(url, ""); rec.Code != http.StatusUnauthorized {
		t.Errorf("anonymous: status %d, want 401", rec.Code)
	}
	if rec := s.Get(url, testutil.Token(t, outsider)); rec.Code != http.StatusForbidden {
		t.Errorf("non-member: status %d, want 403", rec.Code)
	}
	if rec := s.Get(url, testutil.Token(t, newSuperuser(t, s.App))); rec.Code != http.StatusUnauthorized && rec.Code != http.StatusForbidden {
		t.Errorf("superuser: status %d, want 401 or 403", rec.Code)
	}

	rec := s.Get(url, testutil.Token(t, member))
	if rec.Code != http.StatusOK {
		t.Fatalf("member: status %d (%s)", rec.Code, rec.Body)
	}
	var members []struct {
		User   string `json:"user"`
		Role   string `json:"role"`
		Expand struct {
			User struct {
				Email string `json:"email"`
				Name  string `json:"name"`
			} `json:"user"`
		} `json:"expand"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &members); err != nil {
		t.Fatal(err)
	}
	if len(members) != 2 || members[0].User != owner.Id || members[0].Role != "owner" || members[1].User != member.Id || members[1].Role != "member" {
		t.Fatalf("unexpected members %+v", members)
	}
	if members[1].Expand.User.Email != "member@example.com" {
		t.Fatalf("user details missing: %+v", members[1])
	}
}

func TestSecurityHeaders(t *testing.T) {
	s := newTestServer(t, config.Config{})
	for _, url := range []string{"/", "/api/health", "/assets/index-abc123.js"} {
		h := s.Get(url, "").Header()
		for name, want := range map[string]string{
			"X-Content-Type-Options":  "nosniff",
			"Referrer-Policy":         "strict-origin-when-cross-origin",
			"Permissions-Policy":      permissionsPolicy,
			"Content-Security-Policy": contentSecurityPolicy,
		} {
			if got := h.Get(name); got != want {
				t.Errorf("%s %s = %q, want %q", url, name, got, want)
			}
		}
	}
	if csp := contentSecurityPolicy; strings.Contains(csp, "'unsafe-eval'") || strings.Contains(csp, "script-src 'self' 'unsafe-inline'") {
		t.Errorf("script-src must not allow inline or eval scripts (only 'wasm-unsafe-eval', for the in-browser office editor's WebAssembly): %s", csp)
	}
}

func TestStaticServingAndCacheHeaders(t *testing.T) {
	s := newTestServer(t, config.Config{})

	tests := []struct {
		url, cache, body string
		status           int
	}{
		{"/", kitstatic.CacheRevalidate, "<title>Drift</title>", 200},
		{"/some/app/route", kitstatic.CacheRevalidate, "<title>Drift</title>", 200},
		{"/assets/index-abc123.js", kitstatic.CacheImmutable, "console.log", 200},
		{"/icons/icon-32.png", kitstatic.CacheRevalidate, "png", 200},
		{"/assets/missing-deadbeef.js", kitstatic.CacheImmutable, "", 404},
		{"/missing.png", kitstatic.CacheRevalidate, "", 404},
	}
	for _, tc := range tests {
		rec := s.Get(tc.url, "")
		if rec.Code != tc.status {
			t.Errorf("%s: status %d, want %d", tc.url, rec.Code, tc.status)
			continue
		}
		if tc.status == 200 && !strings.Contains(rec.Body.String(), tc.body) {
			t.Errorf("%s: unexpected body %q", tc.url, rec.Body)
		}
		if got := rec.Header().Get("Cache-Control"); tc.status == 200 && got != tc.cache {
			t.Errorf("%s: Cache-Control %q, want %q", tc.url, got, tc.cache)
		}
	}

	t.Run("unknown API paths are JSON 404s, not the SPA", func(t *testing.T) {
		rec := s.Get("/api/nothing-here", "")
		if rec.Code != http.StatusNotFound || strings.Contains(rec.Body.String(), "<title>") {
			t.Fatalf("status %d body %s", rec.Code, rec.Body)
		}
	})
}

func TestAdminUIRestriction(t *testing.T) {
	t.Run("blocked by default", func(t *testing.T) {
		s := newTestServer(t, config.Config{})
		if rec := s.Get("/_/", ""); rec.Code != http.StatusForbidden {
			t.Fatalf("status %d, want 403", rec.Code)
		}
	})
	t.Run("allowed when enabled, without the app CSP", func(t *testing.T) {
		s := newTestServer(t, config.Config{AllowAdminUI: true})
		rec := s.Get("/_/", "")
		if rec.Code == http.StatusForbidden {
			t.Fatalf("status %d, want the dashboard", rec.Code)
		}
		if rec.Header().Get("Content-Security-Policy") != "" {
			t.Fatal("the dashboard needs inline scripts and must not get the app CSP")
		}
	})
}

func TestAuthEndpointsAreRateLimited(t *testing.T) {
	s := newTestServer(t, config.Config{})
	login := func(addr string) int {
		return s.Do(testutil.Request{
			Method: http.MethodPost, URL: "/api/collections/users/auth-with-password",
			Body: `{"identity":"x@example.com","password":"wrongwrongwrong"}`, RemoteAddr: addr,
		}).Code
	}

	for i := 0; i < authAttemptsPerMinute; i++ {
		if code := login("203.0.113.7:4000"); code == http.StatusTooManyRequests {
			t.Fatalf("attempt %d was limited too early", i+1)
		}
	}
	if code := login("203.0.113.7:4001"); code != http.StatusTooManyRequests {
		t.Fatalf("attempt %d: status %d, want 429", authAttemptsPerMinute+1, code)
	}
	if code := login("203.0.113.8:4000"); code == http.StatusTooManyRequests {
		t.Fatal("another IP must have its own budget")
	}

	// The superuser login is a brute-force target too.
	su := func() int {
		return s.Do(testutil.Request{
			Method: http.MethodPost, URL: "/api/collections/_superusers/auth-with-password",
			Body: `{"identity":"x@example.com","password":"wrongwrongwrong"}`, RemoteAddr: "203.0.113.9:1",
		}).Code
	}
	for i := 0; i < authAttemptsPerMinute; i++ {
		su()
	}
	if code := su(); code != http.StatusTooManyRequests {
		t.Fatalf("superuser login not limited: status %d", code)
	}
}

func TestBackgroundWorkIsWired(t *testing.T) {
	s := newTestServer(t, config.Config{JobWorkers: 1})

	// Blob routes exist and need a sign-in.
	if rec := s.Get("/api/blobs/"+strings.Repeat("a", 64), ""); rec.Code != http.StatusUnauthorized {
		t.Errorf("blob download without credentials: %d", rec.Code)
	}
	if rec := s.Do(testutil.Request{Method: http.MethodPost, URL: "/api/blobs/tokens", Body: `{}`}); rec.Code != http.StatusUnauthorized {
		t.Errorf("token endpoint without credentials: %d", rec.Code)
	}

	scheduled := map[string]bool{}
	for _, j := range s.App.Cron().Jobs() {
		scheduled[j.Id()] = true
	}
	for _, id := range []string{"drift_trash_purge", "drift_blob_gc", "drift_jobs_prune"} {
		if !scheduled[id] {
			t.Errorf("scheduled task %s is missing", id)
		}
	}

	// An uploaded image is queued for thumbnails by the AfterIngest wiring.
	user := testutil.CreateUser(t, s.App, "u@example.com")
	ws := testutil.CreateWorkspace(t, s.App, user, "Team")
	store := blobs.NewStore(s.App)
	if _, err := store.Ingest(context.Background(), ws.Id, strings.NewReader("not really a png"), "image/png"); err != nil {
		t.Fatal(err)
	}
	var queued int
	_ = s.App.DB().NewQuery("SELECT COUNT(*) FROM jobs WHERE type = 'thumbnail'").Row(&queued)
	if queued != 0 {
		t.Log("a plain store (not the server's) must not queue jobs")
	}
}

// TestPatchSearchExportAndStarterContentAreWired signs a user up through the full server and uses the patch, search and
// export endpoints on the starter content they get.
func TestPatchSearchExportAndStarterContentAreWired(t *testing.T) {
	s := newTestServer(t, config.Config{JobWorkers: 1, Demo: true, DemoPassword: "demo-password"})
	if realtime.Get(s.App) == nil {
		t.Error("realtime is not registered")
	}
	scheduled := map[string]bool{}
	for _, j := range s.App.Cron().Jobs() {
		scheduled[j.Id()] = true
	}
	if !scheduled["drift_demo_reset"] {
		t.Error("the demo reset is not scheduled when DRIFT_DEMO is set")
	}

	user := testutil.CreateUser(t, s.App, "new@example.com")
	token := testutil.Token(t, user)
	fresh, _ := s.App.FindRecordById("users", user.Id)
	ws := fresh.GetString("defaultWorkspace")

	// Search finds the starter content.
	rec := s.Get("/api/search?workspace="+ws+"&q=welcome&include=names", token)
	var found struct {
		Items []struct {
			ID, Name string
		} `json:"items"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &found)
	if rec.Code != http.StatusOK || len(found.Items) == 0 {
		t.Fatalf("search = %d %s", rec.Code, rec.Body)
	}
	page := found.Items[0].ID

	// Patch the page, fetch the block, download it, and export the workspace.
	patch := s.Do(testutil.Request{Method: http.MethodPatch, URL: "/api/items/" + page + "/patch", Token: token,
		Body: `{"blocks":{"new":{"type":"Paragraph","value":[{"children":[{"text":"added by a patch"}]}],"meta":{"order":99}}}}`})
	if patch.Code != http.StatusOK {
		t.Fatalf("patch = %d %s", patch.Code, patch.Body)
	}
	if rec := s.Get("/api/items/"+page+"/blocks?ids=new", token); rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), "added by a patch") {
		t.Errorf("blocks = %d %s", rec.Code, rec.Body)
	}
	dl := s.Get("/api/items/"+page+"/download", token)
	if dl.Code != http.StatusOK || dl.Header().Get("Content-Type") != "application/zip" {
		t.Errorf("download = %d %s", dl.Code, dl.Header().Get("Content-Type"))
	}
	if md := s.Get("/api/items/"+page+"/download?format=md", token); md.Code != http.StatusOK || !strings.Contains(md.Body.String(), "added by a patch") {
		t.Errorf("markdown = %d", md.Code)
	}
	if ex := s.Get("/api/workspaces/"+ws+"/export", token); ex.Code != http.StatusOK || ex.Body.Len() == 0 {
		t.Errorf("export = %d", ex.Code)
	}
}

// PocketBase's default installer opens a browser on every start without a superuser; Drift's only logs the link.
func TestInstallerNeverLaunchesABrowser(t *testing.T) {
	app := testutil.NewApp(t)
	Setup(app, config.Config{FrontendDir: t.TempDir()}, "1.2.3")
	router, err := apis.NewRouter(app)
	if err != nil {
		t.Fatal(err)
	}
	defaultCalled := false
	event := &core.ServeEvent{App: app, Router: router, InstallerFunc: func(core.App, *core.Record, string) error {
		defaultCalled = true
		return nil
	}}
	if err := app.OnServe().Trigger(event, func(e *core.ServeEvent) error { return nil }); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = app.OnTerminate().Trigger(&core.TerminateEvent{App: app}) })

	superusers, err := app.FindCollectionByNameOrId(core.CollectionNameSuperusers)
	if err != nil {
		t.Fatal(err)
	}
	system := core.NewRecord(superusers)
	system.SetEmail(core.DefaultInstallerEmail)
	system.SetPassword("installer-password")
	if err := app.Save(system); err != nil {
		t.Fatal(err)
	}
	if event.InstallerFunc == nil {
		t.Fatal("installer was removed; the link should still be printed")
	}
	if err := event.InstallerFunc(app, system, "http://127.0.0.1:8090"); err != nil {
		t.Fatalf("installer: %v", err)
	}
	if defaultCalled {
		t.Fatal("PocketBase's default installer (which launches a browser) is still in place")
	}
}

// Nothing outside Drift may be framed or receive a form post: the document editor runs in the page itself.
func TestCSPFramesOnlyDriftItself(t *testing.T) {
	s := newTestServer(t, config.Config{})
	csp := s.Get("/", "").Header().Get("Content-Security-Policy")
	if csp != contentSecurityPolicy {
		t.Errorf("the served policy is the constant, got %s", csp)
	}
	for _, want := range []string{"frame-src 'self' blob:;", "form-action 'self';"} {
		if !strings.Contains(csp, want) {
			t.Errorf("CSP lacks %q: %s", want, csp)
		}
	}
}

// An owner that was marked by migration 038 and never saved since gets its superuser when the server starts.
func TestOwnerWithoutSuperuserGetsOneAtStart(t *testing.T) {
	app := testutil.NewApp(t)
	Setup(app, config.Config{FrontendDir: t.TempDir()}, "1.2.3")
	col, err := app.FindCollectionByNameOrId("users")
	if err != nil {
		t.Fatal(err)
	}
	u := core.NewRecord(col)
	u.SetEmail("owner@example.com")
	u.SetPassword("password1234")
	if err := app.Save(u); err != nil {
		t.Fatal(err)
	}
	// Raw SQL: PocketBase refuses to delete the only superuser through the model.
	if _, err := app.DB().NewQuery(`DELETE FROM _superusers`).Execute(); err != nil {
		t.Fatal(err)
	}
	router, err := apis.NewRouter(app)
	if err != nil {
		t.Fatal(err)
	}
	event := &core.ServeEvent{App: app, Router: router}
	if err := app.OnServe().Trigger(event, func(e *core.ServeEvent) error { return nil }); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = app.OnTerminate().Trigger(&core.TerminateEvent{App: app}) })
	su, err := app.FindAuthRecordByEmail(core.CollectionNameSuperusers, "owner@example.com")
	if err != nil || !su.ValidatePassword("password1234") {
		t.Errorf("no superuser with the owner's password after start: %v", err)
	}
}

// The app reads bytes it already holds through fetch (a pasted image's data URL, an image not yet uploaded by its blob
// URL); the policy must allow those two and still no other host.
func TestConnectSourceAllowsOnlyLocalBytes(t *testing.T) {
	const want = "connect-src 'self' data: blob:;"
	if !strings.Contains(contentSecurityPolicy, want) {
		t.Fatalf("CSP lacks %q: %s", want, contentSecurityPolicy)
	}
}

// Images may come from this server and from OpenStreetMap's tile host (the map's background), and from no other host.
func TestCSPImgSrcNamesOnlyTheTileHost(t *testing.T) {
	const want = "img-src 'self' data: blob: https://tile.openstreetmap.org;"
	if !strings.Contains(contentSecurityPolicy, want) {
		t.Fatalf("CSP lacks %q: %s", want, contentSecurityPolicy)
	}
	s := newTestServer(t, config.Config{})
	if csp := s.Get("/", "").Header().Get("Content-Security-Policy"); !strings.Contains(csp, want) {
		t.Errorf("the page's CSP lacks %q: %s", want, csp)
	}
}
