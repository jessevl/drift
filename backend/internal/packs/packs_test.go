// @file packs_test.go
// @description Tests of the pack service and endpoints against a local httptest server (never the network): install with a verified digest, refusal of a wrong digest and of an oversized file, DRIFT_PACKS_URL mirror layout, DRIFT_PACKS_DIR offline copy, a processor and transient files, remove, and owner-only access.
package packs_test

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tests"

	"drift/internal/jobs"
	"drift/internal/packs"
	"drift/internal/testutil"
)

func sum(b []byte) string { h := sha256.Sum256(b); return hex.EncodeToString(h[:]) }

type env struct {
	s     *testutil.Server
	svc   *packs.Service
	mgr   *jobs.Manager
	owner string
	other string
	hits  *[]string
	ts    *httptest.Server
	dir   string
}

// setup serves `files` (path -> bytes) and registers a pack "demo" whose files point at the server.
func setup(t *testing.T, files map[string][]byte, mutate func(*packs.Manifest)) *env {
	t.Helper()
	var mu sync.Mutex
	hits := []string{}
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		hits = append(hits, r.URL.Path)
		mu.Unlock()
		b, ok := files[r.URL.Path]
		if !ok {
			http.NotFound(w, r)
			return
		}
		_, _ = w.Write(b)
	}))
	t.Cleanup(ts.Close)

	e := &env{ts: ts, hits: &hits, dir: t.TempDir()}
	e.s = testutil.NewServer(t, func(app *tests.TestApp) {
		e.mgr = jobs.New(app, 1)
		e.mgr.PollInterval = 20 * time.Millisecond
		e.svc = packs.New(app, filepath.Join(e.dir, "packs"), "", "")
		e.svc.Client = ts.Client()
		m := packs.Manifest{
			Name: "demo", Title: "Demo", Version: "1", Licence: "CC0", Attribution: "Nobody",
			Files: []packs.File{
				{Name: "a.txt", URL: ts.URL + "/a.txt", SHA256: sum(files["/a.txt"]), Size: int64(len(files["/a.txt"]))},
				{Name: "big.bin", URL: ts.URL + "/big.bin", SHA256: sum(files["/big.bin"]), Size: int64(len(files["/big.bin"])), Needs: "languages", Transient: true},
			},
		}
		if mutate != nil {
			mutate(&m)
		}
		if err := e.svc.Register(m, func(_ context.Context, dir string, _ packs.Manifest, o packs.Options) error {
			return os.WriteFile(filepath.Join(dir, "derived.txt"), []byte(strings.Join(o.Languages, ",")), 0o644)
		}); err != nil {
			t.Fatal(err)
		}
		e.svc.RegisterJob(e.mgr)
		app.OnServe().BindFunc(func(se *core.ServeEvent) error {
			e.svc.RegisterRoutes(se.Router)
			return se.Next()
		})
	})
	if err := e.mgr.Start(context.Background()); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(e.mgr.Stop)
	owner := testutil.CreateUser(t, e.s.App, "owner@example.com")
	owner.Set("owner", true)
	if err := e.s.App.Save(owner); err != nil {
		t.Fatal(err)
	}
	e.owner = testutil.Token(t, owner)
	e.other = testutil.Token(t, testutil.CreateUser(t, e.s.App, "other@example.com"))
	return e
}

func (e *env) do(method, url, token, body string) (int, map[string]any) {
	rec := e.s.Do(testutil.Request{Method: method, URL: url, Token: token, Body: body})
	var out map[string]any
	_ = json.Unmarshal(rec.Body.Bytes(), &out)
	return rec.Code, out
}

func (e *env) waitState(t *testing.T, want string) map[string]any {
	t.Helper()
	deadline := time.Now().Add(10 * time.Second)
	for time.Now().Before(deadline) {
		_, body := e.do("GET", "/api/packs", e.owner, "")
		list, _ := body["packs"].([]any)
		if len(list) == 1 {
			p := list[0].(map[string]any)
			if p["state"] == want {
				return p
			}
		}
		time.Sleep(30 * time.Millisecond)
	}
	t.Fatalf("pack never reached %q", want)
	return nil
}

