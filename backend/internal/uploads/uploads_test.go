// @file uploads_test.go
// @description Tests the upload endpoints over HTTP: tus completion and counters, versions, conflicts, the batch endpoint, quota, native packages, Excalidraw, folder ensure, and access.
package uploads_test

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tests"

	"drift/internal/blobs"
	"drift/internal/items"
	"drift/internal/testutil"
	"drift/internal/uploads"
	"drift/internal/workspaces"
)

type env struct {
	t        *testing.T
	s        *testutil.Server
	svc      *uploads.Service
	member   string
	outsider string
	ws       *core.Record
}

func newEnv(t *testing.T, quota int64) *env {
	t.Helper()
	e := &env{t: t}
	e.s = testutil.NewServer(t, func(app *tests.TestApp) {
		workspaces.RegisterHooks(app)
		items.RegisterHooks(app)
		e.svc = &uploads.Service{App: app, Store: blobs.NewStore(app), DefaultQuota: quota}
		app.OnServe().BindFunc(func(se *core.ServeEvent) error {
			srv, err := uploads.New(e.svc)
			if err != nil {
				return err
			}
			srv.RegisterRoutes(se.Router)
			return se.Next()
		})
	})
	member := testutil.CreateUser(t, e.s.App, "member@example.com")
	outsider := testutil.CreateUser(t, e.s.App, "outsider@example.com")
	testutil.CreateWorkspace(t, e.s.App, outsider, "Elsewhere")
	e.ws = testutil.CreateWorkspace(t, e.s.App, member, "Team")
	e.member, e.outsider = testutil.Token(t, member), testutil.Token(t, outsider)
	return e
}

// tus runs the protocol for one small file in two requests and returns the creation and the final responses.
func (e *env) tus(token string, meta map[string]string, data []byte) (create, finish *httptest.ResponseRecorder) {
	e.t.Helper()
	var pairs []string
	for k, v := range meta {
		pairs = append(pairs, k+" "+base64.StdEncoding.EncodeToString([]byte(v)))
	}
	tusHeaders := map[string]string{"Tus-Resumable": "1.0.0"}
	create = e.s.Do(testutil.Request{Method: http.MethodPost, URL: uploads.BasePath, Token: token, ContentType: "application/offset+octet-stream",
		Headers: merge(tusHeaders, map[string]string{"Upload-Length": fmt.Sprint(len(data)), "Upload-Metadata": strings.Join(pairs, ",")})})
	if create.Code != http.StatusCreated {
		return create, nil
	}
	location := create.Header().Get("Location")
	if !strings.HasPrefix(location, uploads.BasePath) {
		e.t.Fatalf("Location %q should be relative to the origin", location)
	}
	finish = e.s.Do(testutil.Request{Method: http.MethodPatch, URL: location, Token: token, Body: string(data), ContentType: "application/offset+octet-stream",
		Headers: merge(tusHeaders, map[string]string{"Upload-Offset": "0"})})
	return create, finish
}

func merge(a, b map[string]string) map[string]string {
	out := map[string]string{}
	for k, v := range a {
		out[k] = v
	}
	for k, v := range b {
		out[k] = v
	}
	return out
}

func (e *env) meta(name, parent, conflict string) map[string]string {
	return map[string]string{"workspace": e.ws.Id, "parent": parent, "name": name, "conflict": conflict}
}

func (e *env) upload(name, parent, conflict, content string) *httptest.ResponseRecorder {
	e.t.Helper()
	create, finish := e.tus(e.member, e.meta(name, parent, conflict), []byte(content))
	if finish == nil {
		e.t.Fatalf("create %s: %d %s", name, create.Code, create.Body.String())
	}
	return finish
}

type itemRow struct {
	ID, Type, Name, Mime, Current string
	Size, Lazy, Native            int64
	Meta                          string
}

