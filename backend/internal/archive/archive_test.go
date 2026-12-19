// @file archive_test.go
// @description Tests compress and extract: a folder survives a round trip through Archive.zip, and zip bombs, too many entries, oversized archives and path traversal are refused (as limits and over HTTP).
package archive_test

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tests"

	"drift/internal/archive"
	"drift/internal/blobs"
	"drift/internal/items"
	"drift/internal/jobs"
	"drift/internal/testutil"
	"drift/internal/uploads"
	"drift/internal/workspaces"
)

type world struct {
	t        *testing.T
	s        *testutil.Server
	up       *uploads.Service
	store    *blobs.Store
	user     *core.Record
	member   string
	outsider string
	ws       *core.Record
}

func newWorld(t *testing.T) *world {
	w := &world{t: t}
	var manager *jobs.Manager
	w.s = testutil.NewServer(t, func(app *tests.TestApp) {
		workspaces.RegisterHooks(app)
		items.RegisterHooks(app)
		w.store = blobs.NewStore(app)
		w.up = &uploads.Service{App: app, Store: w.store}
		manager = jobs.New(app, 2)
		manager.PollInterval = 20 * time.Millisecond
		svc := archive.New(app, w.store, w.up)
		svc.RegisterJobs(manager)
		app.OnServe().BindFunc(func(se *core.ServeEvent) error {
			svc.RegisterRoutes(se.Router)
			jobs.RegisterRoutes(se.Router)
			return se.Next()
		})
	})
	w.user = testutil.CreateUser(t, w.s.App, "member@example.com")
	outsider := testutil.CreateUser(t, w.s.App, "outsider@example.com")
	w.member, w.outsider = testutil.Token(t, w.user), testutil.Token(t, outsider)
	w.ws = testutil.CreateWorkspace(t, w.s.App, w.user, "Team")
	if err := manager.Start(context.Background()); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(manager.Stop)
	return w
}

// put stores a file through the upload path and returns its item id.
func (w *world) put(parent, name string, data []byte) string {
	w.t.Helper()
	staged := filepath.Join(w.t.TempDir(), "staged")
	if err := os.WriteFile(staged, data, 0o644); err != nil {
		w.t.Fatal(err)
	}
	res, err := w.up.Complete(context.Background(), uploads.Input{Workspace: w.ws.Id, Parent: parent, Name: name, Conflict: uploads.Suffix, Actor: w.user.Id, Path: staged})
	if err != nil || res.Status != uploads.Created {
		w.t.Fatalf("put %s: %+v %v", name, res, err)
	}
	return res.Item
}

func (w *world) folder(parent, name string) string {
	w.t.Helper()
	ids, err := func() (map[string]string, error) {
		var out map[string]string
		err := w.s.App.RunInTransaction(func(tx core.App) (err error) {
			out, err = items.EnsureFolders(tx, w.user.Id, w.ws.Id, parent, []string{name})
			return err
		})
		return out, err
	}()
	if err != nil {
		w.t.Fatal(err)
	}
	return ids[name]
}

func (w *world) post(token, url, body string) (int, map[string]any) {
	rec := w.s.Do(testutil.Request{Method: http.MethodPost, URL: url, Token: token, Body: body})
	var out map[string]any
	_ = json.Unmarshal(rec.Body.Bytes(), &out)
	return rec.Code, out
}

// wait polls the job until it ends and returns its final status.
func (w *world) wait(job string) map[string]any {
	w.t.Helper()
	deadline := time.Now().Add(30 * time.Second)
	for time.Now().Before(deadline) {
		rec := w.s.Get("/api/jobs/"+job, w.member)
		var st map[string]any
		_ = json.Unmarshal(rec.Body.Bytes(), &st)
		if st["state"] == "done" || st["state"] == "failed" {
			return st
		}
		time.Sleep(10 * time.Millisecond)
	}
	w.t.Fatal("the job did not finish")
	return nil
}

// content reads a file's current bytes.
func (w *world) content(id string) []byte {
	w.t.Helper()
	var sha string
	if err := w.s.App.DB().NewQuery(`SELECT b.sha256 FROM items i JOIN file_versions v ON v.id = i.currentVersion JOIN blobs b ON b.id = v.blob WHERE i.id = {:id}`).
		Bind(dbx.Params{"id": id}).Row(&sha); err != nil {
		w.t.Fatal(err)
	}
	rc, _, _, err := w.store.Open(sha)
	if err != nil {
		w.t.Fatal(err)
	}
	defer rc.Close()
	data, _ := io.ReadAll(rc)
	return data
}

type node struct {
	ID   string `db:"id"`
	Name string `db:"name"`
	Type string `db:"type"`
}

func (w *world) children(parent string) []node {
	w.t.Helper()
	var rows []node
	if err := w.s.App.DB().NewQuery(`SELECT id, name, type FROM items WHERE workspace = {:ws} AND parent = {:p} AND deleted = '' ORDER BY name`).
		Bind(dbx.Params{"ws": w.ws.Id, "p": parent}).All(&rows); err != nil {
		w.t.Fatal(err)
	}
	return rows
}

