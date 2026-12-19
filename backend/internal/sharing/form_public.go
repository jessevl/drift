// @file form_public.go
// @description Public form links, under /api/public/f/{token}: what the form asks (GET), a submission that adds one row (POST /submit), and the upload of one file for an attachment question (POST /upload). No sign-in.
// Used by: internal/server (RegisterPublicRoutes), the public form page (/f/<token>); shares_routes.go (checkFormLink, when a member makes one).
//
// A form link is a `shares` row with `formView` set. Every call checks the token's hash, revocation, expiry, that the
// base is alive and that the view is still a form, and is rate-limited by address; a submission also by address and by
// link, an upload by address and by link with the form's size cap and the workspace quota. Nothing here returns a row:
// the answer to a submission is {"ok": true}, so a link can add rows to a base but never read one. An uploaded file
// comes back with a receipt (an HMAC over the link, the hash and the size), and a submission accepts only files whose
// receipt matches its link, so a visitor cannot attach a blob of the workspace they did not send.
package sharing

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"path"
	"strconv"
	"strings"
	"unicode/utf8"

	"ganigeorgiev.com/pocketbase/pocketbase/apis"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"

	"drift/internal/bases"
	"drift/internal/types"
)

// maxFormBody bounds the JSON body of one submission.
const maxFormBody = 512 << 10

// registerFormRoutes binds the public form endpoints.
func (s *Service) registerFormRoutes(r *router.Router[*core.RequestEvent]) {
	const base = "/api/public/f/{token}"
	r.GET(base, s.formMeta)
	r.POST(base+"/submit", s.formSubmit).Bind(apis.BodyLimit(maxFormBody))
	r.POST(base+"/upload", s.formUpload).Bind(apis.BodyLimit(bases.MaxFormFileSize + 2<<20))
}

// checkFormLink checks the body of a new form link: the item is a base, the view is one of its forms, and no password.
func checkFormLink(e *core.RequestEvent, item *itemRow, view string, body shareBody) error {
	if item.Type != types.TypeBase {
		return e.BadRequestError("A form link needs a base", nil)
	}
	if body.Password != nil && *body.Password != "" {
		return e.BadRequestError("A form link has no password", nil)
	}
	b, err := bases.LoadBase(e.App.DB(), item.ID)
	if err != nil {
		return e.NotFoundError("Item not found", nil)
	}
	if !bases.IsFormView(b, view) {
		return e.BadRequestError("That view is not a form", nil)
	}
	return nil
}

// openForm resolves the form link of the request: a link without a form view is not a form link (404), a revoked or
// expired one, a trashed base or a view that is no longer a form is gone (410).
func (s *Service) openForm(e *core.RequestEvent) (*shareRow, *bases.Base, error) {
	setPublicHeaders(e)
	e.Response.Header().Set("Cache-Control", "no-store")
	if !s.Limits.IP.Allow("ip:" + e.RealIP()) {
		return nil, nil, router.NewTooManyRequestsError("Too many requests. Please try again in a minute.", nil)
	}
	share, err := findShare(e.App.DB(), e.Request.PathValue("token"))
	if isNoRows(err) || (err == nil && share.FormView == "") {
		return nil, nil, errNotFound()
	}
	if err != nil {
		return nil, nil, err
	}
	if share.Revoked || share.expired(s.Now()) {
		return nil, nil, errGone()
	}
	b, err := bases.LoadBase(e.App.DB(), share.Item)
	if err != nil || b.Workspace != share.Workspace || !bases.IsFormView(b, share.FormView) {
		return nil, nil, errGone()
	}
	return share, b, nil
}

func (s *Service) formMeta(e *core.RequestEvent) error {
	share, b, err := s.openForm(e)
	if err != nil {
		return err
	}
	form, err := bases.PublicFormOf(b, share.FormView)
	if err != nil {
		return errGone()
	}
	return e.JSON(http.StatusOK, form)
}

