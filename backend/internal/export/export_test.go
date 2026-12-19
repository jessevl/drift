// @file export_test.go
// @description Tests downloads (package round trips for each native type, Markdown golden file, JSON, errors) and the workspace export.
package export_test

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"os"
	"sort"
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tests"

	"drift/internal/blobs"
	"drift/internal/export"
	"drift/internal/items"
	"drift/internal/testutil"
	"drift/internal/types"
	"drift/internal/types/pkg"
	"drift/internal/workspaces"
)

type world struct {
	t               *testing.T
	s               *testutil.Server
	store           *blobs.Store
	token, outsider string
	ws              *core.Record
}

func newWorld(t *testing.T) *world {
	var store *blobs.Store
	s := testutil.NewServer(t, func(app *tests.TestApp) {
		workspaces.RegisterHooks(app)
		items.RegisterHooks(app)
		store = blobs.NewStore(app)
		app.OnServe().BindFunc(func(se *core.ServeEvent) error {
			export.RegisterRoutes(se.Router, store)
			return se.Next()
		})
	})
	user := testutil.CreateUser(t, s.App, "member@example.com")
	other := testutil.CreateUser(t, s.App, "outsider@example.com")
	return &world{t: t, s: s, store: store, token: testutil.Token(t, user), outsider: testutil.Token(t, other),
		ws: testutil.CreateWorkspace(t, s.App, user, "Team Space")}
}

func (w *world) item(parent, name, itemType string) *core.Record {
	return testutil.CreateItem(w.t, w.s.App, w.ws, parent, name, itemType)
}

func (w *world) setDoc(rec *core.Record, doc string) {
	w.t.Helper()
	rec.Set("doc", doc)
	if err := w.s.App.Save(rec); err != nil {
		w.t.Fatal(err)
	}
}

// ingest stores bytes as a blob of the workspace and returns its hash.
func (w *world) ingest(data []byte, mime string) string {
	w.t.Helper()
	b, err := w.store.Ingest(context.Background(), w.ws.Id, bytes.NewReader(data), mime)
	if err != nil {
		w.t.Fatal(err)
	}
	return b.SHA256
}

// file creates a file item whose current version is the given blob ("" for a file without a blob).
func (w *world) file(parent, name string, data []byte) *core.Record {
	w.t.Helper()
	rec := w.item(parent, name, types.TypeFile)
	if data == nil {
		return rec
	}
	sha := w.ingest(data, "application/octet-stream")
	var blobID string
	if err := w.s.App.DB().NewQuery("SELECT id FROM blobs WHERE sha256 = {:s}").Bind(dbx.Params{"s": sha}).Row(&blobID); err != nil {
		w.t.Fatal(err)
	}
	if _, err := w.s.App.DB().NewQuery(`INSERT INTO file_versions (id, item, blob, size, created) VALUES ('ver' || {:i}, {:i}, {:b}, {:n}, '2026-01-01 00:00:00.000Z')`).
		Bind(dbx.Params{"i": rec.Id, "b": blobID, "n": len(data)}).Execute(); err != nil {
		w.t.Fatal(err)
	}
	if _, err := w.s.App.DB().NewQuery("UPDATE items SET currentVersion = 'ver' || id WHERE id = {:i}").Bind(dbx.Params{"i": rec.Id}).Execute(); err != nil {
		w.t.Fatal(err)
	}
	return rec
}

func (w *world) get(url, token string) (int, http.Header, []byte) {
	w.t.Helper()
	rec := w.s.Get(url, token)
	return rec.Code, rec.Header(), rec.Body.Bytes()
}

func readPackage(t *testing.T, data []byte) *pkg.Package {
	t.Helper()
	p, err := pkg.Read(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		t.Fatalf("read package: %v", err)
	}
	return p
}

func compact(t *testing.T, raw []byte) string {
	t.Helper()
	var buf bytes.Buffer
	if err := json.Compact(&buf, raw); err != nil {
		t.Fatal(err)
	}
	return buf.String()
}

