// @file routes.go
// @description Blob endpoints: inline asset upload, token issuing, and download with Range support.
// Used by: internal/server (RegisterRoutes). Contracts are documented in docs/api/blobs.md.
package blobs

import (
	"errors"
	"net/http"
	"strings"
	"time"

	"ganigeorgiev.com/pocketbase/pocketbase/apis"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"

	"drift/internal/export"
	"drift/internal/workspaces"
)

// MaxInlineUpload is the largest inline asset accepted by POST /api/blobs.
const MaxInlineUpload = 100 << 20

// redirectTTL is how long a pre-signed S3 download URL works.
const redirectTTL = 15 * time.Minute

// maxTokenBatch bounds the hashes of one token request.
const maxTokenBatch = 200

// RegisterRoutes binds the blob endpoints.
func RegisterRoutes(r *router.Router[*core.RequestEvent], s *Store) {
	auth := apis.RequireAuth("users")
	r.POST("/api/blobs", s.upload).Bind(auth)
	r.POST("/api/blobs/tokens", s.issueTokens).Bind(auth)
	r.POST("/api/workspaces/{id}/known", s.known).Bind(auth)
	// Downloads authenticate with a token (for <img> and <video>) or an Authorization header, so no RequireAuth here.
	r.GET("/api/blobs/{sha}", s.download)
}

// upload stores an inline asset. The multipart body must send the `workspace` field before the `file` part, which
// lets the file stream straight to disk without buffering.
func (s *Store) upload(e *core.RequestEvent) error {
	e.Request.Body = http.MaxBytesReader(e.Response, e.Request.Body, s.MaxUpload+1<<20)
	mr, err := e.Request.MultipartReader()
	if err != nil {
		return e.BadRequestError("Expected a multipart/form-data body", err)
	}

	var workspace string
	for {
		part, err := mr.NextPart()
		if err != nil {
			return e.BadRequestError("The upload needs a workspace field followed by a file part", nil)
		}
		switch part.FormName() {
		case "workspace":
			buf := make([]byte, 64)
			n, _ := part.Read(buf)
			workspace = strings.TrimSpace(string(buf[:n]))
		case "file":
			if workspace == "" {
				return e.BadRequestError("Send the workspace field before the file", nil)
			}
			if _, err := workspaces.RequireMember(e, workspace, workspaces.RoleMember); err != nil {
				return err
			}
			limited := &limitedReader{r: part, left: s.MaxUpload}
			b, err := s.Ingest(e.Request.Context(), workspace, limited, part.Header.Get("Content-Type"))
			if errors.Is(err, errTooBig) {
				return router.NewApiError(http.StatusRequestEntityTooLarge, "Inline assets are limited to 100 MB", nil)
			}
			if err != nil {
				return e.InternalServerError("Failed to store the upload", err)
			}
			return e.JSON(http.StatusOK, map[string]any{"sha": b.SHA256, "size": b.Size, "mime": b.Mime})
		}
	}
}

var errTooBig = errors.New("upload too large")

type limitedReader struct {
	r    interface{ Read([]byte) (int, error) }
	left int64
}

func (l *limitedReader) Read(p []byte) (int, error) {
	if l.left <= 0 {
		// Reading one more byte tells a body of exactly the limit from one that exceeds it.
		var one [1]byte
		if n, _ := l.r.Read(one[:]); n > 0 {
			return 0, errTooBig
		}
		return 0, errEOF
	}
	if int64(len(p)) > l.left {
		p = p[:l.left]
	}
	n, err := l.r.Read(p)
	l.left -= int64(n)
	return n, err
}

// issueTokens returns download tokens for the hashes the caller may read.
func (s *Store) issueTokens(e *core.RequestEvent) error {
	var body struct {
		Hashes []string `json:"hashes"`
	}
	if err := e.BindBody(&body); err != nil || len(body.Hashes) == 0 {
		return e.BadRequestError("Send {\"hashes\": [...]}", nil)
	}
	if len(body.Hashes) > maxTokenBatch {
		return e.BadRequestError("At most 200 hashes per request", nil)
	}

	exp := s.Now().Add(TokenTTL)
	tokens := make(map[string]string, len(body.Hashes))
	for _, sha := range body.Hashes {
		if !SHAPattern.MatchString(sha) {
			return e.BadRequestError("Invalid hash "+sha, nil)
		}
		if _, ok, err := CanRead(e.App, e.Auth.Id, sha); err != nil {
			return e.InternalServerError("Failed to check access", err)
		} else if !ok {
			continue // unknown or not yours: no token, indistinguishable from each other
		}
		token, err := MintToken(e.App, e.Auth.Id, sha, exp)
		if err != nil {
			return e.InternalServerError("Failed to create a token", err)
		}
		tokens[sha] = token
	}
	return e.JSON(http.StatusOK, map[string]any{"tokens": tokens, "expires": exp.UTC().Format(time.RFC3339)})
}