func (e *env) item(id string) itemRow {
	e.t.Helper()
	var r struct {
		ID      string `db:"id"`
		Type    string `db:"type"`
		Name    string `db:"name"`
		Mime    string `db:"mime"`
		Current string `db:"currentVersion"`
		Size    int64  `db:"size"`
		Lazy    int64  `db:"lazyCount"`
		Native  int64  `db:"nativeCount"`
		Meta    string `db:"meta"`
	}
	if err := e.s.App.DB().NewQuery("SELECT id, type, name, mime, currentVersion, size, lazyCount, nativeCount, COALESCE(meta, '') AS meta FROM items WHERE id = {:id}").
		Bind(dbx.Params{"id": id}).One(&r); err != nil {
		e.t.Fatalf("load item %s: %v", id, err)
	}
	return itemRow{r.ID, r.Type, r.Name, r.Mime, r.Current, r.Size, r.Lazy, r.Native, r.Meta}
}

func (e *env) count(query string, params dbx.Params) int {
	e.t.Helper()
	var n int
	if err := e.s.App.DB().NewQuery(query).Bind(params).Row(&n); err != nil {
		e.t.Fatal(err)
	}
	return n
}

func (e *env) folder(name, parent string) string {
	return testutil.CreateItem(e.t, e.s.App, e.ws, parent, name, "folder").Id
}

func TestTusCompletionCreatesAFileWithCounters(t *testing.T) {
	e := newEnv(t, 0)
	outer := e.folder("Outer", "")
	inner := e.folder("Inner", outer)

	res := e.upload("notes.txt", inner, "suffix", "hello world")
	if res.Code != http.StatusNoContent {
		t.Fatalf("finish = %d %s", res.Code, res.Body.String())
	}
	id := res.Header().Get(uploads.HeaderItem)
	if res.Header().Get(uploads.HeaderStatus) != "created" || id == "" {
		t.Fatalf("headers = %v", res.Header())
	}

	f := e.item(id)
	if f.Type != "file" || f.Name != "notes.txt" || f.Size != 11 || !strings.HasPrefix(f.Mime, "text/plain") || f.Current == "" {
		t.Errorf("file = %+v", f)
	}
	if got := e.item(inner); got.Size != 11 || got.Lazy != 1 {
		t.Errorf("inner counters = size %d lazy %d, want 11 and 1", got.Size, got.Lazy)
	}
	if got := e.item(outer); got.Size != 11 {
		t.Errorf("outer size = %d, want 11", got.Size)
	}
	var used int64
	_ = e.s.App.DB().NewQuery("SELECT storageUsed FROM workspaces WHERE id = {:id}").Bind(dbx.Params{"id": e.ws.Id}).Row(&used)
	if used != 11 {
		t.Errorf("storageUsed = %d, want 11", used)
	}
	if n := e.count("SELECT refCount FROM blobs WHERE workspace = {:ws}", dbx.Params{"ws": e.ws.Id}); n != 1 {
		t.Errorf("refCount = %d, want 1", n)
	}
	entries, _ := os.ReadDir(filepath.Join(e.s.App.DataDir(), "tmp", "tus"))
	if len(entries) != 0 {
		t.Errorf("staged files left behind: %d", len(entries))
	}
}

func TestMimeFollowsContentThenExtension(t *testing.T) {
	e := newEnv(t, 0)
	png := "\x89PNG\r\n\x1a\n" + strings.Repeat("\x00", 32)
	pic := e.upload("not-really.txt", "", "suffix", png).Header().Get(uploads.HeaderItem)
	md := e.upload("readme.md", "", "suffix", "# Title\n").Header().Get(uploads.HeaderItem)
	if got := e.item(pic).Mime; got != "image/png" {
		t.Errorf("sniffed mime = %q, want image/png", got)
	}
	if got := e.item(md).Mime; got != "text/markdown" {
		t.Errorf("extension mime = %q, want text/markdown", got)
	}
}

