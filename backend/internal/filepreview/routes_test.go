// @file routes_test.go
// @description Tests the preview endpoints against a temporary PocketBase app: the file source, the zip listing, comic pages in reading order (header and blob-token access), and refusals for outsiders, non-zip files and bad page numbers.
package filepreview_test

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"image"
	"image/color"
	"image/png"
	"net/http"
	"testing"
	"time"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tests"

	"drift/internal/blobs"
	"drift/internal/filepreview"
	"drift/internal/items"
	"drift/internal/testutil"
	"drift/internal/workspaces"
)

type world struct {
	t               *testing.T
	s               *testutil.Server
	store           *blobs.Store
	ws              *core.Record
	token, outsider string
	userID          string
}

func newWorld(t *testing.T) *world {
	var store *blobs.Store
	s := testutil.NewServer(t, func(app *tests.TestApp) {
		workspaces.RegisterHooks(app)
		items.RegisterHooks(app)
		store = blobs.NewStore(app)
		app.OnServe().BindFunc(func(se *core.ServeEvent) error {
			filepreview.RegisterRoutes(se.Router, store)
			return se.Next()
		})
	})
	user := testutil.CreateUser(t, s.App, "member@example.com")
	other := testutil.CreateUser(t, s.App, "outsider@example.com")
	return &world{t: t, s: s, store: store, ws: testutil.CreateWorkspace(t, s.App, user, "Team"), userID: user.Id,
		token: testutil.Token(t, user), outsider: testutil.Token(t, other)}
}

// file stores the bytes as a new file and returns its id and hash.
func (w *world) file(name, mime string, data []byte) (id, sha string) {
	w.t.Helper()
	b, err := w.store.Ingest(context.Background(), w.ws.Id, bytes.NewReader(data), mime)
	if err != nil {
		w.t.Fatal(err)
	}
	err = w.s.App.RunInTransaction(func(tx core.App) error {
		var err error
		id, _, err = items.CreateFile(tx, items.NewFile{Workspace: w.ws.Id, Name: name, Mime: mime, Blob: b})
		return err
	})
	if err != nil {
		w.t.Fatal(err)
	}
	return id, b.SHA256
}

func pngBytes(width, height int, shade uint8) []byte {
	img := image.NewNRGBA(image.Rect(0, 0, width, height))
	for y := 0; y < height; y++ {
		for x := 0; x < width; x++ {
			img.Set(x, y, color.NRGBA{R: shade, G: uint8(x), B: uint8(y), A: 255})
		}
	}
	var out bytes.Buffer
	if err := png.Encode(&out, img); err != nil {
		panic(err)
	}
	return out.Bytes()
}

// zipOf builds an archive with the entries in the given order.
func zipOf(t *testing.T, entries ...[2]any) []byte {
	t.Helper()
	var out bytes.Buffer
	zw := zip.NewWriter(&out)
	for _, e := range entries {
		w, err := zw.Create(e[0].(string))
		if err != nil {
			t.Fatal(err)
		}
		if _, err := w.Write(e[1].([]byte)); err != nil {
			t.Fatal(err)
		}
	}
	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}
	return out.Bytes()
}

func (w *world) get(url, token string) (int, []byte, http.Header) {
	rec := w.s.Get(url, token)
	return rec.Code, rec.Body.Bytes(), rec.Header()
}

func TestSourceNamesTheCurrentContent(t *testing.T) {
	w := newWorld(t)
	id, sha := w.file("notes.txt", "text/plain", []byte("hello"))

	code, body, _ := w.get("/api/items/"+id+"/source", w.token)
	if code != http.StatusOK {
		t.Fatalf("status %d: %s", code, body)
	}
	var got struct {
		SHA, Mime, Name string
		Size            int64
		Thumbs          map[string]string
	}
	if err := json.Unmarshal(body, &got); err != nil {
		t.Fatal(err)
	}
	if got.SHA != sha || got.Mime != "text/plain" || got.Size != 5 || got.Name != "notes.txt" || got.Thumbs == nil {
		t.Errorf("source = %+v", got)
	}

	if code, _, _ := w.get("/api/items/"+id+"/source", w.outsider); code != http.StatusForbidden {
		t.Errorf("outsider: status %d, want 403", code)
	}
	if code, _, _ := w.get("/api/items/"+id+"/source", ""); code != http.StatusUnauthorized {
		t.Errorf("anonymous: status %d, want 401", code)
	}
	if code, _, _ := w.get("/api/items/nosuchitem0000/source", w.token); code != http.StatusNotFound {
		t.Errorf("missing: status %d, want 404", code)
	}
}