var files = map[string][]byte{"/a.txt": []byte("hello pack"), "/big.bin": []byte("a large source file")}

func TestInstallVerifiesAndInstalls(t *testing.T) {
	e := setup(t, files, nil)
	if code, _ := e.do("POST", "/api/packs/demo/download", e.owner, `{"languages":["de","DE","x1"]}`); code != http.StatusAccepted {
		t.Fatalf("download: %d", code)
	}
	p := e.waitState(t, "installed")
	if p["installedVersion"] != "1" {
		t.Errorf("installed version: %v", p["installedVersion"])
	}
	dir, opts, ok := e.svc.Dir("demo")
	if !ok || len(opts.Languages) != 1 || opts.Languages[0] != "de" {
		t.Fatalf("dir %q opts %+v ok %v", dir, opts, ok)
	}
	for name, want := range map[string]string{"a.txt": "hello pack", "derived.txt": "de"} {
		if b, err := os.ReadFile(filepath.Join(dir, name)); err != nil || string(b) != want {
			t.Errorf("%s = %q (%v)", name, b, err)
		}
	}
	if _, err := os.Stat(filepath.Join(dir, "big.bin")); err == nil {
		t.Error("the transient file was kept")
	}
	// Starting again while installed is allowed (a re-install); remove deletes the files and the row.
	if code, _ := e.do("POST", "/api/packs/demo/remove", e.owner, ""); code != http.StatusOK {
		t.Fatalf("remove: %d", code)
	}
	if _, _, ok := e.svc.Dir("demo"); ok {
		t.Error("still installed after remove")
	}
	if _, err := os.Stat(dir); err == nil {
		t.Error("files survived remove")
	}
}

func TestOptionalFileOnlyWhenAsked(t *testing.T) {
	e := setup(t, files, nil)
	e.do("POST", "/api/packs/demo/download", e.owner, "")
	e.waitState(t, "installed")
	for _, h := range *e.hits {
		if h == "/big.bin" {
			t.Error("the languages file was fetched without languages")
		}
	}
}

func TestWrongDigestFailsForGood(t *testing.T) {
	bad := map[string][]byte{"/a.txt": []byte("tampered"), "/big.bin": files["/big.bin"]}
	e := setup(t, bad, func(m *packs.Manifest) {
		m.Files[0].SHA256 = sum([]byte("the real bytes"))
		m.Files[0].Size = int64(len("tampered"))
	})
	e.do("POST", "/api/packs/demo/download", e.owner, "")
	p := e.waitState(t, "failed")
	if !strings.Contains(p["error"].(string), "SHA-256") {
		t.Errorf("error: %v", p["error"])
	}
	if n := countHits(e, "/a.txt"); n != 1 {
		t.Errorf("a permanent failure was retried: %d requests", n)
	}
	if _, _, ok := e.svc.Dir("demo"); ok {
		t.Error("a pack with a bad file was installed")
	}
	if entries, _ := os.ReadDir(filepath.Join(e.dir, "packs", "demo")); len(entries) != 0 {
		t.Errorf("leftovers: %v", entries)
	}
}

func countHits(e *env, path string) int {
	n := 0
	for _, h := range *e.hits {
		if h == path {
			n++
		}
	}
	return n
}

func TestOversizedFileIsCutOff(t *testing.T) {
	e := setup(t, files, func(m *packs.Manifest) { m.Files[0].Size = 3 })
	e.do("POST", "/api/packs/demo/download", e.owner, "")
	p := e.waitState(t, "failed")
	if !strings.Contains(p["error"].(string), "bytes") {
		t.Errorf("error: %v", p["error"])
	}
}

