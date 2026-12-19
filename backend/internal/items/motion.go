// @file motion.go
// @description GET /api/media/{id}/motion: the video inside a motion photo (Google, Samsung), served as video/mp4 from the byte range recorded in `meta.motion`, with Range support.
// Used by: internal/server (registerRoutes) and the Photos tile and Quick Look players. Contract in docs/api/items.md.
//
// The range is a section of the still's own blob, so the reader is an io.SectionReader over the blob's seekable reader
// and http.ServeContent does the Range and conditional-request work. With S3 storage the server proxies the bytes: a
// pre-signed URL could not carry a sub-range with its own content type. A <video> element cannot send headers, so the
// route accepts a blob token (`t`, from POST /api/blobs/tokens for the still's hash) as well as a sign-in.
package items

import (
	"encoding/json"
	"io"
	"net/http"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"

	"drift/internal/blobs"
	"drift/internal/workspaces"
)

// RegisterMotionRoute binds the motion endpoint, which needs the blob store.
func RegisterMotionRoute(r *router.Router[*core.RequestEvent], store *blobs.Store) {
	r.GET("/api/media/{id}/motion", serveMotion(store))
}

func serveMotion(store *blobs.Store) func(e *core.RequestEvent) error {
	return func(e *core.RequestEvent) error {
		token := e.Request.URL.Query().Get("t")
		if token == "" && (e.Auth == nil || e.Auth.Collection().Name != "users") {
			return e.UnauthorizedError("A token or sign-in is required", nil)
		}
		var it struct {
			Workspace string `db:"workspace"`
			Meta      string `db:"meta"`
			SHA       string `db:"sha"`
		}
		if err := e.App.DB().NewQuery(`SELECT i.workspace AS workspace, COALESCE(CAST(i.meta AS TEXT), '') AS meta, b.sha256 AS sha
			FROM items i JOIN file_versions v ON v.id = i.currentVersion JOIN blobs b ON b.id = v.blob
			WHERE i.id = {:id} AND i.type = 'file' AND i.deleted = ''`).Bind(dbx.Params{"id": e.Request.PathValue("id")}).One(&it); err != nil {
			return e.NotFoundError("", nil)
		}
		sha := it.SHA
		if token != "" {
			user, tokenSHA, err := blobs.VerifyToken(e.App, token, time.Now())
			if err != nil || tokenSHA != sha {
				return e.UnauthorizedError("Invalid or expired token", nil)
			}
			if _, ok, err := blobs.CanRead(e.App, user, sha); err != nil || !ok {
				return e.ForbiddenError("You cannot read this file", nil)
			}
		} else {
			if _, err := workspaces.RequireMember(e, it.Workspace, workspaces.RoleMember); err != nil {
				return err
			}
		}
		var meta struct {
			Motion *struct {
				Offset int64 `json:"offset"`
				Length int64 `json:"length"`
			} `json:"motion"`
		}
		_ = json.Unmarshal([]byte(it.Meta), &meta)
		if meta.Motion == nil || meta.Motion.Length <= 0 || meta.Motion.Offset < 0 {
			return e.NotFoundError("This photo has no motion", nil)
		}
		rs, size, err := store.OpenSeeker(sha)
		if err != nil {
			return e.NotFoundError("The file has not been uploaded yet", nil)
		}
		defer rs.Close()
		if meta.Motion.Offset+meta.Motion.Length > size {
			return e.NotFoundError("This photo has no motion", nil)
		}
		h := e.Response.Header()
		h.Set("Content-Type", "video/mp4")
		h.Set("Cache-Control", "private, max-age=31536000, immutable")
		h.Set("ETag", `"`+sha+`-motion"`)
		h.Set("Content-Security-Policy", "default-src 'none'; sandbox")
		section := io.NewSectionReader(readerAtOf(rs), meta.Motion.Offset, meta.Motion.Length)
		http.ServeContent(e.Response, e.Request, "", time.Time{}, section)
		return nil
	}
}

// readerAtOf gives random access over a seekable reader: the blob reader already has ReadAt (a ranged read for S3);
// anything else is read by seeking, which is fine for the one request that owns it.
func readerAtOf(rs io.ReadSeeker) io.ReaderAt {
	if ra, ok := rs.(io.ReaderAt); ok {
		return ra
	}
	return seekReaderAt{rs}
}

type seekReaderAt struct{ io.ReadSeeker }

func (s seekReaderAt) ReadAt(p []byte, off int64) (int, error) {
	if _, err := s.Seek(off, io.SeekStart); err != nil {
		return 0, err
	}
	return io.ReadFull(s, p)
}
