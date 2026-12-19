// @file linked_test.go
// @description Tests of the linked folders: configuration, the path rule (symlinks that leave the folder are refused), sorted and paged listings, reads and thumbnails, the read-only refusals at the API, who sees a folder, and Copy into Drive resumed after an interruption.
package linked

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	"image/color"
	"image/png"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tests"

	"drift/internal/blobs"
	"drift/internal/items"
	"drift/internal/jobs"
	"drift/internal/testutil"
	"drift/internal/thumbs"
	"drift/internal/uploads"
	"drift/internal/workspaces"
)

func write(t *testing.T, p, content string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(p, []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
}

// tree builds the linked folder and a secret outside it, with the links a hostile or careless library may hold.
func tree(t *testing.T) (root, outside string) {
	t.Helper()
	base := t.TempDir()
	root, outside = filepath.Join(base, "library"), filepath.Join(base, "private")
	write(t, filepath.Join(outside, "secret.txt"), "top secret")
	write(t, filepath.Join(root, "docs", "a.txt"), "alpha")
	write(t, filepath.Join(root, "docs", "b.txt"), "bravo")
	write(t, filepath.Join(root, "docs", "deep", "c.txt"), "charlie")
	write(t, filepath.Join(root, "Readme.md"), "# hi")
	for i := 0; i < 250; i++ {
		write(t, filepath.Join(root, "many", fmt.Sprintf("f%03d.txt", i)), "x")
	}
	var buf bytes.Buffer
	img := image.NewRGBA(image.Rect(0, 0, 64, 48))
	img.Set(3, 3, color.White)
	if err := png.Encode(&buf, img); err != nil {
		t.Fatal(err)
	}
	write(t, filepath.Join(root, "pic.png"), buf.String())
	for link, target := range map[string]string{
		"escape":   outside,                              // a directory link out of the folder
		"leak.txt": filepath.Join(outside, "secret.txt"), // a file link out of the folder
		"inner":    filepath.Join(root, "docs"),          // a link that stays inside
		"dangling": filepath.Join(root, "nowhere"),
	} {
		if err := os.Symlink(target, filepath.Join(root, link)); err != nil {
			t.Fatal(err)
		}
	}
	return root, outside
}

func TestParse(t *testing.T) {
	got, err := Parse("media:/linked/media, books:/linked/books,")
	if err != nil || len(got) != 2 || got[0] != (Folder{"media", "/linked/media"}) || got[1].Name != "books" {
		t.Fatalf("Parse = %v, %v", got, err)
	}
	if got, err := Parse(""); err != nil || got != nil {
		t.Fatalf("empty = %v, %v", got, err)
	}
	for _, bad := range []string{"media", "media:", ":/x", "a/b:/linked/a", "a:relative/path", "a:/x,A:/y"} {
		if _, err := Parse(bad); err == nil {
			t.Errorf("Parse(%q) accepted", bad)
		}
	}
}

func TestResolveNeverLeavesTheFolder(t *testing.T) {
	root, _ := tree(t)
	for _, rel := range []string{"../private/secret.txt", "docs/../../private/secret.txt", "escape", "escape/secret.txt", "leak.txt", "docs/\x00x"} {
		if _, err := Resolve(root, rel); !errors.Is(err, ErrOutside) {
			t.Errorf("Resolve(%q) = %v, want ErrOutside", rel, err)
		}
	}
	// A leading slash is not an escape hatch: the path is read relative to the folder.
	if got, err := Resolve(root, "/etc/passwd"); err == nil {
		t.Errorf("Resolve(/etc/passwd) = %s", got)
	}
	if _, err := Resolve(root, "dangling"); !errors.Is(err, os.ErrNotExist) {
		t.Errorf("a dangling link: %v", err)
	}
	for _, rel := range []string{"", "docs", "docs/a.txt", "inner/b.txt", "/docs/", "Readme.md"} {
		got, err := Resolve(root, rel)
		if err != nil {
			t.Errorf("Resolve(%q): %v", rel, err)
			continue
		}
		real, _ := filepath.EvalSymlinks(root)
		if !strings.HasPrefix(got, real) {
			t.Errorf("Resolve(%q) = %s, outside %s", rel, got, real)
		}
	}
}

func TestListIsSortedPagedAndHidesLinksThatLeave(t *testing.T) {
	root, _ := tree(t)
	f := Folder{Name: "library", Root: root}
	top, err := List(f, "", Sort{By: "name"}, 0, 100)
	if err != nil {
		t.Fatal(err)
	}
	var folders, files []string
	for _, e := range top.Entries {
		if e.Type == "folder" {
			folders = append(folders, e.Name)
		} else {
			files = append(files, e.Name)
		}
	}
	if strings.Join(folders, ",") != "docs,inner,many" || strings.Join(files, ",") != "pic.png,Readme.md" {
		t.Errorf("folders %v files %v (the escaping and dangling links must be absent)", folders, files)
	}

	var all []string
	for offset := 0; ; offset += 100 {
		page, err := List(f, "many", Sort{By: "name"}, offset, 100)
		if err != nil {
			t.Fatal(err)
		}
		if page.Total != 250 {
			t.Fatalf("total = %d", page.Total)
		}
		for _, e := range page.Entries {
			all = append(all, e.Name)
		}
		if len(page.Entries) < 100 {
			break
		}
	}
	if len(all) != 250 || all[0] != "f000.txt" || all[249] != "f249.txt" {
		t.Errorf("paging gave %d names, first %q last %q", len(all), all[0], all[len(all)-1])
	}
	desc, _ := List(f, "many", Sort{By: "name", Desc: true}, 0, 2)
	if desc.Entries[0].Name != "f249.txt" {
		t.Errorf("descending starts with %s", desc.Entries[0].Name)
	}
	if _, err := List(f, "escape", Sort{By: "name"}, 0, 10); !errors.Is(err, ErrOutside) {
		t.Errorf("listing the escaping link: %v", err)
	}
	if _, err := List(f, "Readme.md", Sort{By: "name"}, 0, 10); !errors.Is(err, ErrNotDir) {
		t.Errorf("listing a file: %v", err)
	}
	if e := top.Entries[0]; e.Path != "docs" {
		t.Errorf("path = %q", e.Path)
	}
	deep, _ := List(f, "docs", Sort{By: "name"}, 0, 10)
	if deep.Entries[0].Path != "docs/deep" {
		t.Errorf("nested path = %q", deep.Entries[0].Path)
	}
}

type env struct {
	t        *testing.T
	s        *testutil.Server
	svc      *Service
	ws       *core.Record
	owner    *core.Record
	member   *core.Record
	ownerTok string
	memTok   string
	outside  string
	root     string
}

func newEnv(t *testing.T) *env {
	t.Helper()
	root, outside := tree(t)
	e := &env{t: t, root: root, outside: outside}
	e.s = testutil.NewServer(t, func(app *tests.TestApp) {
		workspaces.RegisterHooks(app)
		items.RegisterHooks(app)
		store := blobs.NewStore(app)
		e.svc = &Service{App: app, Folders: []Folder{{Name: "library", Root: root}}, Uploads: &uploads.Service{App: app, Store: store},
			Gen: thumbs.NewGenerator(), CacheDir: filepath.Join(app.DataDir(), "linked-cache")}
		e.svc.Jobs = jobs.New(app, 1)
		e.svc.Jobs.Register(CopyJob, e.svc.runCopy, jobs.Options{})
		app.OnServe().BindFunc(func(se *core.ServeEvent) error {
			e.svc.RegisterRoutes(se.Router)
			jobs.RegisterRoutes(se.Router)
			return se.Next()
		})
	})
	t.Cleanup(func() { _ = e.svc.Gen.Close() })
	e.owner = testutil.CreateUser(t, e.s.App, "owner@example.com")
	e.member = testutil.CreateUser(t, e.s.App, "member@example.com")
	e.ws = testutil.CreateWorkspace(t, e.s.App, e.owner, "Team")
	testutil.AddMember(t, e.s.App, e.ws, e.member, "member")
	e.ownerTok, e.memTok = testutil.Token(t, e.owner), testutil.Token(t, e.member)
	return e
}

func (e *env) url(suffix string) string { return "/api/linked/" + e.ws.Id + "/library" + suffix }

func (e *env) call(method, url, token, body string) *httptest.ResponseRecorder {
	e.t.Helper()
	return e.s.Do(testutil.Request{Method: method, URL: url, Token: token, Body: body})
}

func decode(t *testing.T, rec *httptest.ResponseRecorder) map[string]any {
	t.Helper()
	var out map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
		t.Fatalf("not JSON (%d): %s", rec.Code, rec.Body.String())
	}
	return out
}

