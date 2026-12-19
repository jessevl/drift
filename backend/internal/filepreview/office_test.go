// @file office_test.go
// @description Tests the outline and entry endpoints against a temporary PocketBase app: the outline of a presentation and a text document, refusals (outsider, not an Office file, not a zip), and entries served as sandboxed attachments by exact path, through a header or a blob token, with encrypted entries refused.
package filepreview_test

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/blobs"
	"drift/internal/filepreview"
)

const (
	pptxSlide = `<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p:cSld><p:spTree>` +
		`<p:sp><p:nvSpPr><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:txBody><a:p><a:r><a:t>Quarterly plan</a:t></a:r></a:p></p:txBody></p:sp>` +
		`</p:spTree></p:cSld></p:sld>`
	odtContent = `<office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0">` +
		`<office:body><office:text><text:h text:outline-level="1">Report</text:h><text:p>Body &amp; soul</text:p></office:text></office:body></office:document-content>`
)

func TestOutlineOfAPresentationAndADocument(t *testing.T) {
	w := newWorld(t)
	deck, _ := w.file("deck.pptx", "application/vnd.openxmlformats-officedocument.presentationml.presentation",
		zipOf(t, [2]any{"ppt/slides/slide1.xml", []byte(pptxSlide)}))
	doc, _ := w.file("letter.odt", "application/vnd.oasis.opendocument.text", zipOf(t, [2]any{"content.xml", []byte(odtContent)}))

	code, body, header := w.get("/api/items/"+deck+"/outline", w.token)
	if code != http.StatusOK {
		t.Fatalf("pptx: status %d: %s", code, body)
	}
	var slides struct {
		Kind   string
		Total  int
		Slides []struct {
			Title  string
			Text   []string
			Images []string
		}
	}
	if err := json.Unmarshal(body, &slides); err != nil {
		t.Fatal(err)
	}
	if slides.Kind != "slides" || slides.Total != 1 || slides.Slides[0].Title != "Quarterly plan" || slides.Slides[0].Text == nil {
		t.Errorf("outline = %s", body)
	}
	if !strings.Contains(header.Get("Cache-Control"), "immutable") || header.Get("ETag") == "" {
		t.Errorf("headers = %v", header)
	}

	code, body, _ = w.get("/api/items/"+doc+"/outline", w.token)
	if code != http.StatusOK || !strings.Contains(string(body), `<h1>Report</h1>`) || !strings.Contains(string(body), `Body &amp; soul`) {
		t.Errorf("odt: status %d: %s", code, body)
	}

	if code, _, _ := w.get("/api/items/"+deck+"/outline", w.outsider); code != http.StatusForbidden {
		t.Errorf("outsider: status %d, want 403", code)
	}
	if code, _, _ := w.get("/api/items/"+deck+"/outline", ""); code != http.StatusUnauthorized {
		t.Errorf("anonymous: status %d, want 401", code)
	}
	text, _ := w.file("notes.txt", "text/plain", []byte("hello"))
	if code, _, _ := w.get("/api/items/"+text+"/outline", w.token); code != http.StatusUnsupportedMediaType {
		t.Errorf("text file: status %d, want 415", code)
	}
	fake, _ := w.file("fake.pptx", "application/vnd.openxmlformats-officedocument.presentationml.presentation", []byte("not a zip"))
	if code, _, _ := w.get("/api/items/"+fake+"/outline", w.token); code != http.StatusUnsupportedMediaType {
		t.Errorf("not a zip: status %d, want 415", code)
	}
	empty, _ := w.file("empty.pptx", "application/vnd.openxmlformats-officedocument.presentationml.presentation", zipOf(t, [2]any{"readme.txt", []byte("x")}))
	if code, _, _ := w.get("/api/items/"+empty+"/outline", w.token); code != http.StatusUnsupportedMediaType && code != http.StatusUnprocessableEntity {
		t.Errorf("no slides: status %d, want 415 or 422", code)
	}
}