func TestDownloadRoundTripsEachNativeType(t *testing.T) {
	w := newWorld(t)
	img := []byte("\x89PNG not really, but bytes")
	sha := w.ingest(img, "image/png")

	page := w.item("", "Plan.dpage", types.TypePage)
	pageDoc := `{"b":{"type":"Image","value":[{"props":{"src":"asset:` + sha + `"},"children":[{"text":""}]}],"meta":{"order":0}}}`
	w.setDoc(page, pageDoc)
	page.Set("icon", "📄")
	if err := w.s.App.Save(page); err != nil {
		t.Fatal(err)
	}

	list := w.item("", "Groceries.dtasks", types.TypeTasks)
	w.setDoc(list, `{"sections":[{"id":"s1","name":"Dairy"}],"viewSettings":{"mode":"list"}}`)
	col, _ := w.s.App.FindCollectionByNameOrId("tasks")
	for i, title := range []string{"Milk", "Eggs"} {
		task := core.NewRecord(col)
		task.Set("workspace", w.ws.Id)
		task.Set("list", list.Id)
		task.Set("title", title)
		task.Set("order", i)
		if i == 0 {
			task.Set("dueDate", "2026-10-19")
			task.Set("dueTime", 615)
			task.Set("durationMinutes", 45)
		}
		task.Set("subtasks", []map[string]any{{"title": "sub", "completed": true}})
		if err := w.s.App.Save(task); err != nil {
			t.Fatal(err)
		}
	}

	board := w.item("", "Board.dboard", types.TypeWhiteboard)
	boardDoc := `{"elements":{"e1":{"type":"rectangle","id":"e1","version":1}},"appState":{},"files":{}}`
	w.setDoc(board, boardDoc)

	empty := w.item("", "Empty.dpage", types.TypePage) // never edited: no doc at all

	cases := []struct {
		item    *core.Record
		wantDoc string
	}{
		{page, pageDoc}, {board, boardDoc}, {empty, `{}`},
	}
	for _, c := range cases {
		t.Run(c.item.GetString("name"), func(t *testing.T) {
			code, header, body := w.get("/api/items/"+c.item.Id+"/download", w.token)
			if code != http.StatusOK {
				t.Fatalf("download = %d %s", code, body)
			}
			if header.Get("Content-Length") == "" || header.Get("Content-Length") != itoa(len(body)) {
				t.Errorf("Content-Length %q, body %d bytes", header.Get("Content-Length"), len(body))
			}
			if !strings.Contains(header.Get("Content-Disposition"), c.item.GetString("name")) {
				t.Errorf("Content-Disposition = %q", header.Get("Content-Disposition"))
			}
			p := readPackage(t, body)
			if p.Type != c.item.GetString("type") || compact(t, p.Doc) != compact(t, []byte(c.wantDoc)) {
				t.Errorf("type %s, doc %s, want %s", p.Type, p.Doc, c.wantDoc)
			}
		})
	}

	t.Run("page assets and meta", func(t *testing.T) {
		_, _, body := w.get("/api/items/"+page.Id+"/download", w.token)
		p := readPackage(t, body)
		if len(p.Assets) != 1 || p.Assets[0].SHA256 != sha || p.Assets[0].Ext != "png" {
			t.Fatalf("assets = %+v", p.Assets)
		}
		rc, err := p.Assets[0].Open()
		if err != nil {
			t.Fatal(err)
		}
		got, err := io.ReadAll(rc)
		if err != nil || !bytes.Equal(got, img) {
			t.Fatalf("asset bytes: %v", err)
		}
		if !strings.Contains(string(p.Meta), `"icon":"📄"`) {
			t.Errorf("meta = %s", p.Meta)
		}
	})

	t.Run("task list carries its tasks", func(t *testing.T) {
		_, _, body := w.get("/api/items/"+list.Id+"/download", w.token)
		p := readPackage(t, body)
		var doc struct {
			Sections []map[string]any `json:"sections"`
			Tasks    []struct {
				Title           string           `json:"title"`
				DueTime         *int             `json:"dueTime"`
				DurationMinutes int              `json:"durationMinutes"`
				Subtasks        []map[string]any `json:"subtasks"`
			} `json:"tasks"`
		}
		if err := json.Unmarshal(p.Doc, &doc); err != nil {
			t.Fatal(err)
		}
		if len(doc.Sections) != 1 || len(doc.Tasks) != 2 || doc.Tasks[0].Title != "Milk" || doc.Tasks[1].Title != "Eggs" || len(doc.Tasks[0].Subtasks) != 1 {
			t.Fatalf("doc = %s", p.Doc)
		}
		if got := doc.Tasks[0]; got.DueTime == nil || *got.DueTime != 615 || got.DurationMinutes != 45 || doc.Tasks[1].DueTime != nil {
			t.Errorf("task times not exported: %s", p.Doc)
		}
	})

	t.Run("an asset without stored bytes is left out", func(t *testing.T) {
		missing := strings.Repeat("cd", 32)
		ghost := w.item("", "Ghost.dpage", types.TypePage)
		w.setDoc(ghost, `{"b":{"type":"Image","value":[{"props":{"src":"asset:`+missing+`"},"children":[{"text":""}]}]}}`)
		code, _, body := w.get("/api/items/"+ghost.Id+"/download", w.token)
		if code != http.StatusOK {
			t.Fatalf("download = %d", code)
		}
		if p := readPackage(t, body); len(p.Assets) != 0 {
			t.Errorf("assets = %+v", p.Assets)
		}
	})
}

