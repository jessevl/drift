// @file office.go
// @description Two endpoints over zip-based files: the outline of a presentation or text document (slides as text, an odt as safe HTML) and one entry of any zip (a picture on a slide, a text or image file inside an archive), served as an attachment inside a sandbox.
// Used by: routes.go. Contracts are documented in docs/api/previews.md.
package filepreview

import (
	"archive/zip"
	"errors"
	"fmt"
	"io"
	"mime"
	"net/http"
	"path"
	"strings"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"

	"drift/internal/officeoutline"
)

// maxEntryBytes bounds the uncompressed size of an entry that is served, whatever the zip claims.
const maxEntryBytes = 80 << 20

// outline answers with the outline of a pptx, odp or odt file.
func (s *Server) outline(e *core.RequestEvent) error {
	src, err := s.sourceOf(e, false)
	if err != nil {
		return err
	}
	ext := strings.ToLower(path.Ext(src.Name))
	if ext != ".pptx" && ext != ".odp" && ext != ".odt" {
		return router.NewApiError(http.StatusUnsupportedMediaType, "There is no outline for this kind of file", nil)
	}
	if notModified(e, src.SHA+"-outline") {
		return e.NoContent(http.StatusNotModified)
	}
	zr, closer, err := s.openZip(src.SHA)
	if err != nil {
		return err
	}
	defer closer.Close()
	out, err := officeoutline.Parse(zr, ext)
	if errors.Is(err, officeoutline.ErrUnsupported) {
		return router.NewApiError(http.StatusUnsupportedMediaType, "This file cannot be read as a "+strings.TrimPrefix(ext, "."), nil)
	}
	if err != nil {
		return router.NewApiError(http.StatusUnprocessableEntity, "This file is damaged", err)
	}
	return e.JSON(http.StatusOK, out)
}

// entryTypes are the types an entry is served as; everything else is a download of unknown type.
var entryTypes = map[string]string{
	".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp",
	".bmp": "image/bmp", ".svg": "image/svg+xml",
}

// textEntryExtensions are shown as text when the viewer asks for them.
var textEntryExtensions = map[string]bool{
	".txt": true, ".md": true, ".markdown": true, ".json": true, ".csv": true, ".tsv": true, ".xml": true, ".html": true, ".htm": true,
	".css": true, ".js": true, ".ts": true, ".yml": true, ".yaml": true, ".toml": true, ".ini": true, ".log": true, ".go": true, ".py": true,
	".rs": true, ".java": true, ".c": true, ".h": true, ".cpp": true, ".sh": true, ".sql": true, ".rb": true, ".php": true, ".tex": true,
}

// entry serves one entry of a zip by its exact path. The name is only looked up in the central directory, never joined to
// a file path. Pictures load through <img>, which cannot send Authorization, so a blob token works too.
func (s *Server) entry(e *core.RequestEvent) error {
	src, err := s.sourceOf(e, true)
	if err != nil {
		return err
	}
	name := e.Request.URL.Query().Get("path")
	if name == "" || strings.ContainsRune(name, 0) {
		return router.NewBadRequestError("Send ?path=<entry path>", nil)
	}
	if notModified(e, src.SHA+"-entry-"+name) {
		return e.NoContent(http.StatusNotModified)
	}
	zr, closer, err := s.openZip(src.SHA)
	if err != nil {
		return err
	}
	defer closer.Close()

	var found *zip.File
	for _, f := range zr.File {
		if f.Name == name {
			found = f
			break
		}
	}
	if found == nil || found.FileInfo().IsDir() {
		return router.NewNotFoundError("This archive has no such file", nil)
	}
	if found.Flags&0x1 != 0 {
		return router.NewApiError(http.StatusUnsupportedMediaType, "This file is password protected", nil)
	}
	if found.UncompressedSize64 > maxEntryBytes {
		return router.NewApiError(http.StatusRequestEntityTooLarge, "This file is too large to show", nil)
	}
	rc, err := found.Open()
	if err != nil {
		return e.InternalServerError("Failed to open the entry", fmt.Errorf("open entry %q: %w", name, err))
	}
	defer rc.Close()
	// The declared size can lie: stop one byte past the limit and refuse.
	data, err := io.ReadAll(io.LimitReader(rc, maxEntryBytes+1))
	if err != nil {
		return e.InternalServerError("Failed to read the entry", fmt.Errorf("read entry %q: %w", name, err))
	}
	if len(data) > maxEntryBytes {
		return router.NewApiError(http.StatusRequestEntityTooLarge, "This file is too large to show", nil)
	}

	ext := strings.ToLower(path.Ext(name))
	contentType := entryTypes[ext]
	switch {
	case contentType != "":
	case textEntryExtensions[ext]:
		contentType = "text/plain; charset=utf-8"
	default:
		contentType = "application/octet-stream"
	}
	h := e.Response.Header()
	h.Set("Content-Security-Policy", "default-src 'none'; sandbox")
	h.Set("X-Content-Type-Options", "nosniff")
	h.Set("Content-Disposition", mime.FormatMediaType("attachment", map[string]string{"filename": path.Base(name)}))
	return e.Blob(http.StatusOK, contentType, data)
}
