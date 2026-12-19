// @file request_public.go
// @description The public side of a file request: GET /api/public/r/{token} (what the page shows) and the Drop that the upload endpoints ask (batch and tus).
// Used by: internal/server (RegisterRoutes passes Drop to uploads.Server.RegisterDropRoutes).
//
// An upload is accepted only while the request is active; it is rate-limited by address and by request, checked against the
// request's size cap and the workspace quota, stored as plain files (never parsed as documents, never overwriting) in the
// request's folder, or in a subfolder named after the sender when the request asks for names. Each stored file counts on the
// request and appears in the activity log.
package sharing

import (
	"net/http"
	"strings"
	"unicode"
	"unicode/utf8"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"

	"drift/internal/activity"
	"drift/internal/items"
	"drift/internal/uploads"
)

// maxUploaderName is the longest sender name kept.
const maxUploaderName = 60

// cleanUploader makes a sender's name usable as a folder name: no separators or control characters, single spaces.
func cleanUploader(name string) string {
	var b strings.Builder
	for _, r := range name {
		switch {
		case r == '/' || r == '\\':
			b.WriteRune('-')
		case unicode.IsControl(r):
		default:
			b.WriteRune(r)
		}
	}
	out := strings.Join(strings.Fields(b.String()), " ")
	out = strings.Trim(out, ". ")
	if utf8.RuneCountInString(out) > maxUploaderName {
		out = string([]rune(out)[:maxUploaderName])
	}
	return out
}

// activeRequest resolves a token to a request that accepts files and its folder.
func (s *Service) activeRequest(app core.App, token string) (*requestRow, *itemRow, error) {
	req, err := findRequest(app.DB(), token)
	if isNoRows(err) {
		return nil, nil, errNotFound()
	}
	if err != nil {
		return nil, nil, err
	}
	if req.status(s.Now()) != StatusActive {
		return nil, nil, errGone()
	}
	folder, err := findItem(app.DB(), req.Folder)
	if err != nil || !folder.live() {
		return nil, nil, errGone()
	}
	return req, folder, nil
}

type requestMetaJSON struct {
	Title       string `json:"title"`
	Message     string `json:"message"`
	RequireName bool   `json:"requireName"`
	MaxFileSize int64  `json:"maxFileSize"`
	Expires     string `json:"expires"`
}

func (s *Service) requestMeta(e *core.RequestEvent) error {
	setPublicHeaders(e)
	if !s.Limits.IP.Allow("ip:" + e.RealIP()) {
		return router.NewTooManyRequestsError("Too many requests. Please try again in a minute.", nil)
	}
	req, _, err := s.activeRequest(e.App, e.Request.PathValue("token"))
	if err != nil {
		return err
	}
	e.Response.Header().Set("Cache-Control", "no-store")
	return e.JSON(http.StatusOK, requestMetaJSON{Title: req.Title, Message: req.Message, RequireName: req.RequireName, MaxFileSize: req.MaxFileSize, Expires: req.Expires})
}

// Drop is the policy the anonymous upload endpoints ask.
func (s *Service) Drop(app core.App) *uploads.Drop {
	return &uploads.Drop{
		Open: func(token, uploader, ip string) (uploads.DropTarget, error) {
			if !s.Limits.Upload.Allow("up:"+ip) || !s.Limits.UploadLink.Allow("req:"+HashToken(token)) {
				return uploads.DropTarget{}, router.NewTooManyRequestsError("Too many uploads. Please try again in a minute.", nil)
			}
			return s.target(app, token, uploader)
		},
		Resolve: func(token, uploader string) (uploads.DropTarget, error) { return s.target(app, token, uploader) },
		Received: func(token string, target uploads.DropTarget, uploader string, res uploads.Result) {
			s.received(app, token, target, uploader, res)
		},
	}
}

// target checks the request and finds, creating if needed, the folder the sender's files go to.
func (s *Service) target(app core.App, token, uploader string) (uploads.DropTarget, error) {
	req, folder, err := s.activeRequest(app, token)
	if err != nil {
		return uploads.DropTarget{}, err
	}
	parent := folder.ID
	if req.RequireName {
		name := cleanUploader(uploader)
		if name == "" {
			return uploads.DropTarget{}, router.NewBadRequestError("Please tell us your name first", nil)
		}
		err := app.RunInTransaction(func(tx core.App) error {
			ids, err := items.EnsureFolders(tx, "", folder.Workspace, folder.ID, []string{name})
			if err != nil {
				return err
			}
			parent = ids[name]
			return nil
		})
		if err != nil {
			return uploads.DropTarget{}, err
		}
		if parent == "" {
			return uploads.DropTarget{}, router.NewBadRequestError("That name cannot be used", nil)
		}
	}
	return uploads.DropTarget{Workspace: folder.Workspace, Parent: parent, MaxFileSize: req.MaxFileSize}, nil
}

// received counts a stored file on its request and logs it.
func (s *Service) received(app core.App, token string, target uploads.DropTarget, uploader string, res uploads.Result) {
	req, err := findRequest(app.DB(), token)
	if err != nil {
		return
	}
	if _, err := app.DB().NewQuery("UPDATE file_requests SET receivedCount = COALESCE(receivedCount, 0) + 1 WHERE id = {:id}").Bind(dbx.Params{"id": req.ID}).Execute(); err != nil {
		app.Logger().Error("count a received file", "error", err)
	}
	err = activity.Record(app.DB(), activity.Event{
		Workspace: target.Workspace, Item: res.Item, Action: activity.FileRequestReceived, Name: res.Name, Type: res.Type,
		Parent: target.Parent, By: cleanUploader(uploader),
	})
	if err != nil {
		app.Logger().Error("record a received file", "error", err)
	}
}
