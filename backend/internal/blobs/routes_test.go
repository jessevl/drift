// @file routes_test.go
// @description Tests the blob endpoints: upload, token issuing, and download (Range, expiry, outsiders, variants, headers).
package blobs_test

import (
	"bytes"
	"encoding/json"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tests"

	"drift/internal/blobs"
	"drift/internal/testutil"
	"drift/internal/workspaces"
)

type web struct {
	*env
	s                *testutil.Server
	member, outsider *core.Record
}

func newWeb(t *testing.T) *web {
	t.Helper()
	var store *blobs.Store
	s := testutil.NewServer(t, func(app *tests.TestApp) {
		workspaces.RegisterHooks(app)
		store = blobs.NewStore(app)
		app.OnServe().BindFunc(func(se *core.ServeEvent) error {
			blobs.RegisterRoutes(se.Router, store)
			return se.Next()
		})
	})
	member := testutil.CreateUser(t, s.App, "member@example.com")
	outsider := testutil.CreateUser(t, s.App, "outsider@example.com")
	testutil.CreateWorkspace(t, s.App, outsider, "Elsewhere")
	ws := testutil.CreateWorkspace(t, s.App, member, "Team")
	return &web{env: &env{t: t, app: s.App, store: store, user: member, ws: ws}, s: s, member: member, outsider: outsider}
}

// reference makes the blob readable: an item with a file version pointing at it.
func (w *web) reference(b *blobs.Blob) {
	w.t.Helper()
	item := testutil.CreateItem(w.t, w.app, w.ws, "", "f-"+b.SHA256[:6]+".bin", "file")
	_, err := w.app.DB().NewQuery(`INSERT INTO file_versions (id, item, blob, size, created) VALUES ({:id}, {:item}, {:blob}, {:size}, '')`).
		Bind(dbx.Params{"id": core.GenerateDefaultRandomId(), "item": item.Id, "blob": b.ID, "size": b.Size}).Execute()
	if err != nil {
		w.t.Fatal(err)
	}
}

func (w *web) get(path string, headers map[string]string) *httptest.ResponseRecorder {
	w.t.Helper()
	req := httptest.NewRequest(http.MethodGet, path, nil)
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	// Go through the server's mux with the request as built.
	return w.s.Do(testutil.Request{Method: http.MethodGet, URL: path, Token: headers["Authorization"], Headers: map[string]string{"Range": headers["Range"]}})
}

func (w *web) token(user *core.Record, sha string, exp time.Time) string {
	w.t.Helper()
	tok, err := blobs.MintToken(w.app, user.Id, sha, exp)
	if err != nil {
		w.t.Fatal(err)
	}
	return tok
}