func TestConflictModes(t *testing.T) {
	e := newEnv(t, 0)
	folder := e.folder("Docs", "")
	first := e.upload("report.txt", folder, "suffix", "one").Header().Get(uploads.HeaderItem)

	both := e.upload("report.txt", folder, "suffix", "two")
	second := both.Header().Get(uploads.HeaderItem)
	if second == first || e.item(second).Name != "report (2).txt" || both.Header().Get(uploads.HeaderName) != url.PathEscape("report (2).txt") {
		t.Errorf("keep both gave %q (%s)", e.item(second).Name, both.Header().Get(uploads.HeaderName))
	}

	skipped := e.upload("report.txt", folder, "skip", "three")
	if skipped.Code != http.StatusNoContent || skipped.Header().Get(uploads.HeaderStatus) != "skipped" {
		t.Fatalf("skip = %d %v", skipped.Code, skipped.Header())
	}
	if n := e.count("SELECT COUNT(*) FROM items WHERE parent = {:p} AND deleted = ''", dbx.Params{"p": folder}); n != 2 {
		t.Errorf("after skip the folder has %d items, want 2", n)
	}

	replaced := e.upload("report.txt", folder, "replace", "twelve bytes")
	if replaced.Header().Get(uploads.HeaderStatus) != "replaced" || replaced.Header().Get(uploads.HeaderItem) != first {
		t.Fatalf("replace = %v", replaced.Header())
	}
	if n := e.count("SELECT COUNT(*) FROM file_versions WHERE item = {:i}", dbx.Params{"i": first}); n != 2 {
		t.Errorf("versions = %d, want 2", n)
	}
	got := e.item(first)
	if got.Size != 12 {
		t.Errorf("size after replace = %d, want 12", got.Size)
	}
	// Folder size: the replaced file (12) plus the "(2)" copy (3).
	if sz := e.item(folder).Size; sz != 15 {
		t.Errorf("folder size = %d, want 15", sz)
	}
	// The first blob lost the current reference but keeps the version's.
	if n := e.count("SELECT COUNT(*) FROM blobs WHERE refCount = 0 AND workspace = {:ws}", dbx.Params{"ws": e.ws.Id}); n != 0 {
		t.Errorf("%d blobs are unreferenced; old versions keep theirs", n)
	}
}

func TestQuotaRejectsBeforeBytesAreSent(t *testing.T) {
	e := newEnv(t, 10)
	create, _ := e.tus(e.member, e.meta("big.bin", "", "suffix"), []byte(strings.Repeat("x", 11)))
	if create.Code != http.StatusRequestEntityTooLarge || !strings.Contains(create.Body.String(), "Not enough storage") {
		t.Fatalf("create = %d %s, want 413 with a message", create.Code, create.Body.String())
	}
	if res := e.upload("fits.bin", "", "suffix", "0123456789"); res.Code != http.StatusNoContent {
		t.Fatalf("exactly at the quota = %d %s", res.Code, res.Body.String())
	}
	if create, _ := e.tus(e.member, e.meta("more.bin", "", "suffix"), []byte("x")); create.Code != http.StatusRequestEntityTooLarge {
		t.Errorf("past the quota = %d, want 413", create.Code)
	}

	// The workspace's own limit overrides the default.
	if _, err := e.s.App.DB().NewQuery("UPDATE workspaces SET quotaBytes = 1000 WHERE id = {:id}").Bind(dbx.Params{"id": e.ws.Id}).Execute(); err != nil {
		t.Fatal(err)
	}
	if create, _ := e.tus(e.member, e.meta("more.bin", "", "suffix"), []byte("x")); create.Code != http.StatusCreated {
		t.Errorf("with a 1000-byte override = %d, want 201", create.Code)
	}
}

func TestTusAccess(t *testing.T) {
	e := newEnv(t, 0)
	if create, _ := e.tus("", e.meta("a.txt", "", "suffix"), []byte("x")); create.Code != http.StatusUnauthorized && create.Code != http.StatusForbidden {
		t.Errorf("anonymous = %d, want 401", create.Code)
	}
	if create, _ := e.tus(e.outsider, e.meta("a.txt", "", "suffix"), []byte("x")); create.Code != http.StatusForbidden {
		t.Errorf("outsider = %d, want 403", create.Code)
	}
	if create, _ := e.tus(e.member, e.meta("a.txt", "nope", "suffix"), []byte("x")); create.Code != http.StatusNotFound {
		t.Errorf("missing folder = %d, want 404", create.Code)
	}
	if create, _ := e.tus(e.member, e.meta("a.txt", "", "overwrite"), []byte("x")); create.Code != http.StatusBadRequest {
		t.Errorf("bad conflict mode = %d, want 400", create.Code)
	}
}

