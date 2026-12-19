// @file files_test.go
// @description Tests file downloads (Range, older versions, form-post auth) and the streamed zip of a selection (mixed tree, compression methods, name clashes, errors, time to first byte).
package export_test

import (
	"archive/zip"
	"bytes"
	"context"
	"crypto/rand"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"sort"
	"strings"
	"testing"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/items"
	"drift/internal/testutil"
	"drift/internal/types"
)

func noise(n int) []byte {
	b := make([]byte, n)
	_, _ = rand.Read(b)
	return b
}

func TestFileDownloadServesRanges(t *testing.T) {
	w := newWorld(t)
	data := noise(10_000)
	file := w.file("", "blob.bin", data)

	code, header, body := w.get("/api/items/"+file.Id+"/download", w.token)
	if code != http.StatusOK || !bytes.Equal(body, data) {
		t.Fatalf("full download = %d, %d bytes", code, len(body))
	}
	if !strings.HasPrefix(header.Get("Content-Disposition"), "attachment") || !strings.Contains(header.Get("Content-Disposition"), "blob.bin") {
		t.Errorf("Content-Disposition = %q", header.Get("Content-Disposition"))
	}
	if header.Get("Accept-Ranges") != "bytes" {
		t.Errorf("Accept-Ranges = %q", header.Get("Accept-Ranges"))
	}

	rec := w.s.Do(testutil.Request{Method: "GET", URL: "/api/items/" + file.Id + "/download", Token: w.token, Headers: map[string]string{"Range": "bytes=100-199"}})
	if rec.Code != http.StatusPartialContent || !bytes.Equal(rec.Body.Bytes(), data[100:200]) {
		t.Fatalf("range = %d, %d bytes", rec.Code, rec.Body.Len())
	}
	if got := rec.Header().Get("Content-Range"); got != "bytes 100-199/10000" {
		t.Errorf("Content-Range = %q", got)
	}
	rec = w.s.Do(testutil.Request{Method: "GET", URL: "/api/items/" + file.Id + "/download", Token: w.token, Headers: map[string]string{"Range": "bytes=-50"}})
	if rec.Code != http.StatusPartialContent || !bytes.Equal(rec.Body.Bytes(), data[len(data)-50:]) {
		t.Fatalf("suffix range = %d, %d bytes", rec.Code, rec.Body.Len())
	}
}

func TestFileDownloadOfAnOlderVersion(t *testing.T) {
	w := newWorld(t)
	first, second := []byte("first content"), []byte("second, newer content")
	file := w.file("", "notes.txt", first)
	blob, err := w.store.Ingest(context.Background(), w.ws.Id, bytes.NewReader(second), "text/plain")
	if err != nil {
		t.Fatal(err)
	}
	if err := w.s.App.RunInTransaction(func(tx core.App) error { return items.AddVersion(tx, file.Id, "", blob, "text/plain") }); err != nil {
		t.Fatal(err)
	}

	if _, _, body := w.get("/api/items/"+file.Id+"/download", w.token); !bytes.Equal(body, second) {
		t.Fatalf("current version = %q", body)
	}
	if _, _, body := w.get("/api/items/"+file.Id+"/download?version=ver"+file.Id, w.token); !bytes.Equal(body, first) {
		t.Fatalf("older version = %q", body)
	}
	if code, _, _ := w.get("/api/items/"+file.Id+"/download?version=nope", w.token); code != http.StatusNotFound {
		t.Errorf("unknown version = %d", code)
	}
	// A version of another file is not served through this one.
	other := w.file("", "other.txt", []byte("other"))
	if code, _, _ := w.get("/api/items/"+file.Id+"/download?version=ver"+other.Id, w.token); code != http.StatusNotFound {
		t.Errorf("foreign version = %d", code)
	}
	if code, _, _ := w.get("/api/items/"+file.Id+"/download", w.outsider); code != http.StatusForbidden {
		t.Errorf("outsider = %d", code)
	}
}

func TestDownloadsAcceptTheTokenInAFormPost(t *testing.T) {
	w := newWorld(t)
	file := w.file("", "form.txt", []byte("via a form"))
	post := func(url string, form url.Values) *httptest.ResponseRecorder {
		return w.s.Do(testutil.Request{Method: "POST", URL: url, Body: form.Encode(), ContentType: "application/x-www-form-urlencoded"})
	}
	auth := strings.TrimPrefix(w.token, "Bearer ")

	rec := post("/api/items/"+file.Id+"/download", url.Values{"token": {auth}})
	if rec.Code != http.StatusOK || rec.Body.String() != "via a form" {
		t.Fatalf("form download = %d %q", rec.Code, rec.Body.String())
	}
	if rec = post("/api/items/"+file.Id+"/download", url.Values{"token": {"garbage"}}); rec.Code != http.StatusUnauthorized {
		t.Errorf("bad token = %d", rec.Code)
	}
	if rec = post("/api/items/"+file.Id+"/download", url.Values{}); rec.Code != http.StatusUnauthorized {
		t.Errorf("no token = %d", rec.Code)
	}
	rec = post("/api/download/zip", url.Values{"token": {auth}, "ids": {file.Id}})
	if rec.Code != http.StatusOK || rec.Header().Get("Content-Type") != "application/zip" {
		t.Fatalf("form zip = %d %s", rec.Code, rec.Header().Get("Content-Type"))
	}
}