func find(t *testing.T, nodes []node, name string) node {
	t.Helper()
	for _, n := range nodes {
		if n.Name == name {
			return n
		}
	}
	t.Fatalf("%q not found among %v", name, nodes)
	return node{}
}

func TestCompressAndExtractRoundTripAFolder(t *testing.T) {
	w := newWorld(t)
	photos := w.folder("", "Photos")
	trip := w.folder(photos, "Trip")
	w.folder(photos, "Empty")
	w.put(photos, "readme.txt", []byte("hello readme"))
	w.put(trip, "notes.md", []byte("# Trip\nbeach"))
	w.put(trip, "data.bin", bytes.Repeat([]byte{1, 2, 3, 4}, 5000))

	code, body := w.post(w.member, "/api/archive/compress", fmt.Sprintf(`{"ids":["%s"]}`, photos))
	if code != http.StatusAccepted {
		t.Fatalf("compress = %d %v", code, body)
	}
	st := w.wait(body["job"].(string))
	if st["state"] != "done" {
		t.Fatalf("compress job = %v", st)
	}
	result := st["result"].(map[string]any)
	archiveID := result["items"].([]any)[0].(string)
	if result["name"] != "Archive.zip" {
		t.Fatalf("name = %v, want Archive.zip", result["name"])
	}
	root := w.children("")
	if find(t, root, "Archive.zip").Type != "file" {
		t.Fatal("Archive.zip should be a file next to the folder")
	}

	// Compressing again does not overwrite: the new archive is "Archive (2).zip".
	_, again := w.post(w.member, "/api/archive/compress", fmt.Sprintf(`{"ids":["%s"]}`, photos))
	if st := w.wait(again["job"].(string)); st["state"] != "done" || st["result"].(map[string]any)["name"] != "Archive (2).zip" {
		t.Fatalf("second archive = %v", st)
	}

	code, body = w.post(w.member, "/api/items/"+archiveID+"/extract", "")
	if code != http.StatusAccepted {
		t.Fatalf("extract = %d %v", code, body)
	}
	st = w.wait(body["job"].(string))
	if st["state"] != "done" {
		t.Fatalf("extract job = %v", st)
	}
	out := st["result"].(map[string]any)
	if out["files"] != float64(3) || out["name"] != "Archive" {
		t.Fatalf("result = %v", out)
	}
	// The zip holds the folder Photos, so it unpacks to Archive/Photos/...
	folder := out["items"].([]any)[0].(string)
	unpacked := find(t, w.children(folder), "Photos")
	inside := w.children(unpacked.ID)
	if got := string(w.content(find(t, inside, "readme.txt").ID)); got != "hello readme" {
		t.Errorf("readme.txt = %q", got)
	}
	find(t, inside, "Empty")
	tripAgain := find(t, inside, "Trip")
	files := w.children(tripAgain.ID)
	if got := string(w.content(find(t, files, "notes.md").ID)); got != "# Trip\nbeach" {
		t.Errorf("notes.md = %q", got)
	}
	if got := w.content(find(t, files, "data.bin").ID); !bytes.Equal(got, bytes.Repeat([]byte{1, 2, 3, 4}, 5000)) {
		t.Errorf("data.bin differs after the round trip")
	}

	// Extracting again makes a second folder instead of merging into the first.
	_, second := w.post(w.member, "/api/items/"+archiveID+"/extract", "")
	if st := w.wait(second["job"].(string)); st["state"] != "done" || st["result"].(map[string]any)["name"] != "Archive" {
		t.Fatalf("second extract = %v", st)
	}
	names := map[string]bool{}
	for _, n := range w.children("") {
		names[n.Name] = true
	}
	if !names["Archive"] || !names["Archive (2)"] {
		t.Errorf("want folders Archive and Archive (2), have %v", names)
	}
}

func TestCompressChecksMembershipAndInput(t *testing.T) {
	w := newWorld(t)
	f := w.folder("", "Docs")
	if code, _ := w.post(w.outsider, "/api/archive/compress", fmt.Sprintf(`{"ids":["%s"]}`, f)); code != http.StatusForbidden {
		t.Errorf("outsider = %d, want 403", code)
	}
	if code, _ := w.post(w.member, "/api/archive/compress", `{"ids":[]}`); code != http.StatusBadRequest {
		t.Errorf("no ids = %d, want 400", code)
	}
	if code, _ := w.post(w.member, "/api/archive/compress", `{"ids":["nosuchitem00000"]}`); code != http.StatusNotFound {
		t.Errorf("unknown id = %d, want 404", code)
	}
}