func TestMirrorBaseURLLayout(t *testing.T) {
	mirror := map[string][]byte{"/a.txt": files["/a.txt"], "/big.bin": files["/big.bin"], "/demo/1/a.txt": files["/a.txt"]}
	e := setup(t, mirror, func(m *packs.Manifest) {
		m.Files[0].URL = "http://127.0.0.1:1/never"
		m.Files = m.Files[:1]
	})
	e.svc.BaseURL = e.ts.URL + "/" // the trailing slash is tolerated
	e.do("POST", "/api/packs/demo/download", e.owner, "")
	e.waitState(t, "installed")
	if countHits(e, "/demo/1/a.txt") != 1 {
		t.Errorf("hits: %v", *e.hits)
	}
}

func TestOfflineDirIsCopiedAndVerified(t *testing.T) {
	e := setup(t, nil, func(m *packs.Manifest) {
		m.Files = []packs.File{{Name: "a.txt", URL: "http://127.0.0.1:1/never", SHA256: sum(files["/a.txt"]), Size: int64(len(files["/a.txt"]))}}
	})
	off := t.TempDir()
	e.svc.OfflineDir = off
	if err := os.MkdirAll(filepath.Join(off, "demo", "1"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(off, "demo", "1", "a.txt"), files["/a.txt"], 0o644); err != nil {
		t.Fatal(err)
	}
	_, body := e.do("GET", "/api/packs", e.owner, "")
	if p := body["packs"].([]any)[0].(map[string]any); p["offlineFiles"] == nil {
		t.Errorf("offline file not listed: %v", p)
	}
	e.do("POST", "/api/packs/demo/download", e.owner, "")
	e.waitState(t, "installed")
	if len(*e.hits) != 0 {
		t.Errorf("the network was used: %v", *e.hits)
	}

	// A corrupted offline file is refused like a bad download.
	e.do("POST", "/api/packs/demo/remove", e.owner, "")
	if err := os.WriteFile(filepath.Join(off, "demo", "1", "a.txt"), []byte("corrupt"), 0o644); err != nil {
		t.Fatal(err)
	}
	e.do("POST", "/api/packs/demo/download", e.owner, "")
	e.waitState(t, "failed")
}

func TestOwnerOnlyAndErrors(t *testing.T) {
	e := setup(t, files, nil)
	for _, c := range []struct{ method, url string }{{"GET", "/api/packs"}, {"POST", "/api/packs/demo/download"}, {"POST", "/api/packs/demo/remove"}} {
		if code, _ := e.do(c.method, c.url, e.other, ""); code != http.StatusForbidden {
			t.Errorf("%s %s as a member: %d", c.method, c.url, code)
		}
		if code, _ := e.do(c.method, c.url, "", ""); code != http.StatusUnauthorized && code != http.StatusForbidden {
			t.Errorf("%s %s anonymous: %d", c.method, c.url, code)
		}
	}
	if code, _ := e.do("POST", "/api/packs/nope/download", e.owner, ""); code != http.StatusNotFound {
		t.Errorf("unknown pack: %d", code)
	}
	if code, _ := e.do("POST", "/api/packs/nope/remove", e.owner, ""); code != http.StatusNotFound {
		t.Errorf("unknown pack remove: %d", code)
	}
}

func TestManifestValidation(t *testing.T) {
	ok := packs.Manifest{Name: "p", Version: "1", Licence: "x", Attribution: "y",
		Files: []packs.File{{Name: "f", URL: "https://example.com/f", SHA256: strings.Repeat("a", 64), Size: 1}}}
	if err := ok.Validate(); err != nil {
		t.Fatal(err)
	}
	for name, mutate := range map[string]func(*packs.Manifest){
		"path in a file name": func(m *packs.Manifest) { m.Files[0].Name = "../x" },
		"no digest":           func(m *packs.Manifest) { m.Files[0].SHA256 = "" },
		"file url":            func(m *packs.Manifest) { m.Files[0].URL = "file:///etc/passwd" },
		"no licence":          func(m *packs.Manifest) { m.Licence = "" },
		"bad name":            func(m *packs.Manifest) { m.Name = "../x" },
	} {
		m := ok
		m.Files = append([]packs.File(nil), ok.Files...)
		mutate(&m)
		if m.Validate() == nil {
			t.Errorf("%s accepted", name)
		}
	}
}

// unpinnedEnv serves a file whose bytes change on every request, like a daily rebuilt upstream dump.
func TestUnpinnedUpstreamFile(t *testing.T) {
	var n int
	var mu sync.Mutex
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		n++
		body := strings.Repeat("row\n", 10+n) // a different size every day
		mu.Unlock()
		if r.URL.Path == "/bad.txt" {
			body = "<html>captive portal</html>" + strings.Repeat(" ", 40)
		}
		if r.URL.Path == "/huge.txt" {
			body = strings.Repeat("x", 500)
		}
		_, _ = w.Write([]byte(body))
	}))
	t.Cleanup(ts.Close)
	try := func(name string) (*packs.Service, map[string]any) {
		e := setup(t, files, func(m *packs.Manifest) {
			m.Files = []packs.File{{Name: name, URL: ts.URL + "/" + name, Unpinned: true, Size: 60, MinSize: 40, MaxSize: 200}}
		})
		e.svc.SetCheck("demo", func(f packs.File, path string) error {
			b, err := os.ReadFile(path)
			if err != nil {
				return err
			}
			if !strings.HasPrefix(string(b), "row\n") {
				return os.ErrInvalid
			}
			return nil
		})
		e.do("POST", "/api/packs/demo/download", e.owner, "")
		return e.svc, e.waitStateEither(t)
	}
	for i := 0; i < 2; i++ { // two "days": different bytes, both install
		svc, p := try("data.txt")
		if p["state"] != "installed" {
			t.Fatalf("day %d: %v %v", i, p["state"], p["error"])
		}
		d, _ := p["digests"].(map[string]any)
		if len(d) != 1 || len(d["data.txt"].(string)) != 64 {
			t.Errorf("digest not recorded: %v", p["digests"])
		}
		if _, _, ok := svc.Dir("demo"); !ok {
			t.Error("not installed")
		}
	}
	if _, p := try("bad.txt"); p["state"] != "failed" || !strings.Contains(p["error"].(string), "failed validation") {
		t.Errorf("content check: %v %v", p["state"], p["error"])
	}
	if _, p := try("huge.txt"); p["state"] != "failed" || !strings.Contains(p["error"].(string), "between") {
		t.Errorf("size range: %v %v", p["state"], p["error"])
	}
}