func TestWhoSeesAFolder(t *testing.T) {
	e := newEnv(t)
	list := func(tok string) int {
		rec := e.call("GET", "/api/linked?workspace="+e.ws.Id, tok, "")
		if rec.Code != 200 {
			t.Fatalf("list: %d %s", rec.Code, rec.Body)
		}
		return len(decode(t, rec)["folders"].([]any))
	}
	if list(e.ownerTok) != 1 || list(e.memTok) != 0 {
		t.Fatal("by default only the owner sees the folder")
	}
	if rec := e.call("GET", e.url("/entries"), e.memTok, ""); rec.Code != 404 {
		t.Errorf("a member who was not chosen: %d", rec.Code)
	}
	if rec := e.call("GET", e.url("/entries"), "", ""); rec.Code != 401 {
		t.Errorf("signed out: %d", rec.Code)
	}
	// Only an owner chooses.
	body := `{"users":["` + e.member.Id + `"]}`
	if rec := e.call("PUT", e.url("/access"), e.memTok, body); rec.Code != 403 && rec.Code != 404 {
		t.Errorf("a member changed the access: %d", rec.Code)
	}
	if rec := e.call("PUT", e.url("/access"), e.ownerTok, body); rec.Code != 200 {
		t.Fatalf("owner PUT access: %d %s", rec.Code, rec.Body)
	}
	if list(e.memTok) != 1 {
		t.Error("the chosen member does not see the folder")
	}
	if rec := e.call("GET", e.url("/entries"), e.memTok, ""); rec.Code != 200 {
		t.Errorf("the chosen member lists: %d", rec.Code)
	}
	rec := e.call("GET", e.url("/access"), e.ownerTok, "")
	if users := decode(t, rec)["users"].([]any); len(users) != 1 || users[0] != e.member.Id {
		t.Errorf("access = %v", users)
	}
	// A stranger cannot be chosen; unchosen again means hidden.
	if rec := e.call("PUT", e.url("/access"), e.ownerTok, `{"users":["nobody"]}`); rec.Code != 400 {
		t.Errorf("choosing a stranger: %d", rec.Code)
	}
	e.call("PUT", e.url("/access"), e.ownerTok, `{"users":[]}`)
	if list(e.memTok) != 0 {
		t.Error("the member still sees the folder after it was taken away")
	}
	// An unknown folder is a 404 for everyone.
	if rec := e.call("GET", "/api/linked/"+e.ws.Id+"/nope/entries", e.ownerTok, ""); rec.Code != 404 {
		t.Errorf("unknown folder: %d", rec.Code)
	}
}

