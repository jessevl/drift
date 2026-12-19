// @file download.go
// @description GET /api/items/{id}/download: a native item as its package, as Markdown or plain JSON, or a file's bytes (current or ?version=<id>) with Range support.
// Based on planneer@a73f6b2:backend/export.go (ExportSinglePage)
//
// The package is streamed with an exact Content-Length computed from metadata, so nothing is buffered. Files are
// served straight from storage (or redirected to a pre-signed URL on S3). The same handler answers a form POST that
// carries the auth token, which is how the browser starts a download it shows progress for (auth.go).
// Used by: internal/server (RegisterRoutes).
package export

import (
	"database/sql"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"strconv"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/apis"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"

	"drift/internal/types"
	"drift/internal/types/pkg"
	"drift/internal/workspaces"
)

// RegisterRoutes binds the download and workspace export endpoints.
func RegisterRoutes(r *router.Router[*core.RequestEvent], blobs Blobs) {
	auth := apis.RequireAuth("users")
	r.GET("/api/items/{id}/download", func(e *core.RequestEvent) error { return download(e, blobs) }).Bind(auth)
	r.POST("/api/items/{id}/download", func(e *core.RequestEvent) error { return download(e, blobs) }).BindFunc(formAuth).Bind(auth)
	r.POST("/api/download/zip", func(e *core.RequestEvent) error { return zipDownload(e, blobs) }).BindFunc(formAuth).Bind(auth)
	r.POST("/api/albums/{id}/download", func(e *core.RequestEvent) error { return albumDownload(e, blobs) }).BindFunc(formAuth).Bind(auth)
	r.GET("/api/workspaces/{id}/export", func(e *core.RequestEvent) error { return exportWorkspace(e, blobs) }).Bind(auth)
	// The same export for the browser's own download (Settings > Storage): a form post carries the token in its body.
	r.POST("/api/workspaces/{id}/export", func(e *core.RequestEvent) error { return exportWorkspace(e, blobs) }).BindFunc(formAuth).Bind(auth)
}

func download(e *core.RequestEvent, blobs Blobs) error {
	it, err := loadNative(e.App.DB(), e.Request.PathValue("id"))
	if errors.Is(err, sql.ErrNoRows) {
		return router.NewNotFoundError("Item not found", nil)
	}
	if err != nil {
		return err
	}
	if _, err := workspaces.RequireMember(e, it.Workspace, workspaces.RoleMember); err != nil {
		return err
	}
	if it.Deleted != "" {
		return router.NewNotFoundError("Item not found", nil)
	}
	return serveItem(e, blobs, it, e.Request.URL.Query().Get("version"), e.Request.URL.Query().Get("format"))
}

// ServeShared answers a public link's download of one item: a file's current bytes, a page's or task list's package, or
// a page folder's .dpages package, exactly as the member download does. The caller has already proved the item is
// inside the share; there is no ?version or ?format, so a link only ever yields the current content.
func ServeShared(e *core.RequestEvent, blobs Blobs, id string) error {
	it, err := loadNative(e.App.DB(), id)
	if errors.Is(err, sql.ErrNoRows) {
		return router.NewNotFoundError("Item not found", nil)
	}
	if err != nil {
		return err
	}
	if it.Deleted != "" {
		return router.NewNotFoundError("Item not found", nil)
	}
	return serveItem(e, blobs, it, "", "")
}

// serveItem streams the item by type; version names an older version of a file and format a Markdown or JSON form.
func serveItem(e *core.RequestEvent, blobs Blobs, it *nativeItem, version, format string) error {
	switch it.Type {
	case types.TypeFolder:
		if f, err := loadPageFolder(e.App.DB(), it.ID); err == nil {
			return downloadPageFolder(e, blobs, f)
		}
		return router.NewBadRequestError("Folders are downloaded through the zip download or the workspace export", nil)
	case types.TypeFile:
		return downloadFile(e, blobs, it, version)
	}

	switch format {
	case "":
		return downloadPackage(e, blobs, it)
	case "md":
		return downloadMarkdown(e, it)
	case "json":
		return downloadJSON(e, blobs, it)
	}
	return router.NewBadRequestError("Invalid format. Use md or json, or omit it for the package", nil)
}

func downloadPackage(e *core.RequestEvent, blobs Blobs, it *nativeItem) error {
	doc, err := BuildDocument(e.App.DB(), blobs, it)
	if err != nil {
		return e.InternalServerError("Failed to build the package", err)
	}
	// A base streams its rows, so its length is not known before the zip is written; the response is chunked.
	var size int64 = -1
	if it.Type != types.TypeBase {
		if size, err = pkg.Size(doc); err != nil {
			return router.NewBadRequestError("The document cannot be exported: "+err.Error(), nil)
		}
	}

	etag := `"` + it.ID + "-" + it.Updated + `"`
	h := e.Response.Header()
	h.Set("ETag", etag)
	h.Set("Cache-Control", "private, no-cache")
	if e.Request.Header.Get("If-None-Match") == etag {
		return e.NoContent(http.StatusNotModified)
	}
	h.Set("Content-Type", "application/zip")
	h.Set("Content-Disposition", ContentDisposition("attachment", it.Name))
	if size >= 0 {
		h.Set("Content-Length", strconv.FormatInt(size, 10))
	}
	e.Response.WriteHeader(http.StatusOK)
	if err := WriteDocument(e.Response, e.App.DB(), blobs, doc); err != nil {
		// The status line is gone; the client sees a short body and a failed length check.
		log.Printf("[export] stream %s: %v", it.ID, err)
	}
	return nil
}