// download serves the bytes of a blob, or one of its image variants with ?v=s|m|l (the original when the variant
// does not exist yet). Query: t = token, name = file name for Content-Disposition, download=1 forces a download.
func (s *Store) download(e *core.RequestEvent) error {
	sha := e.Request.PathValue("sha")
	if !SHAPattern.MatchString(sha) {
		return e.NotFoundError("", nil)
	}

	var user string
	if token := e.Request.URL.Query().Get("t"); token != "" {
		u, tokenSHA, err := VerifyToken(e.App, token, s.Now())
		if err != nil || tokenSHA != sha {
			return e.UnauthorizedError("Invalid or expired token", nil)
		}
		user = u
	} else if e.Auth != nil && e.Auth.Collection().Name == "users" {
		user = e.Auth.Id
	} else {
		return e.UnauthorizedError("A token or sign-in is required", nil)
	}

	blob, ok, err := CanRead(e.App, user, sha)
	if err != nil {
		return e.InternalServerError("Failed to check access", err)
	}
	if !ok {
		return e.ForbiddenError("You cannot read this file", nil)
	}

	key, mime := Key(sha), blob.Mime
	if v := e.Request.URL.Query().Get("v"); v == "s" || v == "m" || v == "l" || v == VariantStrip {
		found := v
		ok, _ := s.exists(VariantKey(sha, v))
		if !ok && v == VariantStrip {
			found = VariantStripJPEG
			ok, _ = s.exists(VariantKey(sha, found))
		}
		if ok {
			key, mime = VariantKey(sha, found), "image/webp"
			if found == VariantStripJPEG {
				mime = "image/jpeg"
			}
			e.Response.Header().Set("X-Drift-Variant", v)
		} else {
			e.Response.Header().Set("X-Drift-Variant", "original")
		}
	}

	name := e.Request.URL.Query().Get("name")
	if name == "" {
		name = sha
	}
	disposition := export.InlineDisposition(mime)
	if e.Request.URL.Query().Get("download") == "1" {
		disposition = "attachment"
	}
	return s.serve(e, key, sha, mime, name, disposition, false)
}

// Serve answers a request with the bytes of a blob under a file name, honouring Range requests. attachment forces a
// download. With Store.S3Redirect and S3 storage the client is redirected to a short-lived pre-signed URL instead.
// Access control is the caller's job (the item download checks membership of the item's workspace).
func (s *Store) Serve(e *core.RequestEvent, sha, name, mime string, attachment bool) error {
	disposition := export.InlineDisposition(mime)
	if attachment {
		disposition = "attachment"
	}
	return s.serve(e, Key(sha), sha, mime, name, disposition, s.S3Redirect)
}

func (s *Store) serve(e *core.RequestEvent, key, sha, mime, name, disposition string, redirect bool) error {
	return s.serveCached(e, key, sha, mime, name, disposition, immutableCache, redirect)
}

// immutableCache is the policy of a signed-in read: a hash never changes.
const immutableCache = "private, max-age=31536000, immutable"

// ServeShared answers a public link's read of a blob: the original or, when asked and made, a WebP variant ("s", "m",
// "l"), with Range support. A link can be revoked, so the browser revalidates instead of keeping the bytes for a year.
// Access control is the caller's job.
func (s *Store) ServeShared(e *core.RequestEvent, sha, variant, name, mime string, attachment bool) error {
	key := Key(sha)
	if variant == "s" || variant == "m" || variant == "l" {
		// A variant that was not made is a 404, never the original: a thumbnail request must not move a whole file.
		if ok, _ := s.exists(VariantKey(sha, variant)); !ok {
			return e.NotFoundError("No such variant", nil)
		}
		key, mime = VariantKey(sha, variant), "image/webp"
	}
	disposition := export.InlineDisposition(mime)
	if attachment {
		disposition = "attachment"
	}
	return s.serveCached(e, key, sha, mime, name, disposition, "private, no-cache", false)
}

func (s *Store) serveCached(e *core.RequestEvent, key, sha, mime, name, disposition, cache string, redirect bool) error {
	h := e.Response.Header()
	if redirect {
		if cfg := e.App.Settings().S3; cfg.Enabled {
			target := S3Target{Bucket: cfg.Bucket, Region: cfg.Region, Endpoint: cfg.Endpoint, AccessKey: cfg.AccessKey, Secret: cfg.Secret, ForcePathStyle: cfg.ForcePathStyle}
			u := PresignGET(target, key, export.ContentDisposition(disposition, name), s.Now(), redirectTTL)
			h.Set("Cache-Control", "private, no-store")
			return e.Redirect(http.StatusFound, u)
		}
	}
	h.Set("Content-Type", mime)
	h.Set("Content-Disposition", export.ContentDisposition(disposition, name))
	h.Set("Cache-Control", cache)
	h.Set("ETag", `"`+sha+`"`)
	h.Set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; sandbox") // uploads never run scripts

	fs, err := s.App.NewFilesystem()
	if err != nil {
		return e.InternalServerError("Failed to open storage", err)
	}
	defer fs.Close()
	if err := fs.Serve(e.Response, e.Request, key, name); err != nil {
		if isNotFound(err) {
			return e.NotFoundError("The file has not been uploaded yet", nil)
		}
		return e.InternalServerError("Failed to read the file", err)
	}
	return nil
}

func (s *Store) exists(key string) (bool, error) {
	fs, err := s.App.NewFilesystem()
	if err != nil {
		return false, err
	}
	defer fs.Close()
	return fs.Exists(key)
}