func TestEntriesPagePreviewAndEscapesOverHTTP(t *testing.T) {
	e := newEnv(t)
	rec := e.call("GET", e.url("/entries?path=many&limit=100&offset=200"), e.ownerTok, "")
	page := decode(t, rec)
	if rec.Code != 200 || len(page["entries"].([]any)) != 50 || page["total"].(float64) != 250 {
		t.Fatalf("page: %d %v", rec.Code, page["total"])
	}
	for _, p := range []string{"escape", "../private", "leak.txt", "escape/secret.txt"} {
		if rec := e.call("GET", e.url("/entries?path="+p), e.ownerTok, ""); rec.Code != 404 {
			t.Errorf("entries %q: %d", p, rec.Code)
		}
		if rec := e.call("GET", e.url("/file?path="+p), e.ownerTok, ""); rec.Code != 404 || strings.Contains(rec.Body.String(), "top secret") {
			t.Errorf("file %q: %d", p, rec.Code)
		}
	}

	// A file is read with Range support, by sign-in or by token.
	rec = e.s.Do(testutil.Request{Method: "GET", URL: e.url("/file?path=docs/a.txt"), Token: e.ownerTok, Headers: map[string]string{"Range": "bytes=1-3"}})
	if rec.Code != http.StatusPartialContent || rec.Body.String() != "lph" {
		t.Errorf("range read: %d %q", rec.Code, rec.Body)
	}
	if rec := e.call("GET", e.url("/file?path=docs/a.txt"), "", ""); rec.Code != 401 {
		t.Errorf("unsigned file read: %d", rec.Code)
	}
	tok := decode(t, e.call("POST", e.url("/token"), e.ownerTok, ""))["token"].(string)
	if rec := e.call("GET", e.url("/file?path=docs/a.txt&t="+tok), "", ""); rec.Code != 200 || rec.Body.String() != "alpha" {
		t.Errorf("token read: %d %q", rec.Code, rec.Body)
	}
	// A token is for one folder, and a member who lost access loses the token's use too.
	if rec := e.call("GET", "/api/linked/"+e.ws.Id+"/other/file?path=docs/a.txt&t="+tok, "", ""); rec.Code != 401 {
		t.Errorf("token on another folder: %d", rec.Code)
	}
	memTok := decode(t, e.call("PUT", e.url("/access"), e.ownerTok, `{"users":["`+e.member.Id+`"]}`))
	_ = memTok
	mt := decode(t, e.call("POST", e.url("/token"), e.memTok, ""))["token"].(string)
	e.call("PUT", e.url("/access"), e.ownerTok, `{"users":[]}`)
	if rec := e.call("GET", e.url("/file?path=docs/a.txt&t="+mt), "", ""); rec.Code != 404 {
		t.Errorf("token of a member whose access was withdrawn: %d", rec.Code)
	}

	// Thumbnails go into the cache folder, and types without one are 404.
	rec = e.call("GET", e.url("/thumb?path=pic.png&v=s&t="+tok), "", "")
	if rec.Code != 200 || rec.Header().Get("Content-Type") != "image/webp" {
		t.Fatalf("thumb: %d %s", rec.Code, rec.Header().Get("Content-Type"))
	}
	var cached int
	_ = filepath.WalkDir(e.svc.CacheDir, func(p string, d os.DirEntry, err error) error {
		if err == nil && strings.HasSuffix(p, ".webp") {
			cached++
		}
		return nil
	})
	if cached == 0 {
		t.Error("no thumbnail in the cache folder")
	}
	if rec := e.call("GET", e.url("/thumb?path=Readme.md&t="+tok), "", ""); rec.Code != 404 {
		t.Errorf("thumb of text: %d", rec.Code)
	}
}