func TestDownload(t *testing.T) {
	w := newWeb(t)
	data := bytes.Repeat([]byte("0123456789"), 500)
	b := w.ingest(w.ws, data, "application/pdf")
	w.reference(b)
	url := "/api/blobs/" + b.SHA256

	t.Run("a member with a token gets the file with the right headers", func(t *testing.T) {
		rec := w.get(url+"?t="+w.token(w.member, b.SHA256, time.Now().Add(time.Hour)), nil)
		if rec.Code != 200 || !bytes.Equal(rec.Body.Bytes(), data) {
			t.Fatalf("status %d, %d bytes", rec.Code, rec.Body.Len())
		}
		h := rec.Header()
		if h.Get("Cache-Control") != "private, max-age=31536000, immutable" || h.Get("Content-Type") != "application/pdf" {
			t.Errorf("headers: %v", h)
		}
		if h.Get("ETag") != `"`+b.SHA256+`"` || !strings.HasPrefix(h.Get("Content-Disposition"), "inline;") {
			t.Errorf("headers: %v", h)
		}
		if !strings.Contains(h.Get("Content-Security-Policy"), "sandbox") {
			t.Errorf("uploads must be served sandboxed: %q", h.Get("Content-Security-Policy"))
		}
	})
	t.Run("range requests", func(t *testing.T) {
		rec := w.s.Do(testutil.Request{Method: "GET", URL: url + "?t=" + w.token(w.member, b.SHA256, time.Now().Add(time.Hour)), Headers: map[string]string{"Range": "bytes=0-99"}})
		if rec.Code != http.StatusPartialContent || !bytes.Equal(rec.Body.Bytes(), data[:100]) {
			t.Fatalf("status %d, %d bytes", rec.Code, rec.Body.Len())
		}
		if got := rec.Header().Get("Content-Range"); got != "bytes 0-99/5000" {
			t.Errorf("Content-Range = %q", got)
		}
		rec = w.s.Do(testutil.Request{Method: "GET", URL: url + "?t=" + w.token(w.member, b.SHA256, time.Now().Add(time.Hour)), Headers: map[string]string{"Range": "bytes=4900-"}})
		if rec.Code != http.StatusPartialContent || !bytes.Equal(rec.Body.Bytes(), data[4900:]) {
			t.Errorf("open-ended range: %d, %d bytes", rec.Code, rec.Body.Len())
		}
	})
	t.Run("a conditional request gets 304", func(t *testing.T) {
		rec := w.s.Do(testutil.Request{Method: "GET", URL: url + "?t=" + w.token(w.member, b.SHA256, time.Now().Add(time.Hour)), Headers: map[string]string{"If-None-Match": `"` + b.SHA256 + `"`}})
		if rec.Code != http.StatusNotModified {
			t.Errorf("status %d", rec.Code)
		}
	})
	t.Run("expired and forged tokens are 401", func(t *testing.T) {
		expired := w.token(w.member, b.SHA256, time.Now().Add(-time.Second))
		if rec := w.get(url+"?t="+expired, nil); rec.Code != http.StatusUnauthorized {
			t.Errorf("expired: %d", rec.Code)
		}
		good := w.token(w.member, b.SHA256, time.Now().Add(time.Hour))
		for name, tok := range map[string]string{"tampered": good[:len(good)-2] + "xx", "garbage": "nonsense", "empty payload": "."} {
			if rec := w.get(url+"?t="+tok, nil); rec.Code != http.StatusUnauthorized {
				t.Errorf("%s: %d", name, rec.Code)
			}
		}
		// A token for one blob does not open another.
		other := w.ingest(w.ws, []byte("other"), "")
		w.reference(other)
		if rec := w.get("/api/blobs/"+other.SHA256+"?t="+good, nil); rec.Code != http.StatusUnauthorized {
			t.Errorf("token reuse: %d", rec.Code)
		}
	})
	t.Run("an outsider's token is 403", func(t *testing.T) {
		rec := w.get(url+"?t="+w.token(w.outsider, b.SHA256, time.Now().Add(time.Hour)), nil)
		if rec.Code != http.StatusForbidden {
			t.Errorf("status %d", rec.Code)
		}
	})
	t.Run("an Authorization header works without a token", func(t *testing.T) {
		if rec := w.get(url, map[string]string{"Authorization": testutil.Token(t, w.member)}); rec.Code != 200 {
			t.Errorf("member: %d", rec.Code)
		}
		if rec := w.get(url, map[string]string{"Authorization": testutil.Token(t, w.outsider)}); rec.Code != http.StatusForbidden {
			t.Errorf("outsider: %d", rec.Code)
		}
		if rec := w.get(url, nil); rec.Code != http.StatusUnauthorized {
			t.Errorf("anonymous: %d", rec.Code)
		}
	})
	t.Run("an unreferenced blob is not readable even for its workspace", func(t *testing.T) {
		loose := w.ingest(w.ws, []byte("nobody points here"), "")
		if rec := w.get("/api/blobs/"+loose.SHA256+"?t="+w.token(w.member, loose.SHA256, time.Now().Add(time.Hour)), nil); rec.Code != http.StatusForbidden {
			t.Errorf("status %d", rec.Code)
		}
	})
	t.Run("a placeholder has no bytes yet", func(t *testing.T) {
		sha := shaOf([]byte("later"))
		var id string
		_ = w.app.RunInTransaction(func(tx core.App) error { id, _ = blobs.EnsureRow(tx, w.ws.Id, sha, time.Now()); return nil })
		w.reference(&blobs.Blob{ID: id, SHA256: sha})
		if rec := w.get("/api/blobs/"+sha+"?t="+w.token(w.member, sha, time.Now().Add(time.Hour)), nil); rec.Code != http.StatusNotFound {
			t.Errorf("status %d", rec.Code)
		}
	})
	t.Run("invalid hashes", func(t *testing.T) {
		if rec := w.get("/api/blobs/not-a-hash", nil); rec.Code != http.StatusNotFound {
			t.Errorf("status %d", rec.Code)
		}
	})
}