func (s *Service) formSubmit(e *core.RequestEvent) error {
	share, b, err := s.openForm(e)
	if err != nil {
		return err
	}
	if !s.Limits.Submit.Allow("sub:"+e.RealIP()) || !s.Limits.SubmitLink.Allow("form:"+share.ID) {
		return router.NewTooManyRequestsError("Too many responses. Please try again in a minute.", nil)
	}
	var body struct {
		Cells map[string]json.RawMessage `json:"cells"`
	}
	if err := e.BindBody(&body); err != nil {
		return e.BadRequestError("Invalid request body", nil)
	}
	_, err = bases.SubmitForm(e.App, b, bases.FormSubmission{
		ViewID: share.FormView, Answers: body.Cells, Public: true,
		CheckFile: func(f bases.FormFile) bool {
			return hmac.Equal([]byte(f.Receipt), []byte(s.receipt(share.ID, f.Blob, f.Size)))
		},
	})
	if err != nil {
		return bases.AsHTTP(err)
	}
	return e.JSON(http.StatusOK, map[string]any{"ok": true})
}

// receipt proves that a file of this size and hash was uploaded through the link.
func (s *Service) receipt(shareID, sha string, size int64) string {
	mac := hmac.New(sha256.New, s.cookieKey)
	fmt.Fprintf(mac, "form-file|%s|%s|%d", shareID, sha, size)
	return hex.EncodeToString(mac.Sum(nil))
}

// capped reads at most left bytes and fails with errFileTooBig when the body holds more.
type capped struct {
	r    io.Reader
	left int64
}

var errFileTooBig = errors.New("file too big")

func (c *capped) Read(p []byte) (int, error) {
	if c.left <= 0 {
		var one [1]byte
		if n, _ := c.r.Read(one[:]); n > 0 {
			return 0, errFileTooBig
		}
		return 0, io.EOF
	}
	if int64(len(p)) > c.left {
		p = p[:c.left]
	}
	n, err := c.r.Read(p)
	c.left -= int64(n)
	return n, err
}

// cleanFileName keeps the last path element of a sent file name, without control characters, at most 255 characters.
func cleanFileName(name string) string {
	name = path.Base(strings.ReplaceAll(name, "\\", "/"))
	name = strings.Map(func(r rune) rune {
		if r < 0x20 || r == 0x7f {
			return -1
		}
		return r
	}, name)
	if utf8.RuneCountInString(name) > 255 {
		name = string([]rune(name)[:255])
	}
	if name == "" || name == "." || name == "/" {
		return "file"
	}
	return name
}

func (s *Service) formUpload(e *core.RequestEvent) error {
	share, b, err := s.openForm(e)
	if err != nil {
		return err
	}
	if !s.Limits.Upload.Allow("up:"+e.RealIP()) || !s.Limits.UploadLink.Allow("form:"+share.ID) {
		return router.NewTooManyRequestsError("Too many uploads. Please try again in a minute.", nil)
	}
	limit, asks, err := bases.FormFileCap(b, share.FormView)
	if err != nil {
		return errGone()
	}
	if !asks {
		return e.BadRequestError("This form does not take files", nil)
	}
	tooBig := router.NewApiError(http.StatusRequestEntityTooLarge, "The file is larger than this form accepts ("+strconv.FormatInt(limit>>20, 10)+" MB)", nil)
	if e.Request.ContentLength > limit+1<<20 {
		return tooBig
	}
	if s.Quota != nil {
		incoming := limit
		if n := e.Request.ContentLength; n > 0 && n < limit {
			incoming = n
		}
		if err := s.Quota(b.Workspace, incoming); err != nil {
			return err
		}
	}
	e.Request.Body = http.MaxBytesReader(e.Response, e.Request.Body, limit+1<<20)
	mr, err := e.Request.MultipartReader()
	if err != nil {
		return e.BadRequestError("Expected a multipart/form-data body", nil)
	}
	for {
		part, err := mr.NextPart()
		if err != nil {
			return e.BadRequestError("The upload needs a file part", nil)
		}
		if part.FormName() != "file" || part.FileName() == "" {
			continue
		}
		// The type is sniffed from the bytes, never taken from the visitor.
		blob, err := s.Blobs.Ingest(e.Request.Context(), b.Workspace, &capped{r: part, left: limit}, "")
		if errors.Is(err, errFileTooBig) {
			return tooBig
		}
		if err != nil {
			return e.InternalServerError("Failed to store the file", err)
		}
		return e.JSON(http.StatusOK, bases.FormFile{
			Blob: blob.SHA256, Name: cleanFileName(part.FileName()), Size: blob.Size, Mime: blob.Mime, Receipt: s.receipt(share.ID, blob.SHA256, blob.Size),
		})
	}
}