func TestWorkspaceExportAcceptsTheTokenInAFormPost(t *testing.T) {
	w := newWorld(t)
	w.file("", "kept.txt", []byte("kept"))
	target := "/api/workspaces/" + w.ws.Id + "/export"
	post := func(form url.Values) *httptest.ResponseRecorder {
		return w.s.Do(testutil.Request{Method: "POST", URL: target, Body: form.Encode(), ContentType: "application/x-www-form-urlencoded"})
	}
	rec := post(url2values(strings.TrimPrefix(w.token, "Bearer ")))
	if rec.Code != http.StatusOK || rec.Header().Get("Content-Type") != "application/zip" {
		t.Fatalf("form export = %d %s", rec.Code, rec.Header().Get("Content-Type"))
	}
	got, _ := unzip(t, rec.Body.Bytes())
	if got["kept.txt"] == nil {
		t.Errorf("the export holds no kept.txt: %v", got)
	}
	if rec := post(url2values("garbage")); rec.Code != http.StatusUnauthorized {
		t.Errorf("bad token = %d", rec.Code)
	}
	// The role check is the endpoint's: a signed-in user from another workspace is refused.
	if rec := post(url2values(strings.TrimPrefix(w.outsider, "Bearer "))); rec.Code != http.StatusForbidden {
		t.Errorf("outsider = %d", rec.Code)
	}
}

func url2values(token string) url.Values { return url.Values{"token": {token}} }

// unzip reads an archive into name -> file.
func unzip(t *testing.T, data []byte) (map[string]*zip.File, []string) {
	t.Helper()
	zr, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		t.Fatalf("not a zip: %v", err)
	}
	got := map[string]*zip.File{}
	var names []string
	for _, f := range zr.File {
		got[f.Name] = f
		names = append(names, f.Name)
	}
	sort.Strings(names)
	return got, names
}

func contentOf(t *testing.T, f *zip.File) []byte {
	t.Helper()
	rc, err := f.Open()
	if err != nil {
		t.Fatal(err)
	}
	defer rc.Close()
	data, err := io.ReadAll(rc)
	if err != nil {
		t.Fatal(err)
	}
	return data
}

func (w *world) zip(token string, ids ...string) *httptest.ResponseRecorder {
	return w.s.Do(testutil.Request{Method: "POST", URL: "/api/download/zip", Token: token, Body: `{"ids":["` + strings.Join(ids, `","`) + `"]}`})
}