func itoa(n int) string { b, _ := json.Marshal(n); return string(b) }

func TestDownloadRespectsIfNoneMatch(t *testing.T) {
	w := newWorld(t)
	page := w.item("", "Plan.dpage", types.TypePage)
	_, header, _ := w.get("/api/items/"+page.Id+"/download", w.token)
	rec := w.s.Do(testutil.Request{Method: "GET", URL: "/api/items/" + page.Id + "/download", Token: w.token, Headers: map[string]string{"If-None-Match": header.Get("ETag")}})
	if rec.Code != http.StatusNotModified {
		t.Fatalf("status = %d, want 304", rec.Code)
	}
}

func TestMarkdownExportMatchesTheGoldenFile(t *testing.T) {
	fixture, err := os.ReadFile("testdata/page.json")
	if err != nil {
		t.Fatal(err)
	}
	golden, err := os.ReadFile("testdata/page.md")
	if err != nil {
		t.Fatal(err)
	}
	if got := export.PageMarkdown("Quarterly Plan", string(fixture)); got != string(golden) {
		t.Errorf("markdown differs from testdata/page.md:\n%s", got)
	}

	w := newWorld(t)
	page := w.item("", "Quarterly Plan.dpage", types.TypePage)
	w.setDoc(page, string(fixture))
	code, header, body := w.get("/api/items/"+page.Id+"/download?format=md", w.token)
	if code != http.StatusOK || string(body) != string(golden) {
		t.Fatalf("download md = %d\n%s", code, body)
	}
	if !strings.HasPrefix(header.Get("Content-Type"), "text/markdown") || !strings.Contains(header.Get("Content-Disposition"), "Quarterly Plan.md") {
		t.Errorf("headers = %v", header)
	}
}

func TestJSONExportIsTheUploadForm(t *testing.T) {
	w := newWorld(t)
	page := w.item("", "Plan.dpage", types.TypePage)
	w.setDoc(page, `{"b":{"type":"Paragraph","value":[{"children":[{"text":"hi"}]}]}}`)
	code, _, body := w.get("/api/items/"+page.Id+"/download?format=json", w.token)
	if code != http.StatusOK {
		t.Fatalf("status %d", code)
	}
	p := readPackage(t, body) // the reader accepts the plain JSON form
	if p.Type != types.TypePage || !strings.Contains(string(p.Doc), `"hi"`) {
		t.Fatalf("package = %+v", p)
	}
}

func TestDownloadErrors(t *testing.T) {
	w := newWorld(t)
	page := w.item("", "Plan.dpage", types.TypePage)
	list := w.item("", "L.dtasks", types.TypeTasks)
	folder := w.item("", "Folder", types.TypeFolder)
	file := w.item("", "x.bin", types.TypeFile)
	trashed := w.item("", "Gone.dpage", types.TypePage)
	if _, err := items.SoftDelete(w.s.App, trashed.Id); err != nil {
		t.Fatal(err)
	}

	cases := []struct {
		name, url, token string
		want             int
	}{
		{"anonymous", "/api/items/" + page.Id + "/download", "", http.StatusUnauthorized},
		{"non-member", "/api/items/" + page.Id + "/download", w.outsider, http.StatusForbidden},
		{"unknown", "/api/items/nope/download", w.token, http.StatusNotFound},
		{"trashed", "/api/items/" + trashed.Id + "/download", w.token, http.StatusNotFound},
		{"folder", "/api/items/" + folder.Id + "/download", w.token, http.StatusBadRequest},
		{"file without a version", "/api/items/" + file.Id + "/download", w.token, http.StatusNotFound},
		{"markdown of tasks", "/api/items/" + list.Id + "/download?format=md", w.token, http.StatusBadRequest},
		{"unknown format", "/api/items/" + page.Id + "/download?format=pdf", w.token, http.StatusBadRequest},
		{"non-member export", "/api/workspaces/" + w.ws.Id + "/export", w.outsider, http.StatusForbidden},
		{"anonymous export", "/api/workspaces/" + w.ws.Id + "/export", "", http.StatusUnauthorized},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			if code, _, _ := w.get(c.url, c.token); code != c.want {
				t.Fatalf("status = %d, want %d", code, c.want)
			}
		})
	}
}