// multipartBody builds a batch request. fields come first, as the endpoint requires.
func (e *env) batch(token string, fields map[string]string, files map[string]string, order []string) *httptest.ResponseRecorder {
	e.t.Helper()
	var buf bytes.Buffer
	w := multipart.NewWriter(&buf)
	for _, k := range []string{"workspace", "parent", "conflict", "ifVersion"} {
		if v, ok := fields[k]; ok {
			_ = w.WriteField(k, v)
		}
	}
	for _, name := range order {
		part, _ := w.CreateFormFile("files", name)
		_, _ = part.Write([]byte(files[name]))
	}
	_ = w.Close()
	return e.s.Do(testutil.Request{Method: http.MethodPost, URL: "/api/uploads/batch", Token: token, Body: buf.String(), ContentType: w.FormDataContentType()})
}

func decodeResults(t *testing.T, rec *httptest.ResponseRecorder) []uploads.Result {
	t.Helper()
	var out struct {
		Results []uploads.Result `json:"results"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
		t.Fatalf("decode %q: %v", rec.Body.String(), err)
	}
	return out.Results
}

func TestBatchHandlesMixedResults(t *testing.T) {
	e := newEnv(t, 0)
	e.upload("exists.txt", "", "suffix", "old")
	tooLong := strings.Repeat("n", 300) + ".txt"
	files := map[string]string{"a.txt": "aaa", "exists.txt": "new", tooLong: "x", "b.md": "# b"}
	rec := e.batch(e.member, map[string]string{"workspace": e.ws.Id, "parent": "", "conflict": "skip"}, files, []string{"a.txt", "exists.txt", tooLong, "b.md"})
	if rec.Code != http.StatusOK {
		t.Fatalf("batch = %d %s", rec.Code, rec.Body.String())
	}
	got := decodeResults(t, rec)
	want := []uploads.Status{uploads.Created, uploads.Skipped, uploads.Failed, uploads.Created}
	if len(got) != len(want) {
		t.Fatalf("results = %+v", got)
	}
	for i, r := range got {
		if r.Status != want[i] {
			t.Errorf("result %d (%s) = %s, want %s", i, r.Name, r.Status, want[i])
		}
	}
	if got[2].Code != http.StatusBadRequest || got[2].Error == "" {
		t.Errorf("the failure should carry a 400 and a message: %+v", got[2])
	}
	if got := e.count("SELECT COUNT(*) FROM items WHERE workspace = {:ws} AND type = 'file'", dbx.Params{"ws": e.ws.Id}); got != 3 {
		t.Errorf("files = %d, want 3 (exists.txt, a.txt, b.md)", got)
	}
}

func TestBatchLimitsAndAccess(t *testing.T) {
	e := newEnv(t, 0)
	if rec := e.batch(e.outsider, map[string]string{"workspace": e.ws.Id}, map[string]string{"a": "x"}, []string{"a"}); rec.Code != http.StatusForbidden {
		t.Errorf("outsider = %d, want 403", rec.Code)
	}

	files, order := map[string]string{}, []string{}
	for i := 0; i < uploads.MaxBatchFiles+2; i++ {
		name := fmt.Sprintf("f%02d.txt", i)
		files[name], order = "x", append(order, name)
	}
	results := decodeResults(t, e.batch(e.member, map[string]string{"workspace": e.ws.Id}, files, order))
	created, refused := 0, 0
	for _, r := range results {
		switch r.Status {
		case uploads.Created:
			created++
		case uploads.Failed:
			refused++
		}
	}
	if created != uploads.MaxBatchFiles || refused != 2 {
		t.Errorf("created %d refused %d, want %d and 2", created, refused, uploads.MaxBatchFiles)
	}

	big := map[string]string{"big.bin": strings.Repeat("x", uploads.MaxBatchBytes+10)}
	if rec := e.batch(e.member, map[string]string{"workspace": e.ws.Id}, big, []string{"big.bin"}); rec.Code != http.StatusRequestEntityTooLarge {
		t.Errorf("oversized batch = %d, want 413", rec.Code)
	}
}

func TestBatchQuota(t *testing.T) {
	e := newEnv(t, 5)
	rec := e.batch(e.member, map[string]string{"workspace": e.ws.Id}, map[string]string{"ok.txt": "1234", "no.txt": "12"}, []string{"ok.txt", "no.txt"})
	got := decodeResults(t, rec)
	if got[0].Status != uploads.Created || got[1].Status != uploads.Failed || got[1].Code != http.StatusRequestEntityTooLarge {
		t.Errorf("results = %+v", got)
	}
}

const pageJSON = `{"format":"drift/page","version":1,"meta":{"icon":"star"},"doc":{"b1":{"type":"Paragraph","value":[{"children":[{"text":"Hello"}]}],"meta":{"order":0}}}}`

func TestNativePackageUploadCreatesANativeItem(t *testing.T) {
	e := newEnv(t, 0)
	res := e.upload("Plan.dpage", "", "suffix", pageJSON)
	id := res.Header().Get(uploads.HeaderItem)
	if res.Header().Get(uploads.HeaderType) != "page" {
		t.Fatalf("headers = %v", res.Header())
	}
	page := e.item(id)
	if page.Type != "page" || page.Name != "Plan.dpage" || page.Current != "" || page.Size == 0 {
		t.Errorf("page = %+v", page)
	}
	var icon, text string
	_ = e.s.App.DB().NewQuery("SELECT icon, docText FROM items WHERE id = {:id}").Bind(dbx.Params{"id": id}).Row(&icon, &text)
	if icon != "star" || !strings.Contains(text, "Hello") {
		t.Errorf("icon %q, text %q: meta and derived fields should be restored", icon, text)
	}
}

func TestTasksPackageRestoresTaskRows(t *testing.T) {
	e := newEnv(t, 0)
	body := `{"format":"drift/tasks","version":1,"meta":{},"doc":{"sections":[],"viewSettings":{},"tasks":[{"title":"One","priority":"High"},{"title":"Two","completed":true}]}}`
	id := e.upload("Todo.dtasks", "", "suffix", body).Header().Get(uploads.HeaderItem)
	if e.item(id).Type != "tasks" {
		t.Fatalf("item = %+v", e.item(id))
	}
	if n := e.count("SELECT COUNT(*) FROM tasks WHERE list = {:l}", dbx.Params{"l": id}); n != 2 {
		t.Errorf("tasks = %d, want 2", n)
	}
	var doc string
	_ = e.s.App.DB().NewQuery("SELECT doc FROM items WHERE id = {:id}").Bind(dbx.Params{"id": id}).Row(&doc)
	if strings.Contains(doc, `"tasks"`) {
		t.Errorf("task rows should not also stay in the stored document: %s", doc)
	}

	// Replacing swaps the task rows.
	body = `{"format":"drift/tasks","version":1,"meta":{},"doc":{"sections":[],"viewSettings":{},"tasks":[{"title":"Only"}]}}`
	res := e.upload("Todo.dtasks", "", "replace", body)
	if res.Header().Get(uploads.HeaderStatus) != "replaced" {
		t.Fatalf("replace = %v", res.Header())
	}
	if n := e.count("SELECT COUNT(*) FROM tasks WHERE list = {:l}", dbx.Params{"l": id}); n != 1 {
		t.Errorf("tasks after replace = %d, want 1", n)
	}
}

func TestBasePackageRestoresRowsAndReplaceSwapsThem(t *testing.T) {
	e := newEnv(t, 0)
	doc := `{"version":1,"primaryField":"f_a","fieldOrder":["f_a"],"fields":{"f_a":{"id":"f_a","name":"A","type":"text"}},"views":{},"viewOrder":[]}`
	body := `{"format":"drift/base","version":1,"meta":{},"doc":` + doc + `,"rows":[{"data":{"f_a":"one"}},{"data":{"f_a":"two"}},{"data":{"f_a":"three"}}]}`
	res := e.upload("Table.dbase", "", "suffix", body)
	id := res.Header().Get(uploads.HeaderItem)
	if res.Header().Get(uploads.HeaderType) != "base" || e.item(id).Type != "base" {
		t.Fatalf("headers = %v", res.Header())
	}
	count := func() int {
		return e.count("SELECT COUNT(*) FROM base_rows WHERE base = {:b} AND deleted = ''", dbx.Params{"b": id})
	}
	if count() != 3 {
		t.Fatalf("rows = %d, want 3", count())
	}
	var meta string
	_ = e.s.App.DB().NewQuery("SELECT meta FROM items WHERE id = {:id}").Bind(dbx.Params{"id": id}).Row(&meta)
	if !strings.Contains(meta, `"rowCount":3`) {
		t.Errorf("meta = %s", meta)
	}

	body = `{"format":"drift/base","version":1,"meta":{},"doc":` + doc + `,"rows":[{"data":{"f_a":"only"}}]}`
	if res = e.upload("Table.dbase", "", "replace", body); res.Header().Get(uploads.HeaderStatus) != "replaced" {
		t.Fatalf("replace = %v", res.Header())
	}
	if count() != 1 {
		t.Errorf("rows after replace = %d, want 1", count())
	}
	_ = e.s.App.DB().NewQuery("SELECT meta FROM items WHERE id = {:id}").Bind(dbx.Params{"id": id}).Row(&meta)
	if !strings.Contains(meta, `"rowCount":1`) {
		t.Errorf("meta after replace = %s", meta)
	}
}

func TestInvalidPackageBecomesAPlainFileWithAWarning(t *testing.T) {
	e := newEnv(t, 0)
	res := e.upload("Broken.dpage", "", "suffix", "this is not a package")
	if res.Code != http.StatusNoContent || res.Header().Get(uploads.HeaderWarning) == "" || res.Header().Get(uploads.HeaderType) != "file" {
		t.Fatalf("finish = %d %v", res.Code, res.Header())
	}
	f := e.item(res.Header().Get(uploads.HeaderItem))
	if f.Type != "file" || f.Name != "Broken.dpage" || !strings.Contains(f.Meta, "warning") || f.Current == "" {
		t.Errorf("file = %+v", f)
	}
}

func TestExcalidrawUploadCreatesAWhiteboard(t *testing.T) {
	e := newEnv(t, 0)
	scene := `{"type":"excalidraw","version":2,"elements":[{"id":"a","type":"rectangle","x":1,"y":2}],"appState":{},"files":{}}`
	res := e.upload("Sketch.excalidraw", "", "suffix", scene)
	if res.Header().Get(uploads.HeaderType) != "whiteboard" {
		t.Fatalf("headers = %v", res.Header())
	}
	b := e.item(res.Header().Get(uploads.HeaderItem))
	if b.Type != "whiteboard" || b.Name != "Sketch.dboard" {
		t.Errorf("whiteboard = %+v", b)
	}
}

func (e *env) ensure(token string, parent string, paths ...string) (int, map[string]string) {
	e.t.Helper()
	body, _ := json.Marshal(map[string]any{"workspace": e.ws.Id, "parent": parent, "paths": paths})
	rec := e.s.Do(testutil.Request{Method: http.MethodPost, URL: "/api/folders/ensure", Token: token, Body: string(body)})
	var out struct {
		Folders map[string]string `json:"folders"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &out)
	return rec.Code, out.Folders
}