func TestArchiveListsEntries(t *testing.T) {
	w := newWorld(t)
	data := zipOf(t, [2]any{"docs/a.txt", []byte("aaaa")}, [2]any{"docs/b/c.png", pngBytes(4, 4, 1)}, [2]any{"readme.md", []byte("# hi")})
	id, sha := w.file("bundle.zip", "application/zip", data)

	code, body, _ := w.get("/api/items/"+id+"/archive", w.token)
	if code != http.StatusOK {
		t.Fatalf("status %d: %s", code, body)
	}
	var got filepreview.Listing
	if err := json.Unmarshal(body, &got); err != nil {
		t.Fatal(err)
	}
	if got.Total != 3 || len(got.Entries) != 3 || got.Pages != 1 {
		t.Fatalf("listing = %+v", got)
	}
	if got.Entries[0].Path != "docs/a.txt" || got.Entries[0].Size != 4 || got.Entries[0].Dir {
		t.Errorf("first entry = %+v", got.Entries[0])
	}

	if code, _, _ := w.get("/api/items/"+id+"/archive", w.outsider); code != http.StatusForbidden {
		t.Errorf("outsider: status %d, want 403", code)
	}
	// A request that repeats the ETag costs no listing.
	rec := w.s.Do(testutil.Request{Method: http.MethodGet, URL: "/api/items/" + id + "/archive", Token: w.token, Headers: map[string]string{"If-None-Match": `"` + sha + `"`}})
	if rec.Code != http.StatusNotModified {
		t.Errorf("conditional request: status %d, want 304", rec.Code)
	}
}

func TestArchiveRefusesWhatIsNotAZip(t *testing.T) {
	w := newWorld(t)
	id, _ := w.file("fake.zip", "application/zip", []byte("this is not a zip file at all"))
	if code, _, _ := w.get("/api/items/"+id+"/archive", w.token); code != http.StatusUnsupportedMediaType {
		t.Errorf("status %d, want 415", code)
	}
}

func TestPagesComeInReadingOrderAndAcceptABlobToken(t *testing.T) {
	w := newWorld(t)
	// Written out of order; page2 must come before page10, and the metadata files are no pages.
	data := zipOf(t,
		[2]any{"book/page10.png", pngBytes(30, 10, 10)},
		[2]any{"book/page2.png", pngBytes(20, 40, 2)},
		[2]any{"__MACOSX/book/._page2.png", []byte("junk")},
		[2]any{"book/notes.txt", []byte("not a page")},
		[2]any{"book/page1.png", pngBytes(50, 50, 1)},
	)
	id, sha := w.file("comic.cbz", "application/vnd.comicbook+zip", data)

	_, body, _ := w.get("/api/items/"+id+"/archive", w.token)
	var listing filepreview.Listing
	if err := json.Unmarshal(body, &listing); err != nil || listing.Pages != 3 {
		t.Fatalf("pages = %d, err %v", listing.Pages, err)
	}

	size := func(url, token string) (int, int, int) {
		code, body, header := w.get(url, token)
		if code != http.StatusOK {
			return code, 0, 0
		}
		if header.Get("Content-Type") != "image/webp" || !bytes.HasPrefix(body, []byte("RIFF")) {
			t.Fatalf("%s: not a WebP (%s)", url, header.Get("Content-Type"))
		}
		cfg, _, err := image.DecodeConfig(bytes.NewReader(body))
		if err != nil {
			t.Fatalf("%s: %v", url, err)
		}
		return code, cfg.Width, cfg.Height
	}
	// Page 1 is 50×50, page 2 is page2.png (20×40) and page 3 is page10.png (30×10).
	for n, want := range map[int][2]int{1: {50, 50}, 2: {20, 40}, 3: {30, 10}} {
		code, width, height := size(fmt.Sprintf("/api/items/%s/pages/%d.webp", id, n), w.token)
		if code != http.StatusOK || width != want[0] || height != want[1] {
			t.Errorf("page %d: status %d, %d×%d, want %v", n, code, width, height, want)
		}
	}

	// An <img> carries a blob token for the file's hash instead of a header.
	token, err := blobs.MintToken(w.s.App, w.userID, sha, time.Now().Add(time.Hour))
	if err != nil {
		t.Fatal(err)
	}
	if code, _, _ := size("/api/items/"+id+"/pages/1.webp?t="+token, ""); code != http.StatusOK {
		t.Errorf("with a token: status %d, want 200", code)
	}
	other, err := blobs.MintToken(w.s.App, w.userID, sha[:63]+"0", time.Now().Add(time.Hour))
	if err != nil {
		t.Fatal(err)
	}
	if code, _, _ := size("/api/items/"+id+"/pages/1.webp?t="+other, ""); code != http.StatusUnauthorized {
		t.Errorf("token for another file: status %d, want 401", code)
	}
	if code, _, _ := size("/api/items/"+id+"/pages/1.webp", ""); code != http.StatusUnauthorized {
		t.Errorf("anonymous: status %d, want 401", code)
	}
	if code, _, _ := size("/api/items/"+id+"/pages/1.webp", w.outsider); code != http.StatusForbidden {
		t.Errorf("outsider: status %d, want 403", code)
	}
	for _, bad := range []string{"4.webp", "0.webp", "x.webp"} {
		if code, _, _ := size("/api/items/"+id+"/pages/"+bad, w.token); code != http.StatusNotFound {
			t.Errorf("page %s: status %d, want 404", bad, code)
		}
	}
}