func TestWorkspaceExportMirrorsTheTree(t *testing.T) {
	w := newWorld(t)
	docs := w.item("", "Docs", types.TypeFolder)
	inner := w.item(docs.Id, "Inner", types.TypeFolder)
	w.item("", "Empty folder", types.TypeFolder)
	w.item(docs.Id, "Top.dpage", types.TypePage)
	w.item(inner.Id, "Deep.dboard", types.TypeWhiteboard)
	list := w.item("", "Todo.dtasks", types.TypeTasks)
	w.file(inner.Id, "data.bin", []byte("file bytes"))
	w.file("", "no-bytes.bin", nil)
	trashed := w.item(docs.Id, "Trashed.dpage", types.TypePage)
	if _, err := items.SoftDelete(w.s.App, trashed.Id); err != nil {
		t.Fatal(err)
	}
	col, _ := w.s.App.FindCollectionByNameOrId("tasks")
	task := core.NewRecord(col)
	task.Set("workspace", w.ws.Id)
	task.Set("list", list.Id)
	task.Set("title", "=HYPERLINK(\"http://evil\")")
	task.Set("description", "needs, a comma")
	if err := w.s.App.Save(task); err != nil {
		t.Fatal(err)
	}

	code, header, body := w.get("/api/workspaces/"+w.ws.Id+"/export", w.token)
	if code != http.StatusOK {
		t.Fatalf("export = %d %s", code, body)
	}
	if !strings.Contains(header.Get("Content-Disposition"), "Team_Space_export_") {
		t.Errorf("Content-Disposition = %q", header.Get("Content-Disposition"))
	}
	zr, err := zip.NewReader(bytes.NewReader(body), int64(len(body)))
	if err != nil {
		t.Fatal(err)
	}
	got := map[string]*zip.File{}
	var names []string
	for _, f := range zr.File {
		got[f.Name] = f
		names = append(names, f.Name)
	}
	sort.Strings(names)

	want := []string{
		"Bases/", "Docs/", "Docs/Inner/", "Docs/Inner/Deep.dboard", "Docs/Inner/data.bin", "Docs/Top.dpage",
		"EXPORT-NOTES.txt", "Empty folder/", "Pages/", "Pages/Journal/", "Tasks/", "Tasks/Inbox.dtasks", "Todo.dtasks", "Whiteboards/", "tasks.csv",
	}
	// The system folders come with every workspace. Not exported: the trashed page, and the file without bytes
	// (listed in the notes instead).
	if strings.Join(names, "|") != strings.Join(want, "|") {
		t.Fatalf("entries:\n%s\nwant:\n%s", strings.Join(names, "\n"), strings.Join(want, "\n"))
	}

	read := func(name string) []byte {
		rc, err := got[name].Open()
		if err != nil {
			t.Fatal(err)
		}
		defer rc.Close()
		data, _ := io.ReadAll(rc)
		return data
	}
	if string(read("Docs/Inner/data.bin")) != "file bytes" {
		t.Error("file content differs")
	}
	if p := readPackage(t, read("Docs/Inner/Deep.dboard")); p.Type != types.TypeWhiteboard {
		t.Errorf("whiteboard package type = %s", p.Type)
	}
	if p := readPackage(t, read("Todo.dtasks")); p.Type != types.TypeTasks || !strings.Contains(string(p.Doc), "HYPERLINK") {
		t.Errorf("tasks package = %s %s", p.Type, p.Doc)
	}
	csv := string(read("tasks.csv"))
	if !strings.HasPrefix(csv, "Title,Description,Due Date,Priority,Task List,Completed,Completed At,Subtasks\n") ||
		!strings.Contains(csv, `"'=HYPERLINK(""http://evil"")","needs, a comma"`) || !strings.Contains(csv, "Todo.dtasks") {
		t.Errorf("tasks.csv = %q", csv)
	}
	if notes := string(read("EXPORT-NOTES.txt")); !strings.Contains(notes, "no-bytes.bin") {
		t.Errorf("notes = %q", notes)
	}
}

func TestWorkspaceExportKeepsTasksCSVFromClashingWithAnItem(t *testing.T) {
	w := newWorld(t)
	w.item("", "Tasks.CSV", types.TypeFile)
	_, _, body := w.get("/api/workspaces/"+w.ws.Id+"/export", w.token)
	zr, err := zip.NewReader(bytes.NewReader(body), int64(len(body)))
	if err != nil {
		t.Fatal(err)
	}
	var names []string
	for _, f := range zr.File {
		names = append(names, f.Name)
	}
	if !strings.Contains(strings.Join(names, "|"), "tasks (2).csv") {
		t.Errorf("entries = %v", names)
	}
}