func TestEnsureCreatesNestedFoldersIdempotently(t *testing.T) {
	e := newEnv(t, 0)
	code, first := e.ensure(e.member, "", "Photos/2024/Trip", "Photos/2024/Beach", "Photos", "Docs")
	if code != http.StatusOK || len(first) != 4 {
		t.Fatalf("ensure = %d %v", code, first)
	}
	if first["Photos/2024/Trip"] == first["Photos/2024/Beach"] || first["Photos"] == "" {
		t.Errorf("ids = %v", first)
	}
	if n := e.count("SELECT COUNT(*) FROM items WHERE workspace = {:ws} AND type = 'folder' AND system = ''", dbx.Params{"ws": e.ws.Id}); n != 5 {
		t.Errorf("folders = %d, want 5 (Photos, 2024, Trip, Beach, Docs)", n)
	}

	// Same paths again, in another case: nothing new, same ids.
	_, second := e.ensure(e.member, "", "photos/2024/trip", "Photos/2024/Beach")
	if second["photos/2024/trip"] != first["Photos/2024/Trip"] || second["Photos/2024/Beach"] != first["Photos/2024/Beach"] {
		t.Errorf("second call = %v, want the first call's ids", second)
	}
	if n := e.count("SELECT COUNT(*) FROM items WHERE workspace = {:ws} AND type = 'folder' AND system = ''", dbx.Params{"ws": e.ws.Id}); n != 5 {
		t.Errorf("folders after the repeat = %d, want 5", n)
	}

	// Below another folder, with the counters of the parents intact.
	_, below := e.ensure(e.member, first["Docs"], "a/b")
	if below["a/b"] == "" || e.item(first["Docs"]).Lazy != 1 {
		t.Errorf("below = %v, Docs lazyCount = %d, want its one lazy child folder", below, e.item(first["Docs"]).Lazy)
	}
}