func TestEntryServesOneFileInsideASandbox(t *testing.T) {
	w := newWorld(t)
	png := pngBytes(8, 8, 3)
	id, sha := w.file("bundle.zip", "application/zip", zipOf(t,
		[2]any{"docs/guide.txt", []byte("guide text")},
		[2]any{"img/pic.png", png},
		[2]any{"bin/tool.exe", []byte("MZ")},
	))

	url := func(p string) string { return "/api/items/" + id + "/entry?path=" + p }
	code, body, header := w.get(url("docs/guide.txt"), w.token)
	if code != http.StatusOK || string(body) != "guide text" {
		t.Fatalf("text entry: status %d: %s", code, body)
	}
	if !strings.HasPrefix(header.Get("Content-Type"), "text/plain") || !strings.Contains(header.Get("Content-Disposition"), "attachment") ||
		!strings.Contains(header.Get("Content-Security-Policy"), "sandbox") || header.Get("X-Content-Type-Options") != "nosniff" {
		t.Errorf("headers = %v", header)
	}
	code, body, header = w.get(url("img/pic.png"), w.token)
	if code != http.StatusOK || header.Get("Content-Type") != "image/png" || len(body) != len(png) {
		t.Errorf("image entry: status %d, type %s, %d bytes", code, header.Get("Content-Type"), len(body))
	}
	if _, _, header = w.get(url("bin/tool.exe"), w.token); header.Get("Content-Type") != "application/octet-stream" {
		t.Errorf("unknown type served as %s", header.Get("Content-Type"))
	}

	// Only exact entry names exist: traversal and folders find nothing.
	for _, p := range []string{"../etc/passwd", "docs/../docs/guide.txt", "docs", "nothing.txt", "/docs/guide.txt"} {
		if code, _, _ := w.get(url(p), w.token); code != http.StatusNotFound {
			t.Errorf("path %q: status %d, want 404", p, code)
		}
	}
	if code, _, _ := w.get("/api/items/"+id+"/entry", w.token); code != http.StatusBadRequest {
		t.Errorf("no path: status %d, want 400", code)
	}

	token, err := blobs.MintToken(w.s.App, w.userID, sha, time.Now().Add(time.Hour))
	if err != nil {
		t.Fatal(err)
	}
	if code, _, _ := w.get(url("img/pic.png")+"&t="+token, ""); code != http.StatusOK {
		t.Errorf("with a token: status %d, want 200", code)
	}
	if code, _, _ := w.get(url("img/pic.png"), ""); code != http.StatusUnauthorized {
		t.Errorf("anonymous: status %d, want 401", code)
	}
	if code, _, _ := w.get(url("img/pic.png"), w.outsider); code != http.StatusForbidden {
		t.Errorf("outsider: status %d, want 403", code)
	}
	notZip, _ := w.file("plain.zip", "application/zip", []byte("nope"))
	if code, _, _ := w.get("/api/items/"+notZip+"/entry?path=a", w.token); code != http.StatusUnsupportedMediaType {
		t.Errorf("not a zip: status %d, want 415", code)
	}
}

func TestArchiveListingReportsEncryptedEntries(t *testing.T) {
	w := newWorld(t)
	data := zipOf(t, [2]any{"a.txt", []byte("aaaa")})
	// Set the "encrypted" flag bit in the central directory header (offset 8 of the header, after the PK\x01\x02 signature).
	at := strings.Index(string(data), "PK\x01\x02")
	data[at+8] |= 0x01
	id, _ := w.file("secret.zip", "application/zip", data)
	_, body, _ := w.get("/api/items/"+id+"/archive", w.token)
	var got filepreview.Listing
	if err := json.Unmarshal(body, &got); err != nil || !got.Encrypted {
		t.Fatalf("listing = %s (err %v)", body, err)
	}
	if code, _, _ := w.get("/api/items/"+id+"/entry?path=a.txt", w.token); code != http.StatusUnsupportedMediaType {
		t.Errorf("encrypted entry: status %d, want 415", code)
	}
}

func TestAudioInfoReadsTheStoredTags(t *testing.T) {
	w := newWorld(t)
	id, _ := w.file("song.mp3", "audio/mpeg", []byte("ID3 not read on request"))
	if _, err := w.s.App.DB().NewQuery(`UPDATE items SET meta = {:m} WHERE id = {:id}`).Bind(dbx.Params{"m": `{"audio":{"title":"Song","artist":"Band","year":1999},"width":1}`, "id": id}).Execute(); err != nil {
		t.Fatal(err)
	}
	code, body, _ := w.get("/api/items/"+id+"/audio-info", w.token)
	if code != http.StatusOK || !strings.Contains(string(body), `"title":"Song"`) || strings.Contains(string(body), "width") {
		t.Errorf("status %d: %s", code, body)
	}
	bare, _ := w.file("plain.mp3", "audio/mpeg", []byte("x"))
	if code, body, _ := w.get("/api/items/"+bare+"/audio-info", w.token); code != http.StatusOK || strings.TrimSpace(string(body)) != "{}" {
		t.Errorf("untagged: status %d: %s", code, body)
	}
	if code, _, _ := w.get("/api/items/"+id+"/audio-info", w.outsider); code != http.StatusForbidden {
		t.Errorf("outsider: status %d, want 403", code)
	}
}