// buildZip makes an archive in memory from name/content pairs (names are written as given, unsafe ones included).
func buildZip(t *testing.T, entries map[string][]byte, order []string) []byte {
	t.Helper()
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	for _, name := range order {
		fw, err := zw.CreateHeader(&zip.FileHeader{Name: name, Method: zip.Deflate})
		if err != nil {
			t.Fatal(err)
		}
		if _, err := fw.Write(entries[name]); err != nil {
			t.Fatal(err)
		}
	}
	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func reader(t *testing.T, data []byte) *zip.Reader {
	t.Helper()
	zr, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		t.Fatal(err)
	}
	return zr
}

func TestPlanRefusesBombsTooManyEntriesAndTraversal(t *testing.T) {
	// A zip bomb: 60 MB of zeros deflate to about 60 KB.
	bomb := buildZip(t, map[string][]byte{"zeros.bin": make([]byte, 60<<20)}, []string{"zeros.bin"})
	if _, err := archive.Plan(reader(t, bomb), int64(len(bomb)), archive.DefaultLimits); !errors.Is(err, archive.ErrRatio) {
		t.Errorf("bomb = %v, want ErrRatio", err)
	}

	// Many small honest files: the ratio is fine, the count is not.
	many := map[string][]byte{}
	var names []string
	for i := 0; i <= archive.DefaultLimits.MaxEntries; i++ {
		n := fmt.Sprintf("f%05d.txt", i)
		many[n], names = []byte(n), append(names, n)
	}
	data := buildZip(t, many, names)
	if _, err := archive.Plan(reader(t, data), int64(len(data)), archive.DefaultLimits); !errors.Is(err, archive.ErrTooManyEntries) {
		t.Errorf("10,001 entries = %v, want ErrTooManyEntries", err)
	}

	// More than the byte budget (a small budget stands in for 10 GB).
	big := buildZip(t, map[string][]byte{"a.bin": bytes.Repeat([]byte("abcdefgh"), 1000)}, []string{"a.bin"})
	if _, err := archive.Plan(reader(t, big), int64(len(big)), archive.Limits{MaxEntries: 10, MaxBytes: 1000, MaxRatio: 100}); !errors.Is(err, archive.ErrTooLarge) {
		t.Errorf("over the byte budget = %v, want ErrTooLarge", err)
	}

	for _, name := range []string{"../evil.txt", "a/../../evil.txt", "/etc/passwd", `..\evil.txt`, `C:\Windows\evil.txt`, "a/b\x00.txt"} {
		data := buildZip(t, map[string][]byte{name: []byte("x")}, []string{name})
		if _, err := archive.Plan(reader(t, data), int64(len(data)), archive.DefaultLimits); !errors.Is(err, archive.ErrUnsafePath) {
			t.Errorf("entry %q = %v, want ErrUnsafePath", name, err)
		}
	}

	// Honest archives pass; tool junk and a leading "./" are handled.
	fine := buildZip(t, map[string][]byte{"./docs/a.txt": []byte("a"), "__MACOSX/docs/._a.txt": []byte("junk"), "docs/.DS_Store": []byte("junk"), "docs/zeros.txt": make([]byte, 8000)},
		[]string{"./docs/a.txt", "__MACOSX/docs/._a.txt", "docs/.DS_Store", "docs/zeros.txt"})
	plan, err := archive.Plan(reader(t, fine), int64(len(fine)), archive.DefaultLimits)
	if err != nil {
		t.Fatalf("honest archive: %v", err)
	}
	var got []string
	for _, e := range plan {
		got = append(got, e.Path)
	}
	if strings.Join(got, ",") != "docs/a.txt,docs/zeros.txt" {
		t.Errorf("entries = %v", got)
	}
}

func TestExtractRefusesBadArchivesOverHTTP(t *testing.T) {
	w := newWorld(t)
	bomb := w.put("", "bomb.zip", buildZip(t, map[string][]byte{"zeros.bin": make([]byte, 60<<20)}, []string{"zeros.bin"}))
	evil := w.put("", "evil.zip", buildZip(t, map[string][]byte{"../evil.txt": []byte("x")}, []string{"../evil.txt"}))
	before := len(w.children(""))
	notZip := w.put("", "notes.txt", []byte("plain"))
	fake := w.put("", "fake.zip", []byte("this is not a zip"))

	for name, id := range map[string]string{"bomb": bomb, "traversal": evil, "not a zip": notZip, "corrupt zip": fake} {
		if code, body := w.post(w.member, "/api/items/"+id+"/extract", ""); code != http.StatusBadRequest {
			t.Errorf("%s = %d %v, want 400", name, code, body)
		}
	}
	if code, _ := w.post(w.outsider, "/api/items/"+bomb+"/extract", ""); code != http.StatusForbidden {
		t.Errorf("outsider = %d, want 403", code)
	}
	if n := len(w.children("")); n != before+2 { // notes.txt and fake.zip were put after the count
		t.Errorf("nothing should have been created: %d items at the root, want %d", n, before+2)
	}
}