// downloadPageFolder streams a page folder as its one .dpages package, with the same exact length and ETag rules as a page.
func downloadPageFolder(e *core.RequestEvent, blobs Blobs, f *pageFolderRow) error {
	if e.Request.URL.Query().Get("format") != "" {
		return router.NewBadRequestError("A page folder is downloaded as its package", nil)
	}
	doc, err := buildPageFolder(e.App.DB(), blobs, f)
	if err != nil {
		return e.InternalServerError("Failed to build the package", err)
	}
	size, err := pkg.Size(doc)
	if err != nil {
		return router.NewBadRequestError("The page folder cannot be exported: "+err.Error(), nil)
	}
	etag, err := PageFolderETag(e.App.DB(), f.ID)
	if err != nil {
		return err
	}
	h := e.Response.Header()
	h.Set("ETag", etag)
	h.Set("Cache-Control", "private, no-cache")
	if e.Request.Header.Get("If-None-Match") == etag {
		return e.NoContent(http.StatusNotModified)
	}
	h.Set("Content-Type", "application/zip")
	h.Set("Content-Disposition", ContentDisposition("attachment", f.FileName()))
	h.Set("Content-Length", strconv.FormatInt(size, 10))
	e.Response.WriteHeader(http.StatusOK)
	if err := pkg.Write(e.Response, doc, blobs); err != nil {
		log.Printf("[export] stream page folder %s: %v", f.ID, err)
	}
	return nil
}

func downloadMarkdown(e *core.RequestEvent, it *nativeItem) error {
	if it.Type == types.TypeBase {
		return router.NewBadRequestError("A base is downloaded as its package (or as CSV, TSV or JSON from the bases export)", nil)
	}
	if it.Type != types.TypePage {
		return router.NewBadRequestError("Markdown export is available for pages only", nil)
	}
	body := PageMarkdownWith(types.DisplayName(it.Name), it.Doc, NewEmbedLookup(e.App.DB(), it.Workspace))
	h := e.Response.Header()
	h.Set("Content-Disposition", ContentDisposition("attachment", SanitizeFilename(types.DisplayName(it.Name))+".md"))
	return e.Blob(http.StatusOK, "text/markdown; charset=utf-8", []byte(body))
}

// plainJSON is the single-file JSON form that uploads accept.
type plainJSON struct {
	Format  string          `json:"format"`
	Version int             `json:"version"`
	Meta    json.RawMessage `json:"meta"`
	Doc     json.RawMessage `json:"doc"`
}

func downloadJSON(e *core.RequestEvent, blobs Blobs, it *nativeItem) error {
	if it.Type == types.TypeBase {
		return router.NewBadRequestError("A base is downloaded as its package; its rows are never part of a single JSON document", nil)
	}
	doc, err := BuildDocument(e.App.DB(), blobs, it)
	if err != nil {
		return e.InternalServerError("Failed to build the document", err)
	}
	def, _ := types.ByType(it.Type)
	body, err := json.MarshalIndent(plainJSON{Format: def.Format, Version: def.FormatVersion, Meta: doc.Meta, Doc: doc.Doc}, "", "  ")
	if err != nil {
		return err
	}
	e.Response.Header().Set("Content-Disposition", ContentDisposition("attachment", SanitizeFilename(types.DisplayName(it.Name))+".json"))
	return e.Blob(http.StatusOK, "application/json", body)
}

// downloadFile serves the bytes of the file's current version, or of ?version=<id>. Range requests work, so a
// download resumes and a video seeks. Versions are immutable, so the hash doubles as the ETag.
func downloadFile(e *core.RequestEvent, blobs Blobs, it *nativeItem, version string) error {
	var v struct {
		SHA  string `db:"sha"`
		Mime string `db:"mime"`
	}
	err := e.App.DB().NewQuery(`SELECT b.sha256 AS sha, COALESCE(NULLIF(v.mime, ''), b.mime, '') AS mime
		FROM items i
		JOIN file_versions v ON v.item = i.id AND v.id = (CASE WHEN {:version} = '' THEN i.currentVersion ELSE {:version} END)
		JOIN blobs b ON b.id = v.blob
		WHERE i.id = {:id}`).Bind(dbx.Params{"id": it.ID, "version": version}).One(&v)
	if errors.Is(err, sql.ErrNoRows) {
		return router.NewNotFoundError("Version not found", nil)
	}
	if err != nil {
		return err
	}
	if ok, err := blobs.Has(v.SHA); err != nil {
		return e.InternalServerError("Failed to read storage", err)
	} else if !ok {
		return router.NewNotFoundError("The file's content is not available", nil)
	}
	if v.Mime == "" {
		v.Mime = "application/octet-stream"
	}
	return blobs.Serve(e, v.SHA, it.Name, v.Mime, true)
}