func TestEveryWriteIsRefused(t *testing.T) {
	e := newEnv(t)
	before := snapshot(t, e.root)
	for _, method := range []string{"POST", "PUT", "PATCH", "DELETE"} {
		for _, p := range []string{"/files", "/files/docs/a.txt", "/upload", "/rename", "/move", "/delete", "/share", "/versions/abc", "/entries", "/file", "/anything/at/all"} {
			rec := e.call(method, e.url(p), e.ownerTok, `{"path":"docs/a.txt","name":"x"}`)
			if rec.Code != http.StatusForbidden || !strings.Contains(rec.Body.String(), ReadOnlyMessage) {
				t.Errorf("%s %s: %d %s", method, p, rec.Code, rec.Body)
			}
		}
	}
	if after := snapshot(t, e.root); after != before {
		t.Error("the folder changed")
	}
}

func snapshot(t *testing.T, root string) string {
	t.Helper()
	var b strings.Builder
	_ = filepath.WalkDir(root, func(p string, d os.DirEntry, err error) error {
		if err == nil {
			info, _ := d.Info()
			fmt.Fprintf(&b, "%s %d\n", p, info.Size())
		}
		return nil
	})
	return b.String()
}

func TestSearchFindsNamesAfterTheIndexRan(t *testing.T) {
	e := newEnv(t)
	if rec := e.call("POST", e.url("/open"), e.ownerTok, ""); rec.Code != 200 {
		t.Fatalf("open: %d", rec.Code)
	}
	// Opening started a walk in the background. When that walk runs first (a busy machine, the parallel make check),
	// Reindex is a no-op, so the search waits for the walk to finish (without the wait it once found nothing).
	f := e.svc.Folders[0]
	e.svc.Reindex(f)
	waitIndexed(t, e.svc, f)
	rec := e.call("GET", e.url("/search?q=C.TXT"), e.ownerTok, "")
	res := decode(t, rec)["entries"].([]any)
	if len(res) != 1 || res[0].(map[string]any)["path"] != "docs/deep/c.txt" {
		t.Errorf("search = %v", res)
	}
	for _, r := range decode(t, e.call("GET", e.url("/search?q=secret"), e.ownerTok, ""))["entries"].([]any) {
		t.Errorf("found %v through a link that leaves the folder", r)
	}
	if got := decode(t, e.call("GET", e.url("/search?q=f24"), e.ownerTok, ""))["entries"].([]any); len(got) != 10 {
		t.Errorf("f24 matched %d", len(got))
	}
}

