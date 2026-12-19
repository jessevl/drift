// @file archive.go
// @description Zip support for previews: the entry listing (read from the central directory through Range requests, so the archive is never downloaded in full), the ordered image pages of a comic archive, and the rendering of one page as WebP.
// Used by: routes.go.
package filepreview

import (
	"archive/zip"
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"unicode"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"

	"drift/internal/thumbs"
)

// Limits of the listing and of page rendering.
const (
	// MaxEntries is how many entries one listing returns; Total says how many the archive holds.
	MaxEntries = 10_000
	// maxPageBytes bounds the uncompressed size of an image entry that is decoded (a zip can claim any size).
	maxPageBytes = 80 << 20
	// PageLimit is the longest side of a rendered page in pixels.
	PageLimit = 1600
)

// Entry is one file or folder inside an archive.
type Entry struct {
	Path string `json:"path"`
	Size int64  `json:"size"`
	Dir  bool   `json:"dir"`
}

// Listing is the response of GET /api/items/{id}/archive.
type Listing struct {
	Entries []Entry `json:"entries"`
	// Total is the number of entries in the archive; Entries holds at most MaxEntries of them.
	Total int `json:"total"`
	// Pages is the number of image entries, in reading order (what a comic archive shows).
	Pages int `json:"pages"`
	// Encrypted says some entry is password protected, so its content cannot be shown.
	Encrypted bool `json:"encrypted"`
}

// readerAt reads a seekable stream at an offset, one range request per call. The zip reader asks for the end of the
// file first and then for the central directory, so a large archive costs a few small reads.
type readerAt struct {
	mu sync.Mutex
	rs io.ReadSeeker
}

func (r *readerAt) ReadAt(p []byte, off int64) (int, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if _, err := r.rs.Seek(off, io.SeekStart); err != nil {
		return 0, err
	}
	return io.ReadFull(r.rs, p)
}

// openZip opens the blob as a zip. The caller closes the returned closer when done with the reader.
func (s *Server) openZip(sha string) (*zip.Reader, io.Closer, error) {
	if ok, err := s.Store.Has(sha); err != nil {
		return nil, nil, fmt.Errorf("read storage: %w", err)
	} else if !ok {
		return nil, nil, router.NewNotFoundError("The file's content is not available", nil)
	}
	rs, size, err := s.Store.OpenSeeker(sha)
	if err != nil {
		return nil, nil, err
	}
	zr, err := zip.NewReader(&readerAt{rs: rs}, size)
	if err != nil {
		rs.Close()
		return nil, nil, router.NewApiError(http.StatusUnsupportedMediaType, "This file is not a zip archive", nil)
	}
	return zr, rs, nil
}

var pageExtensions = map[string]string{
	".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".gif": "image/gif", ".webp": "image/webp",
	".avif": "image/avif", ".bmp": "image/bmp", ".tif": "image/tiff", ".tiff": "image/tiff",
}

// pageMime is the image type of an archive entry, or "" when it is not a page (folders, metadata, macOS resource forks).
func pageMime(f *zip.File) string {
	if f.FileInfo().IsDir() || strings.HasPrefix(f.Name, "__MACOSX/") || strings.HasPrefix(path.Base(f.Name), ".") {
		return ""
	}
	return pageExtensions[strings.ToLower(path.Ext(f.Name))]
}

// pages returns the image entries in reading order: names compared with digit runs as numbers (page2 before page10),
// ignoring case.
func pages(zr *zip.Reader) []*zip.File {
	var out []*zip.File
	for _, f := range zr.File {
		if pageMime(f) != "" {
			out = append(out, f)
		}
	}
	sort.SliceStable(out, func(i, j int) bool { return naturalLess(out[i].Name, out[j].Name) })
	return out
}

// naturalLess compares names with runs of digits as numbers.
func naturalLess(a, b string) bool {
	a, b = strings.ToLower(a), strings.ToLower(b)
	for a != "" && b != "" {
		if unicode.IsDigit(rune(a[0])) && unicode.IsDigit(rune(b[0])) {
			na, ra := digitRun(a)
			nb, rb := digitRun(b)
			if na != nb {
				return len(na) < len(nb) || (len(na) == len(nb) && na < nb)
			}
			a, b = ra, rb
			continue
		}
		if a[0] != b[0] {
			return a[0] < b[0]
		}
		a, b = a[1:], b[1:]
	}
	return len(a) < len(b)
}

