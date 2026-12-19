// @file static_test.go
// @description Tests that the shell answers /index.html itself, and the choice of the build's precompressed copies by Accept-Encoding.
package server

import (
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"testing/fstest"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	kitstatic "github.com/jessevl/frameer/go/static"
)

// The service worker precaches /index.html; a redirect there would be cached and break every navigation it answers.
func TestIndexHTMLIsServedNotRedirected(t *testing.T) {
	fsys := fstest.MapFS{"index.html": {Data: []byte("<!doctype html><title>Drift</title>")}}
	handler := staticHandler(fsys)
	for _, target := range []string{"/index.html", "/", "/drive/photos"} {
		rec := httptest.NewRecorder()
		e := &core.RequestEvent{}
		e.Request = httptest.NewRequest(http.MethodGet, target, nil)
		e.Response = rec
		if err := handler(e); err != nil {
			t.Fatalf("%s: %v", target, err)
		}
		if rec.Code != http.StatusOK {
			t.Errorf("%s: status %d, want 200 (Location %q)", target, rec.Code, rec.Header().Get("Location"))
		}
		if !strings.Contains(rec.Body.String(), "<title>Drift</title>") {
			t.Errorf("%s: body %q is not the shell", target, rec.Body.String())
		}
	}
}

func serveStatic(t *testing.T, handler func(*core.RequestEvent) error, target string, header map[string]string) *httptest.ResponseRecorder {
	t.Helper()
	rec := httptest.NewRecorder()
	e := &core.RequestEvent{}
	e.Request = httptest.NewRequest(http.MethodGet, target, nil)
	e.Request.SetPathValue("path", strings.TrimPrefix(target, "/")) // as the router's "/{path...}" sets it
	for k, v := range header {
		e.Request.Header.Set(k, v)
	}
	e.Response = rec
	if err := handler(e); err != nil {
		t.Fatalf("%s: %v", target, err)
	}
	return rec
}

// The build writes .br and .gz copies; the server sends the best one the browser accepts, with the type of the
// original file, the immutable policy of a hashed asset and Vary, and the plain file otherwise.
func TestPrecompressedAssets(t *testing.T) {
	fsys := fstest.MapFS{
		"index.html":                {Data: []byte("<!doctype html>")},
		"assets/engine-abc.wasm":    {Data: []byte("raw wasm")},
		"assets/engine-abc.wasm.br": {Data: []byte("brotli wasm")},
		"assets/engine-abc.wasm.gz": {Data: []byte("gzip wasm")},
		"assets/main-abc.js":        {Data: []byte("raw js")},
		"assets/main-abc.js.gz":     {Data: []byte("gzip js")},
		"assets/font-abc.woff2":     {Data: []byte("font")},
		"assets/font-abc.woff2.br":  {Data: []byte("never sent")},
		"assets/style-abc.css":      {Data: []byte("raw css")},
	}
	handler := staticHandler(fsys)
	cases := []struct {
		target, accept, wantBody, wantEncoding, wantType string
	}{
		{"/assets/engine-abc.wasm", "gzip, deflate, br, zstd", "brotli wasm", "br", "application/wasm"},
		{"/assets/engine-abc.wasm", "gzip", "gzip wasm", "gzip", "application/wasm"},
		{"/assets/engine-abc.wasm", "br;q=0, gzip;q=0.5", "gzip wasm", "gzip", "application/wasm"},
		{"/assets/engine-abc.wasm", "", "raw wasm", "", "application/wasm"},
		{"/assets/engine-abc.wasm", "identity", "raw wasm", "", "application/wasm"},
		{"/assets/engine-abc.wasm", "*", "brotli wasm", "br", "application/wasm"},
		{"/assets/main-abc.js", "br, gzip", "gzip js", "gzip", "text/javascript; charset=utf-8"},
		{"/assets/style-abc.css", "br, gzip", "raw css", "", "text/css; charset=utf-8"},
		{"/assets/font-abc.woff2", "br, gzip", "font", "", "font/woff2"},
	}
	for _, c := range cases {
		rec := serveStatic(t, handler, c.target, map[string]string{"Accept-Encoding": c.accept})
		if rec.Code != http.StatusOK || rec.Body.String() != c.wantBody {
			t.Errorf("%s with %q: %d %q, want %q", c.target, c.accept, rec.Code, rec.Body.String(), c.wantBody)
		}
		if got := rec.Header().Get("Content-Encoding"); got != c.wantEncoding {
			t.Errorf("%s with %q: Content-Encoding %q, want %q", c.target, c.accept, got, c.wantEncoding)
		}
		if got := rec.Header().Get("Content-Type"); !strings.HasPrefix(got, strings.Split(c.wantType, ";")[0]) {
			t.Errorf("%s with %q: Content-Type %q, want %q", c.target, c.accept, got, c.wantType)
		}
		if got, want := rec.Header().Get("Content-Length"), strconv.Itoa(len(c.wantBody)); c.wantEncoding != "" && got != want {
			t.Errorf("%s with %q: Content-Length %q, want %q", c.target, c.accept, got, want)
		}
		if got := rec.Header().Get("Cache-Control"); got != kitstatic.CacheImmutable {
			t.Errorf("%s: Cache-Control %q", c.target, got)
		}
		if c.target != "/assets/font-abc.woff2" && rec.Header().Get("Vary") != "Accept-Encoding" {
			t.Errorf("%s with %q: Vary %q", c.target, c.accept, rec.Header().Get("Vary"))
		}
	}

	// A Range request gets the plain bytes it can index into.
	rec := serveStatic(t, handler, "/assets/engine-abc.wasm", map[string]string{"Accept-Encoding": "br", "Range": "bytes=0-2"})
	if rec.Header().Get("Content-Encoding") != "" || rec.Body.String() != "raw" {
		t.Errorf("range: encoding %q body %q", rec.Header().Get("Content-Encoding"), rec.Body.String())
	}
}

func TestAcceptsEncoding(t *testing.T) {
	cases := []struct {
		header, coding string
		want           bool
	}{
		{"gzip, deflate, br", "br", true},
		{"gzip, deflate", "br", false},
		{"br;q=0", "br", false},
		{"BR ; q=0.1", "br", true},
		{"*;q=0, gzip", "br", false},
		{"*", "gzip", true},
		{"br;q=0, *", "br", false},
		{"", "gzip", false},
	}
	for _, c := range cases {
		if got := acceptsEncoding(c.header, c.coding); got != c.want {
			t.Errorf("acceptsEncoding(%q, %q) = %v, want %v", c.header, c.coding, got, c.want)
		}
	}
}