// waitIndexed waits until no walk of f is running and one has finished (Reindex is a no-op while another walk runs),
// failing the test after 10 seconds.
func waitIndexed(t *testing.T, svc *Service, f Folder) {
	t.Helper()
	deadline := time.Now().Add(10 * time.Second)
	for info := svc.Info(f); info.Indexing || info.IndexedAt == ""; info = svc.Info(f) {
		if time.Now().After(deadline) {
			t.Fatalf("the index of %s did not finish in 10 s: %+v", f.Name, info)
		}
		time.Sleep(2 * time.Millisecond)
	}
}

// items of the Drive below a folder, as "path/name" lines.
func driveFiles(t *testing.T, e *env) []string {
	t.Helper()
	rows, err := e.s.App.DB().NewQuery(`SELECT i.name, i.type, COALESCE(p.name, '') AS pname FROM items i LEFT JOIN items p ON p.id = i.parent
		WHERE i.workspace = {:ws} AND i.deleted = '' ORDER BY pname, i.name`).Bind(map[string]any{"ws": e.ws.Id}).Rows()
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	var out []string
	for rows.Next() {
		var name, typ, parent string
		if err := rows.Scan(&name, &typ, &parent); err != nil {
			t.Fatal(err)
		}
		out = append(out, parent+"/"+name+":"+typ)
	}
	return out
}

func (e *env) payload(job string) (jobs.Job, string) {
	e.t.Helper()
	var payload string
	if err := e.s.App.DB().NewQuery("SELECT COALESCE(payload, '') FROM jobs WHERE id = {:id}").Bind(map[string]any{"id": job}).Row(&payload); err != nil {
		e.t.Fatal(err)
	}
	return jobs.Job{ID: job, Type: CopyJob, Workspace: e.ws.Id, Payload: payload}, payload
}