// digitRun splits the leading digits (without leading zeros) from the rest.
func digitRun(s string) (digits, rest string) {
	i := 0
	for i < len(s) && s[i] >= '0' && s[i] <= '9' {
		i++
	}
	return strings.TrimLeft(s[:i], "0"), s[i:]
}

// archive lists the entries of a zip file.
func (s *Server) archive(e *core.RequestEvent) error {
	src, err := s.sourceOf(e, false)
	if err != nil {
		return err
	}
	if notModified(e, src.SHA) {
		return e.NoContent(http.StatusNotModified)
	}
	zr, closer, err := s.openZip(src.SHA)
	if err != nil {
		return err
	}
	defer closer.Close()

	out := Listing{Entries: make([]Entry, 0, min(len(zr.File), MaxEntries)), Total: len(zr.File), Pages: len(pages(zr))}
	for _, f := range zr.File {
		if f.Flags&0x1 != 0 {
			out.Encrypted = true
		}
		if len(out.Entries) == MaxEntries {
			continue // still looking for encrypted entries
		}
		out.Entries = append(out.Entries, Entry{Path: strings.TrimSuffix(f.Name, "/"), Size: int64(f.UncompressedSize64), Dir: f.FileInfo().IsDir()})
	}
	return e.JSON(http.StatusOK, out)
}

// page renders the n-th image of a comic archive as WebP, scaled to PageLimit.
func (s *Server) page(e *core.RequestEvent) error {
	n, ok := pageNumber(e.Request.PathValue("page"))
	if !ok {
		return router.NewNotFoundError("", nil)
	}
	src, err := s.sourceOf(e, true)
	if err != nil {
		return err
	}
	if notModified(e, src.SHA+"-"+e.Request.PathValue("page")) {
		return e.NoContent(http.StatusNotModified)
	}
	zr, closer, err := s.openZip(src.SHA)
	if err != nil {
		return err
	}
	defer closer.Close()

	all := pages(zr)
	if n > len(all) {
		return router.NewNotFoundError("This archive has no such page", nil)
	}
	entry := all[n-1]
	if entry.UncompressedSize64 > maxPageBytes {
		return router.NewApiError(http.StatusRequestEntityTooLarge, "This page is too large to show", nil)
	}

	select {
	case s.renders <- struct{}{}:
		defer func() { <-s.renders }()
	case <-e.Request.Context().Done():
		return e.Request.Context().Err()
	}
	data, err := s.render(e.Request.Context(), entry)
	if errors.Is(err, thumbs.ErrUnsupported) {
		return router.NewApiError(http.StatusUnsupportedMediaType, "This page cannot be shown", nil)
	}
	if err != nil {
		return e.InternalServerError("Failed to render the page", err)
	}
	h := e.Response.Header()
	h.Set("Content-Type", "image/webp")
	h.Set("Content-Security-Policy", "default-src 'none'; sandbox")
	return e.Blob(http.StatusOK, "image/webp", data)
}

// render extracts the entry to a temporary file (the decoders read files) and returns it scaled, as WebP.
func (s *Server) render(ctx context.Context, entry *zip.File) ([]byte, error) {
	dir := filepath.Join(s.Store.App.DataDir(), "tmp")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return nil, err
	}
	rc, err := entry.Open()
	if err != nil {
		return nil, fmt.Errorf("open entry %q: %w", entry.Name, err)
	}
	defer rc.Close()
	tmp, err := os.CreateTemp(dir, "page-*"+path.Ext(entry.Name))
	if err != nil {
		return nil, err
	}
	defer os.Remove(tmp.Name())
	// The declared size can lie: stop at the limit whatever the stream holds.
	if n, err := io.Copy(tmp, io.LimitReader(rc, maxPageBytes+1)); err != nil {
		tmp.Close()
		return nil, fmt.Errorf("extract entry %q: %w", entry.Name, err)
	} else if n > maxPageBytes {
		tmp.Close()
		return nil, thumbs.ErrUnsupported
	}
	if err := tmp.Close(); err != nil {
		return nil, err
	}
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	return thumbs.PageWebP(tmp.Name(), pageMime(entry), PageLimit)
}