func TestEnsureRejectsBadInput(t *testing.T) {
	e := newEnv(t, 0)
	if code, _ := e.ensure(e.member, "", "ok", "bad\x01name"); code != http.StatusBadRequest {
		t.Errorf("control character = %d, want 400", code)
	}
	if n := e.count("SELECT COUNT(*) FROM items WHERE name = 'ok' AND workspace = {:ws}", dbx.Params{"ws": e.ws.Id}); n != 0 {
		t.Errorf("a failed ensure must create nothing, found %d", n)
	}
	if code, _ := e.ensure(e.outsider, "", "x"); code != http.StatusForbidden {
		t.Errorf("outsider = %d, want 403", code)
	}
	if code, _ := e.ensure(e.member, "missing", "x"); code != http.StatusNotFound {
		t.Errorf("missing parent = %d, want 404", code)
	}
}

func TestSweepRemovesOnlyStaleStagedFiles(t *testing.T) {
	e := newEnv(t, 0)
	dir := filepath.Join(e.s.App.DataDir(), "tmp", "tus")
	stale, fresh := filepath.Join(dir, "old"), filepath.Join(dir, "new")
	for _, p := range []string{stale, fresh} {
		if err := os.WriteFile(p, []byte("x"), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	old := time.Now().Add(-uploads.StaleAfter - 1)
	if err := os.Chtimes(stale, old, old); err != nil {
		t.Fatal(err)
	}
	n, err := uploads.SweepStale(e.s.App)
	if err != nil || n != 1 {
		t.Fatalf("sweep = %d, %v", n, err)
	}
	if _, err := os.Stat(fresh); err != nil {
		t.Errorf("fresh file removed: %v", err)
	}
}

func TestReplaceAgainstAVersionRefusesAStaleSave(t *testing.T) {
	e := newEnv(t, 0)
	first := e.upload("notes.md", "", "suffix", "one")
	id := first.Header().Get("X-Drift-Item")
	opened := e.item(id).Current

	fields := func(ifVersion string) map[string]string {
		return map[string]string{"workspace": e.ws.Id, "parent": "", "conflict": "replace", "ifVersion": ifVersion}
	}
	saved := decodeResults(t, e.batch(e.member, fields(opened), map[string]string{"notes.md": "two"}, []string{"notes.md"}))
	if saved[0].Status != uploads.Replaced || e.item(id).Current == opened {
		t.Fatalf("a save against the opened version should add a version: %+v", saved[0])
	}

	// Someone saved since: a second save against the same version is refused and stores nothing.
	stale := decodeResults(t, e.batch(e.member, fields(opened), map[string]string{"notes.md": "three"}, []string{"notes.md"}))
	if stale[0].Status != uploads.Failed || stale[0].Code != http.StatusConflict {
		t.Fatalf("stale save = %+v, want a 409", stale[0])
	}
	if n := e.count("SELECT COUNT(*) FROM file_versions WHERE item = {:id}", dbx.Params{"id": id}); n != 2 {
		t.Errorf("versions = %d, want 2", n)
	}
	// Without ifVersion the same upload overwrites ("Overwrite" in the editor), and a version entry is logged.
	over := decodeResults(t, e.batch(e.member, fields(""), map[string]string{"notes.md": "three"}, []string{"notes.md"}))
	if over[0].Status != uploads.Replaced {
		t.Fatalf("overwrite = %+v", over[0])
	}
	if n := e.count("SELECT COUNT(*) FROM activity WHERE workspace = {:ws} AND action = 'versioned'", dbx.Params{"ws": e.ws.Id}); n == 0 {
		t.Errorf("a new version should be logged as versioned activity")
	}
}