func TestDownloadVariantsAndDisposition(t *testing.T) {
	w := newWeb(t)
	img := w.ingest(w.ws, []byte("\x89PNG\r\n\x1a\nfake"), "image/png")
	w.reference(img)
	tok := w.token(w.member, img.SHA256, time.Now().Add(time.Hour))
	url := "/api/blobs/" + img.SHA256 + "?t=" + tok

	t.Run("a missing variant falls back to the original", func(t *testing.T) {
		rec := w.get(url+"&v=m", nil)
		if rec.Code != 200 || rec.Header().Get("X-Drift-Variant") != "original" || rec.Header().Get("Content-Type") != "image/png" {
			t.Errorf("%d %v", rec.Code, rec.Header())
		}
	})
	t.Run("an existing variant is served as WebP", func(t *testing.T) {
		fs, _ := w.app.NewFilesystem()
		_ = fs.Upload([]byte("RIFFxxxxWEBPvariant"), blobs.VariantKey(img.SHA256, "m"))
		fs.Close()
		rec := w.get(url+"&v=m", nil)
		if rec.Code != 200 || rec.Header().Get("X-Drift-Variant") != "m" || rec.Header().Get("Content-Type") != "image/webp" || rec.Body.String() != "RIFFxxxxWEBPvariant" {
			t.Errorf("%d %v %q", rec.Code, rec.Header(), rec.Body.String())
		}
	})
	t.Run("unknown variants are ignored", func(t *testing.T) {
		rec := w.get(url+"&v=../../etc", nil)
		if rec.Code != 200 || rec.Header().Get("X-Drift-Variant") != "" {
			t.Errorf("%d %v", rec.Code, rec.Header())
		}
	})
	t.Run("download=1 forces an attachment and the name is sanitised", func(t *testing.T) {
		rec := w.get(url+`&download=1&name=a%22b%2Fc%0Ad%C3%A9.png`, nil)
		cd := rec.Header().Get("Content-Disposition")
		if !strings.HasPrefix(cd, `attachment; filename="a_b_c_d_.png"`) || !strings.Contains(cd, "filename*=UTF-8''") || strings.ContainsAny(cd, "\n\r") {
			t.Errorf("Content-Disposition = %q", cd)
		}
	})
	t.Run("scriptable types never render inline", func(t *testing.T) {
		svg := w.ingest(w.ws, []byte("<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>"), "image/svg+xml")
		html := w.ingest(w.ws, []byte("<html><script>alert(1)</script></html>"), "text/html")
		w.reference(svg)
		w.reference(html)
		for _, b := range []*blobs.Blob{svg, html} {
			rec := w.get("/api/blobs/"+b.SHA256+"?t="+w.token(w.member, b.SHA256, time.Now().Add(time.Hour)), nil)
			if !strings.HasPrefix(rec.Header().Get("Content-Disposition"), "attachment") {
				t.Errorf("%s served inline", b.Mime)
			}
		}
	})
}

func TestIssueTokens(t *testing.T) {
	w := newWeb(t)
	mine := w.ingest(w.ws, []byte("mine"), "")
	w.reference(mine)
	loose := w.ingest(w.ws, []byte("unreferenced"), "")
	unknown := shaOf([]byte("never uploaded"))

	post := func(user *core.Record, body string) (int, map[string]any) {
		rec := w.s.Do(testutil.Request{Method: "POST", URL: "/api/blobs/tokens", Token: testutil.Token(t, user), Body: body})
		var out map[string]any
		_ = json.Unmarshal(rec.Body.Bytes(), &out)
		return rec.Code, out
	}

	code, out := post(w.member, `{"hashes":["`+mine.SHA256+`","`+loose.SHA256+`","`+unknown+`"]}`)
	tokens := out["tokens"].(map[string]any)
	if code != 200 || len(tokens) != 1 || tokens[mine.SHA256] == nil {
		t.Fatalf("%d %v", code, out)
	}
	// The issued token works.
	if rec := w.get("/api/blobs/"+mine.SHA256+"?t="+tokens[mine.SHA256].(string), nil); rec.Code != 200 {
		t.Errorf("issued token rejected: %d", rec.Code)
	}
	if _, out := post(w.outsider, `{"hashes":["`+mine.SHA256+`"]}`); len(out["tokens"].(map[string]any)) != 0 {
		t.Errorf("an outsider got a token: %v", out)
	}
	for _, bad := range []string{`{}`, `{"hashes":[]}`, `{"hashes":["nope"]}`, `nonsense`} {
		if code, _ := post(w.member, bad); code != http.StatusBadRequest {
			t.Errorf("%s: %d", bad, code)
		}
	}
	many := make([]string, 201)
	for i := range many {
		many[i] = unknown
	}
	b, _ := json.Marshal(map[string]any{"hashes": many})
	if code, _ := post(w.member, string(b)); code != http.StatusBadRequest {
		t.Errorf("201 hashes: %d", code)
	}
	if rec := w.s.Do(testutil.Request{Method: "POST", URL: "/api/blobs/tokens", Body: `{"hashes":["` + unknown + `"]}`}); rec.Code != http.StatusUnauthorized {
		t.Errorf("anonymous: %d", rec.Code)
	}
}