func TestZipOfAMixedSelectionUnpacksToTheSameTree(t *testing.T) {
	w := newWorld(t)
	docs := w.item("", "Docs", types.TypeFolder)
	inner := w.item(docs.Id, "Inner", types.TypeFolder)
	w.item(docs.Id, "Empty", types.TypeFolder)
	top := w.item(docs.Id, "Top.dpage", types.TypePage)
	w.setDoc(top, `{"b":{"type":"Paragraph","value":[{"children":[{"text":"hello"}]}],"meta":{"order":0}}}`)
	board := w.item(inner.Id, "Deep.dboard", types.TypeWhiteboard)
	w.setDoc(board, `{"elements":{"e1":{"type":"rectangle","id":"e1","version":1}},"appState":{},"files":{}}`)
	large := noise(5 << 20)
	w.file(inner.Id, "large.bin", large)
	text := bytes.Repeat([]byte("compressible text "), 5000)
	w.file(inner.Id, "words.txt", text)
	image := w.item("", "picture.png", types.TypeFile)
	pngBytes := append([]byte("\x89PNG\r\n\x1a\n"), bytes.Repeat([]byte{7}, 4000)...)
	imageBlob, err := w.store.Ingest(context.Background(), w.ws.Id, bytes.NewReader(pngBytes), "image/png")
	if err != nil {
		t.Fatal(err)
	}
	if err := w.s.App.RunInTransaction(func(tx core.App) error { return items.AddVersion(tx, image.Id, "", imageBlob, "image/png") }); err != nil {
		t.Fatal(err)
	}
	list := w.item("", "Todo.dtasks", types.TypeTasks)
	trashed := w.item(docs.Id, "Trashed.dpage", types.TypePage)
	if _, err := items.SoftDelete(w.s.App, trashed.Id); err != nil {
		t.Fatal(err)
	}

	// Docs holds Top.dpage; naming Top.dpage as well must not put it in twice.
	rec := w.zip(w.token, docs.Id, top.Id, image.Id, list.Id)
	if rec.Code != http.StatusOK {
		t.Fatalf("zip = %d %s", rec.Code, rec.Body.String())
	}
	if rec.Header().Get("Content-Type") != "application/zip" || !strings.HasPrefix(rec.Header().Get("Content-Disposition"), "attachment") {
		t.Errorf("headers = %v", rec.Header())
	}
	got, names := unzip(t, rec.Body.Bytes())
	want := []string{"Docs/", "Docs/Empty/", "Docs/Inner/", "Docs/Inner/Deep.dboard", "Docs/Inner/large.bin", "Docs/Inner/words.txt", "Docs/Top.dpage", "Todo.dtasks", "picture.png"}
	if strings.Join(names, "|") != strings.Join(want, "|") {
		t.Fatalf("entries:\n%s\nwant:\n%s", strings.Join(names, "\n"), strings.Join(want, "\n"))
	}

	if !bytes.Equal(contentOf(t, got["Docs/Inner/large.bin"]), large) || !bytes.Equal(contentOf(t, got["Docs/Inner/words.txt"]), text) {
		t.Error("file content differs")
	}
	if p := readPackage(t, contentOf(t, got["Docs/Top.dpage"])); p.Type != types.TypePage || !strings.Contains(string(p.Doc), "hello") {
		t.Errorf("page package = %s %s", p.Type, p.Doc)
	}
	if p := readPackage(t, contentOf(t, got["Docs/Inner/Deep.dboard"])); p.Type != types.TypeWhiteboard {
		t.Errorf("whiteboard package type = %s", p.Type)
	}
	if p := readPackage(t, contentOf(t, got["Todo.dtasks"])); p.Type != types.TypeTasks {
		t.Errorf("tasks package type = %s", p.Type)
	}
	// Media and packages are stored; text is deflated.
	for name, method := range map[string]uint16{"picture.png": zip.Store, "Docs/Top.dpage": zip.Store, "Docs/Inner/words.txt": zip.Deflate} {
		if got[name].Method != method {
			t.Errorf("%s: method %d, want %d", name, got[name].Method, method)
		}
	}
	if got["Docs/Inner/words.txt"].CompressedSize64 >= got["Docs/Inner/words.txt"].UncompressedSize64 {
		t.Error("text was not compressed")
	}
}

func TestZipNamesTheArchiveAfterASingleItemAndResolvesTopLevelClashes(t *testing.T) {
	w := newWorld(t)
	a := w.item("", "A", types.TypeFolder)
	b := w.item("", "B", types.TypeFolder)
	one := w.file(a.Id, "same.txt", []byte("one"))
	two := w.file(b.Id, "same.txt", []byte("two"))

	rec := w.zip(w.token, a.Id)
	if !strings.Contains(rec.Header().Get("Content-Disposition"), "A.zip") {
		t.Errorf("single folder: %q", rec.Header().Get("Content-Disposition"))
	}
	rec = w.zip(w.token, one.Id, two.Id)
	if !strings.Contains(rec.Header().Get("Content-Disposition"), "Drift-download-") {
		t.Errorf("several items: %q", rec.Header().Get("Content-Disposition"))
	}
	got, names := unzip(t, rec.Body.Bytes())
	if strings.Join(names, "|") != "same (2).txt|same.txt" {
		t.Fatalf("entries = %v", names)
	}
	if string(contentOf(t, got["same.txt"])) != "one" || string(contentOf(t, got["same (2).txt"])) != "two" {
		t.Error("a clash swapped or lost a file")
	}
}

func TestZipListsMissingContentInTheNotes(t *testing.T) {
	w := newWorld(t)
	w.file("", "ok.txt", []byte("fine"))
	bare := w.file("", "bare.bin", nil)
	ok := w.item("", "keep.txt", types.TypeFile)
	rec := w.zip(w.token, bare.Id, ok.Id)
	got, names := unzip(t, rec.Body.Bytes())
	if strings.Join(names, "|") != "EXPORT-NOTES.txt" {
		t.Fatalf("entries = %v", names)
	}
	if notes := string(contentOf(t, got["EXPORT-NOTES.txt"])); !strings.Contains(notes, "bare.bin") || !strings.Contains(notes, "keep.txt") {
		t.Errorf("notes = %q", notes)
	}
}

