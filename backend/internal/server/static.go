// @file static.go
// @description Serves the built SPA with an index.html fallback and the cache policy: immutable hashed assets, revalidated everything else. Scripts, styles, WebAssembly, JSON and SVG go out as the build's brotli or gzip copy (`.br`, `.gz`, written by frontend/src/build/precompress.ts) when the browser accepts it.
// Ported from planneer@a73f6b2:backend/main.go (static serving, setRevalidateHeaders, setStaticAssetCacheHeaders)
//
// Only /assets/ (Vite's content-hashed output) is immutable; a missing file with an extension is a 404 instead of index.html, so a stale script URL fails loudly;
// unknown /api/ paths return a JSON 404 instead of the SPA. The PWA files (sw.js, manifest.webmanifest) are served like any other file, revalidated on every load.
// Used by: internal/server.
//
// The cache policy, the build directory lookup and the .webmanifest type are the kit's (frameer/go/static).
package server

import (
	"io"
	"io/fs"
	"net/http"
	"path"
	"strconv"
	"strings"

	"ganigeorgiev.com/pocketbase/pocketbase/apis"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	kitstatic "github.com/jessevl/frameer/go/static"
)

// staticHandler serves files from fsys. Paths without an extension are app routes and get index.html.
func staticHandler(fsys fs.FS) func(*core.RequestEvent) error {
	files := apis.Static(fsys, false)
	return func(e *core.RequestEvent) error {
		urlPath := e.Request.URL.Path
		if urlPath == "/api" || strings.HasPrefix(urlPath, "/api/") {
			return e.NotFoundError("The requested resource wasn't found.", nil)
		}

		e.Response.Header().Set("Cache-Control", kitstatic.CacheControl(urlPath))
		// The service worker precaches /index.html. The generic file handler answers that path with a redirect to "/",
		// and a precached response that arrived through a redirect breaks every navigation the worker answers with it.
		if urlPath == "/index.html" {
			return e.FileFS(fsys, "index.html")
		}
		if path.Ext(urlPath) != "" {
			if served, err := servePrecompressed(e, fsys, urlPath); served || err != nil {
				return err
			}
			return files(e)
		}
		// Public links, file requests and public forms are their own small bundle: it never loads the app shell, and the
		// link's token must not travel on in a Referer or into a search index.
		if strings.HasPrefix(urlPath, "/s/") || strings.HasPrefix(urlPath, "/r/") || strings.HasPrefix(urlPath, "/f/") {
			h := e.Response.Header()
			h.Set("Referrer-Policy", "no-referrer")
			h.Set("X-Robots-Tag", "noindex, nofollow")
			if _, err := fs.Stat(fsys, "share.html"); err == nil {
				return e.FileFS(fsys, "share.html")
			}
		}
		// The setup claim link (/claim/<token>) carries a token too: the same headers, with the app shell.
		if strings.HasPrefix(urlPath, "/claim/") {
			h := e.Response.Header()
			h.Set("Referrer-Policy", "no-referrer")
			h.Set("X-Robots-Tag", "noindex, nofollow")
		}
		return e.FileFS(fsys, "index.html")
	}
}

// precompressedTypes are the extensions the build writes .br and .gz copies of, with the type to answer with (Go's
// table lacks some of them or adds a charset the browser does not need for WebAssembly).
var precompressedTypes = map[string]string{
	".js":          "text/javascript; charset=utf-8",
	".mjs":         "text/javascript; charset=utf-8",
	".css":         "text/css; charset=utf-8",
	".wasm":        "application/wasm",
	".json":        "application/json",
	".svg":         "image/svg+xml",
	".html":        "text/html; charset=utf-8",
	".webmanifest": "application/manifest+json",
	".txt":         "text/plain; charset=utf-8",
}

// encodings are the precompressed copies, best first: the file suffix and the Content-Encoding it is sent with.
var encodings = []struct{ suffix, coding string }{{".br", "br"}, {".gz", "gzip"}}

// servePrecompressed answers with the brotli or gzip copy of a static file when the build has one and the request
// accepts it. It reports false (and writes nothing but Vary) when the plain file should be served instead.
// A Range request gets the plain file: the ranges a client asks for are offsets into the bytes it knows.
func servePrecompressed(e *core.RequestEvent, fsys fs.FS, urlPath string) (bool, error) {
	ctype, ok := precompressedTypes[strings.ToLower(path.Ext(urlPath))]
	if !ok {
		return false, nil
	}
	name := strings.TrimPrefix(path.Clean(urlPath), "/")
	if !fs.ValidPath(name) {
		return false, nil
	}
	h := e.Response.Header()
	// Caches in between must keep the encodings apart, also for the plain answer.
	h.Add("Vary", "Accept-Encoding")
	if e.Request.Header.Get("Range") != "" {
		return false, nil
	}
	accept := e.Request.Header.Get("Accept-Encoding")
	for _, enc := range encodings {
		if !acceptsEncoding(accept, enc.coding) {
			continue
		}
		f, err := fsys.Open(name + enc.suffix)
		if err != nil {
			continue
		}
		defer f.Close()
		info, err := f.Stat()
		seeker, seekable := f.(io.ReadSeeker)
		if err != nil || info.IsDir() || !seekable {
			continue
		}
		h.Set("Content-Type", ctype)
		h.Set("Content-Encoding", enc.coding)
		// http.ServeContent leaves the length out of an encoded answer; the browser wants it for its progress and cache.
		h.Set("Content-Length", strconv.FormatInt(info.Size(), 10))
		http.ServeContent(e.Response, e.Request, path.Base(name), info.ModTime(), seeker)
		return true, nil
	}
	return false, nil
}

// acceptsEncoding tells whether an Accept-Encoding header allows a content coding: listed by name (or as "*")
// with a quality above zero.
func acceptsEncoding(header, coding string) bool {
	wildcard := false
	for _, part := range strings.Split(header, ",") {
		token, params, _ := strings.Cut(part, ";")
		token = strings.ToLower(strings.TrimSpace(token))
		if token != coding && token != "*" {
			continue
		}
		q := 1.0
		for _, param := range strings.Split(params, ";") {
			if k, v, found := strings.Cut(strings.TrimSpace(param), "="); found && strings.EqualFold(k, "q") {
				if parsed, err := strconv.ParseFloat(v, 64); err == nil {
					q = parsed
				}
			}
		}
		if token == coding {
			return q > 0
		}
		wildcard = q > 0
	}
	return wildcard
}