func multipartBody(t *testing.T, fields [][2]string, file []byte, mime string, fileFirst bool) (*bytes.Buffer, string) {
	t.Helper()
	var buf bytes.Buffer
	mw := multipart.NewWriter(&buf)
	writeFile := func() {
		h := make(map[string][]string)
		h["Content-Disposition"] = []string{`form-data; name="file"; filename="x.bin"`}
		h["Content-Type"] = []string{mime}
		part, _ := mw.CreatePart(h)
		part.Write(file)
	}
	if fileFirst {
		writeFile()
	}
	for _, f := range fields {
		_ = mw.WriteField(f[0], f[1])
	}
	if !fileFirst {
		writeFile()
	}
	mw.Close()
	return &buf, mw.FormDataContentType()
}

func TestUpload(t *testing.T) {
	w := newWeb(t)
	post := func(user *core.Record, body io.Reader, contentType string) *httptest.ResponseRecorder {
		b, _ := io.ReadAll(body)
		return w.s.Do(testutil.Request{Method: "POST", URL: "/api/blobs", Token: testutil.Token(t, user), Body: string(b), ContentType: contentType})
	}
	data := []byte("inline image bytes")

	t.Run("a member uploads", func(t *testing.T) {
		body, ct := multipartBody(t, [][2]string{{"workspace", w.ws.Id}}, data, "image/png", false)
		rec := post(w.member, body, ct)
		var out struct {
			SHA  string `json:"sha"`
			Size int64  `json:"size"`
			Mime string `json:"mime"`
		}
		_ = json.Unmarshal(rec.Body.Bytes(), &out)
		if rec.Code != 200 || out.SHA != shaOf(data) || out.Size != int64(len(data)) || out.Mime != "image/png" {
			t.Fatalf("%d %s", rec.Code, rec.Body)
		}
		if !w.stored(blobs.Key(out.SHA)) {
			t.Error("not stored")
		}
	})
	t.Run("a non-member is refused and nothing is stored", func(t *testing.T) {
		secret := []byte("outsider upload")
		body, ct := multipartBody(t, [][2]string{{"workspace", w.ws.Id}}, secret, "text/plain", false)
		if rec := post(w.outsider, body, ct); rec.Code != http.StatusForbidden {
			t.Errorf("status %d", rec.Code)
		}
		if w.stored(blobs.Key(shaOf(secret))) {
			t.Error("bytes of a refused upload were stored")
		}
	})
	t.Run("the workspace field must come first", func(t *testing.T) {
		body, ct := multipartBody(t, [][2]string{{"workspace", w.ws.Id}}, data, "image/png", true)
		if rec := post(w.member, body, ct); rec.Code != http.StatusBadRequest {
			t.Errorf("status %d", rec.Code)
		}
	})
	t.Run("not multipart", func(t *testing.T) {
		if rec := post(w.member, strings.NewReader("{}"), "application/json"); rec.Code != http.StatusBadRequest {
			t.Errorf("status %d", rec.Code)
		}
	})
	t.Run("size limit", func(t *testing.T) {
		w.store.MaxUpload = 100
		defer func() { w.store.MaxUpload = blobs.MaxInlineUpload }()
		body, ct := multipartBody(t, [][2]string{{"workspace", w.ws.Id}}, bytes.Repeat([]byte("x"), 101), "image/png", false)
		if rec := post(w.member, body, ct); rec.Code != http.StatusRequestEntityTooLarge {
			t.Errorf("101 bytes: %d", rec.Code)
		}
		body, ct = multipartBody(t, [][2]string{{"workspace", w.ws.Id}}, bytes.Repeat([]byte("y"), 100), "image/png", false)
		if rec := post(w.member, body, ct); rec.Code != 200 {
			t.Errorf("exactly 100 bytes: %d", rec.Code)
		}
	})
	t.Run("anonymous", func(t *testing.T) {
		rec := w.s.Do(testutil.Request{Method: "POST", URL: "/api/blobs"})
		if rec.Code != http.StatusUnauthorized {
			t.Errorf("status %d", rec.Code)
		}
	})
}