func (e *env) waitStateEither(t *testing.T) map[string]any {
	t.Helper()
	deadline := time.Now().Add(10 * time.Second)
	for time.Now().Before(deadline) {
		_, body := e.do("GET", "/api/packs", e.owner, "")
		if list, _ := body["packs"].([]any); len(list) == 1 {
			p := list[0].(map[string]any)
			if p["state"] == "installed" || p["state"] == "failed" {
				return p
			}
		}
		time.Sleep(30 * time.Millisecond)
	}
	t.Fatal("pack never finished")
	return nil
}

// The face models pack of older versions is forgotten: its files and row go, and a registered pack cannot be forgotten.
func TestForgetRemovesAnOldPack(t *testing.T) {
	app := testutil.NewApp(t)
	svc := packs.New(app, t.TempDir(), "", "")
	dir := filepath.Join(svc.Root, "faces", "2023mar-2021dec")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	if _, err := app.DB().NewQuery(`INSERT INTO packs (name, state, version) VALUES ('faces', 'installed', '2023mar-2021dec')`).Execute(); err != nil {
		t.Fatal(err)
	}
	if err := svc.Forget("faces"); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(svc.Root, "faces")); !os.IsNotExist(err) {
		t.Fatalf("the files stay: %v", err)
	}
	var n int
	_ = app.DB().NewQuery(`SELECT COUNT(*) FROM packs WHERE name = 'faces'`).Row(&n)
	if n != 0 {
		t.Fatal("the row stays")
	}
	if err := svc.Forget("faces"); err != nil {
		t.Fatalf("forgetting twice: %v", err)
	}
	if err := svc.Forget("../x"); err == nil {
		t.Fatal("a path was accepted")
	}
}