func TestCopyIntoDriveResumesAfterARestart(t *testing.T) {
	e := newEnv(t)
	f := e.svc.Folders[0]
	job, err := e.svc.StartCopy(context.Background(), f, e.ws.Id, e.owner.Id, "docs", "")
	if err != nil {
		t.Fatal(err)
	}
	j, _ := e.payload(job)

	// The process dies after the first file.
	e.svc.afterFile = func(done int) error {
		if done == 1 {
			return errors.New("killed")
		}
		return nil
	}
	if err := e.svc.runCopy(context.Background(), j); err == nil {
		t.Fatal("the interrupted run reported success")
	}
	if got := countFiles(driveFiles(t, e)); got != 1 {
		t.Fatalf("%d files after the interruption, want 1", got)
	}

	// The job is queued again and runs from the start.
	e.svc.afterFile = nil
	j, _ = e.payload(job)
	if err := e.svc.runCopy(context.Background(), j); err != nil {
		t.Fatal(err)
	}
	want := []string{"deep/c.txt:file", "docs/a.txt:file", "docs/b.txt:file"}
	got := driveFiles(t, e)
	for _, w := range want {
		if !contains(got, w) {
			t.Errorf("missing %s in %v", w, got)
		}
	}
	if n := countFiles(got); n != 3 {
		t.Errorf("%d files, want 3 (a restart must not copy twice): %v", n, got)
	}
	_, raw := e.payload(job)
	var p CopyPayload
	_ = json.Unmarshal([]byte(raw), &p)
	if p.Result == nil || p.Result.Copied != 2 || p.Result.Skipped != 1 || len(p.Result.Failed) != 0 {
		t.Errorf("result = %+v", p.Result)
	}

	// Copying the same folder again makes a new folder, with the same bytes stored once.
	var blobsBefore int
	_ = e.s.App.DB().NewQuery("SELECT COUNT(*) FROM blobs").Row(&blobsBefore)
	job2, err := e.svc.StartCopy(context.Background(), f, e.ws.Id, e.owner.Id, "docs", "")
	if err != nil {
		t.Fatal(err)
	}
	j2, _ := e.payload(job2)
	if err := e.svc.runCopy(context.Background(), j2); err != nil {
		t.Fatal(err)
	}
	var blobsAfter int
	_ = e.s.App.DB().NewQuery("SELECT COUNT(*) FROM blobs").Row(&blobsAfter)
	if blobsAfter != blobsBefore {
		t.Errorf("blobs %d -> %d: the same bytes were stored twice", blobsBefore, blobsAfter)
	}
	if n := countFiles(driveFiles(t, e)); n != 6 {
		t.Errorf("%d files after the second copy, want 6", n)
	}
}

func TestCopyNeverReachesOutsideTheFolder(t *testing.T) {
	e := newEnv(t)
	f := e.svc.Folders[0]
	for _, rel := range []string{"escape", "leak.txt", "../private"} {
		if _, err := e.svc.StartCopy(context.Background(), f, e.ws.Id, e.owner.Id, rel, ""); !errors.Is(err, ErrOutside) {
			t.Errorf("copy of %q: %v", rel, err)
		}
	}
	// The whole library: the links that leave it are skipped, the directory link is not entered twice.
	job, err := e.svc.StartCopy(context.Background(), f, e.ws.Id, e.owner.Id, "", "")
	if err != nil {
		t.Fatal(err)
	}
	j, _ := e.payload(job)
	if err := e.svc.runCopy(context.Background(), j); err != nil {
		t.Fatal(err)
	}
	for _, name := range driveFiles(t, e) {
		if strings.Contains(name, "secret") || strings.Contains(name, "leak") {
			t.Errorf("copied %s from outside the folder", name)
		}
	}
	if n := countFiles(driveFiles(t, e)); n != 3+1+250+1 {
		t.Errorf("%d files copied, want 255", n)
	}
}

func TestCopyOverHTTPNeedsAccessAndAnswersAJob(t *testing.T) {
	e := newEnv(t)
	body := `{"path":"docs/a.txt","parent":""}`
	if rec := e.call("POST", e.url("/copy"), e.memTok, body); rec.Code != 404 {
		t.Errorf("a member who may not see the folder: %d", rec.Code)
	}
	rec := e.call("POST", e.url("/copy"), e.ownerTok, body)
	if rec.Code != http.StatusAccepted || decode(t, rec)["job"] == "" {
		t.Fatalf("copy: %d %s", rec.Code, rec.Body)
	}
	if rec := e.call("POST", e.url("/copy"), e.ownerTok, `{"path":"escape","parent":""}`); rec.Code != 404 {
		t.Errorf("copy of an escaping link: %d", rec.Code)
	}
	if rec := e.call("GET", "/api/jobs/"+decode(t, rec)["job"].(string), e.ownerTok, ""); rec.Code != 200 {
		t.Errorf("job status: %d %s", rec.Code, rec.Body)
	}
}

func countFiles(lines []string) int {
	n := 0
	for _, l := range lines {
		if strings.HasSuffix(l, ":file") {
			n++
		}
	}
	return n
}

func contains(list []string, want string) bool {
	for _, s := range list {
		if s == want {
			return true
		}
	}
	return false
}