func TestZipErrors(t *testing.T) {
	w := newWorld(t)
	file := w.file("", "x.txt", []byte("x"))
	trashed := w.item("", "Gone.dpage", types.TypePage)
	if _, err := items.SoftDelete(w.s.App, trashed.Id); err != nil {
		t.Fatal(err)
	}
	other := testutil.CreateWorkspace(t, w.s.App, mustUser(t, w), "Other")
	foreign := testutil.CreateItem(t, w.s.App, other, "", "foreign.dpage", types.TypePage)

	cases := []struct {
		name, token, body string
		want              int
	}{
		{"anonymous", "", `{"ids":["` + file.Id + `"]}`, http.StatusUnauthorized},
		{"non-member", w.outsider, `{"ids":["` + file.Id + `"]}`, http.StatusForbidden},
		{"no ids", w.token, `{"ids":[]}`, http.StatusBadRequest},
		{"bad body", w.token, `nope`, http.StatusBadRequest},
		{"unknown item", w.token, `{"ids":["nope"]}`, http.StatusNotFound},
		{"trashed item", w.token, `{"ids":["` + trashed.Id + `"]}`, http.StatusNotFound},
		{"two workspaces", w.token, `{"ids":["` + file.Id + `","` + foreign.Id + `"]}`, http.StatusBadRequest},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			rec := w.s.Do(testutil.Request{Method: "POST", URL: "/api/download/zip", Token: c.token, Body: c.body})
			if rec.Code != c.want {
				t.Fatalf("status = %d, want %d: %s", rec.Code, c.want, rec.Body.String())
			}
		})
	}
}

func mustUser(t *testing.T, w *world) *core.Record {
	t.Helper()
	u, err := w.s.App.FindAuthRecordByEmail("users", "member@example.com")
	if err != nil {
		t.Fatal(err)
	}
	return u
}

// bulkFiles inserts folders*perFolder file rows (without bytes) directly, the way a large folder looks to the server.
func bulkFiles(t *testing.T, w *world, root string, folders, perFolder int) {
	t.Helper()
	var rootPath string
	if err := w.s.App.DB().NewQuery("SELECT path FROM items WHERE id = {:id}").Bind(dbx.Params{"id": root}).Row(&rootPath); err != nil {
		t.Fatal(err)
	}
	db := w.s.App.NonconcurrentDB().(*dbx.DB)
	err := db.Transactional(func(tx *dbx.Tx) error {
		for f := 0; f < folders; f++ {
			folder := fmt.Sprintf("bulk%011d", f)
			folderPath := rootPath + root + "/"
			if _, err := tx.NewQuery(`INSERT INTO items (id, workspace, type, parent, name, path, created, updated) VALUES ({:id}, {:ws}, 'folder', {:p}, {:n}, {:path}, '', '')`).
				Bind(dbx.Params{"id": folder, "ws": w.ws.Id, "p": root, "n": "folder " + fmt.Sprint(f), "path": folderPath}).Execute(); err != nil {
				return err
			}
			for i := 0; i < perFolder; i++ {
				if _, err := tx.NewQuery(`INSERT INTO items (id, workspace, type, parent, name, path, created, updated) VALUES ({:id}, {:ws}, 'file', {:p}, {:n}, {:path}, '', '')`).
					Bind(dbx.Params{"id": fmt.Sprintf("f%05d%09d", f, i), "ws": w.ws.Id, "p": folder, "n": fmt.Sprintf("file %d.bin", i), "path": folderPath + folder + "/"}).Execute(); err != nil {
					return err
				}
			}
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
}

func TestZipStartsStreamingWithinBudgetOnALargeFolder(t *testing.T) {
	w := newWorld(t)
	big := w.item("", "Big", types.TypeFolder)
	bulkFiles(t, w, big.Id, 100, 100) // 10,000 files in 100 subfolders
	srv := httptest.NewServer(w.s.Handler())
	defer srv.Close()

	req, _ := http.NewRequest(http.MethodPost, srv.URL+"/api/download/zip", strings.NewReader(`{"ids":["`+big.Id+`"]}`))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", w.token)

	start := time.Now()
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	var first [1]byte
	if _, err := io.ReadFull(resp.Body, first[:]); err != nil {
		t.Fatal(err)
	}
	ttfb := time.Since(start)
	t.Logf("time to first byte on 10,000 items: %v", ttfb)
	if ttfb > 300*time.Millisecond {
		t.Errorf("first byte after %v, budget 300 ms", ttfb)
	}
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("status %d", resp.StatusCode)
	}
	rest, err := io.ReadAll(resp.Body)
	if err != nil {
		t.Fatal(err)
	}
	_, names := unzip(t, append(first[:], rest...))
	// 101 folders, plus the notes file for the 10,000 files that have no bytes.
	if len(names) != 102 {
		t.Errorf("%d entries, want 102", len(names))
	}
}