func TestTasksCSVEscaping(t *testing.T) {
	got := export.TasksCSV([]export.TaskRow{{
		Title: "Plain", Description: "line\nbreak", List: "L", Completed: true, CompletedAt: "2026-01-01",
		Subtasks: []any{map[string]any{"title": "a", "completed": true}, map[string]any{"title": "b"}},
	}, {Title: "+1 call", Priority: "High"}})
	want := "Title,Description,Due Date,Priority,Task List,Completed,Completed At,Subtasks\n" +
		"Plain,\"line\nbreak\",,,L,Yes,2026-01-01,☑ a; ☐ b\n" +
		"'+1 call,,,High,,No,,\n"
	if got != want {
		t.Errorf("csv = %q\nwant %q", got, want)
	}
}

func TestMarkdownExportWritesCodeBlocksAsFences(t *testing.T) {
	fence := strings.Repeat("`", 3)
	doc := strings.ReplaceAll(`{
	  "a": {"type": "Code", "meta": {"order": 0}, "value": [{"type": "code", "props": {"language": "ts"}, "children": [{"text": "const a = 1;\n  if (a) {\n\treturn \"~~~\";\n  }", "bold": true}]}]},
	  "b": {"type": "Code", "meta": {"order": 1}, "value": [{"type": "code", "children": [{"text": "plain"}]}]}
	}`, "~~~", fence)
	got := export.PageMarkdown("P", doc)
	want := "# P\n\n`" + fence + "ts\nconst a = 1;\n  if (a) {\n\treturn \"" + fence + "\";\n  }\n`" + fence + "\n\n" + fence + "\nplain\n" + fence + "\n"
	if got != want {
		t.Errorf("got:\n%s\nwant:\n%s", got, want)
	}
}

func TestMarkdownExportWritesTogglesAsDetails(t *testing.T) {
	doc := `{
	  "a": {"type": "Paragraph", "meta": {"order": 0, "depth": 0}, "value": [{"children": [{"text": "before"}]}]},
	  "b": {"type": "Toggle", "meta": {"order": 1, "depth": 0}, "value": [{"type": "toggle", "children": [{"text": "More <b> & more"}]}]},
	  "c": {"type": "Paragraph", "meta": {"order": 2, "depth": 1}, "value": [{"children": [{"text": "inside"}]}]},
	  "d": {"type": "BulletedList", "meta": {"order": 3, "depth": 1}, "value": [{"children": [{"text": "item"}]}]},
	  "e": {"type": "Toggle", "meta": {"order": 4, "depth": 1}, "value": [{"type": "toggle", "children": [{"text": "Nested"}]}]},
	  "f": {"type": "Paragraph", "meta": {"order": 5, "depth": 2}, "value": [{"children": [{"text": "deep"}]}]},
	  "g": {"type": "Paragraph", "meta": {"order": 6, "depth": 0}, "value": [{"children": [{"text": "after"}]}]}
	}`
	got := export.PageMarkdown("P", doc)
	want := "# P\n\nbefore\n\n<details>\n<summary>More &lt;b&gt; &amp; more</summary>\n\ninside\n\n- item\n\n<details>\n<summary>Nested</summary>\n\ndeep\n\n</details>\n\n</details>\n\nafter\n"
	if got != want {
		t.Errorf("got:\n%q\nwant:\n%q", got, want)
	}
}

func TestMarkdownExportKeepsInlineLinks(t *testing.T) {
	doc := `{
	  "a": {"type": "Paragraph", "meta": {"order": 0}, "value": [{"children": [
	    {"text": "See "},
	    {"type": "link", "props": {"url": "/i/abcdefghij12345"}, "children": [{"text": "Quotes"}]},
	    {"text": " and "},
	    {"type": "link", "props": {"url": "https://example.com/a b"}, "children": [{"text": "the [site]", "bold": true}]},
	    {"text": " for ideas"}
	  ]}]}
	}`
	got := export.PageMarkdown("P", doc)
	want := "# P\n\nSee [Quotes](/i/abcdefghij12345) and [**the \\[site\\]**](https://example.com/a%20b) for ideas\n"
	if got != want {
		t.Errorf("got:\n%q\nwant:\n%q", got, want)
	}
}
