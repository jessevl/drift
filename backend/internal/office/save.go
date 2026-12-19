// @file save.go
// @description The editor's save (POST /api/items/{id}/office-save) and the one-version-per-editing-session rule, with the size cap and the workspace's quota enforced while the body streams in.
// Used by: service.go (route registration).
//
// The blob of every save is stored (content-addressed, immutable). The first save after the lock is taken adds a
// version labelled officelock.VersionLabel; later saves under the same lock move that version to the newest blob
// (items.ReplaceVersionBlob), so a long session leaves one version, not fifty. A session closes when the lock is
// released or expires, or 30 minutes after its first save: the next save then starts a new version.
package office

import (
	"errors"
	"fmt"
	"io"
	"net/http"
	"path"
	"strings"
	"time"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"

	"drift/internal/activity"
	"drift/internal/blobs"
	"drift/internal/items"
	"drift/internal/officelock"
	"drift/internal/realtime"
	"drift/internal/types"
)

// SessionMaxAge is how long after its first save an editing session keeps writing into the same version.
const SessionMaxAge = 30 * time.Minute

// mimes are the types of the formats the editor writes; the sniffed type of a zip would be wrong for these.
var mimes = map[string]string{
	"docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
	"xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
	"pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
}

// MimeFor returns the media type for a file name, or fallback when the extension is not one the editor writes.
func MimeFor(name, fallback string) string {
	if m, ok := mimes[strings.ToLower(strings.TrimPrefix(path.Ext(name), "."))]; ok {
		return m
	}
	return fallback
}

// errQuota is returned by quotaReader when the body outgrows the workspace's free space.
var errQuota = errors.New("workspace storage quota exceeded")

// quotaReader fails the read that takes a body past the free space, so an oversized chunked save is cut off
// instead of being stored first and found too big afterwards.
type quotaReader struct {
	r    io.Reader
	left int64
}

func (q *quotaReader) Read(p []byte) (int, error) {
	n, err := q.r.Read(p)
	q.left -= int64(n)
	if q.left < 0 {
		return n, errQuota
	}
	return n, err
}

// ingestBody stores the body of a save as a blob, within the size cap and the workspace's free space. On failure it
// returns the status and message to answer with.
func (s *Service) ingestBody(e *core.RequestEvent, user, workspace string) (*blobs.Blob, int, string) {
	if n := e.Request.ContentLength; n > maxBytes {
		return nil, http.StatusRequestEntityTooLarge, "File too large for the editor"
	} else if n > 0 && s.Uploads != nil {
		if err := s.Uploads.CheckQuota(workspace, n); err != nil {
			return nil, http.StatusRequestEntityTooLarge, "Not enough storage"
		}
	}
	var body io.Reader = http.MaxBytesReader(e.Response, e.Request.Body, maxBytes)
	if s.Uploads != nil {
		// A chunked body has no Content-Length to check up front, so the quota is enforced while reading.
		free, limited, err := s.Uploads.Free(workspace)
		if err != nil {
			s.audit("quota read failed", user, err.Error())
			return nil, http.StatusInternalServerError, "Internal error"
		}
		if limited {
			body = &quotaReader{r: body, left: free}
		}
	}
	b, err := s.Store.Ingest(e.Request.Context(), workspace, body, "")
	if err != nil {
		var tooBig *http.MaxBytesError
		if errors.As(err, &tooBig) {
			return nil, http.StatusRequestEntityTooLarge, "File too large for the editor"
		}
		if errors.Is(err, errQuota) {
			return nil, http.StatusRequestEntityTooLarge, "Not enough storage"
		}
		s.audit("ingest failed", user, err.Error())
		return nil, http.StatusInternalServerError, "Internal error"
	}
	return b, http.StatusOK, ""
}

// save answers POST /api/items/{id}/office-save?lock=&ifVersion=: the body is the document's new bytes. The caller
// must hold the lock; ifVersion (the version the editor opened, then the one the last save returned) turns a change
// made before the lock was taken into a 409 instead of a silent overwrite. Answers the version row and blob.
func (s *Service) save(e *core.RequestEvent) error {
	f, err := s.editableFile(e)
	if err != nil {
		return err
	}
	q := e.Request.URL.Query()
	lock, ifVersion := q.Get("lock"), q.Get("ifVersion")
	if !officelock.Valid(lock) {
		return e.BadRequestError("A lock is required", nil)
	}
	if other, err := s.ownLock(f, lock, e.Auth.Id); err != nil {
		return e.InternalServerError("Failed to check the lock", err)
	} else if other != nil {
		return e.JSON(http.StatusConflict, s.heldBy(e, other))
	}

	blob, status, msg := s.ingestBody(e, e.Auth.Id, f.Workspace)
	if status != http.StatusOK {
		return e.Error(status, msg, nil)
	}
	mime := f.Mime
	if mime == "" {
		mime = MimeFor(f.Name, blob.Mime)
	}
	var versionID string
	err = s.App.RunInTransaction(func(tx core.App) error {
		cur, err := loadFile(tx, f.ID)
		if err != nil {
			return err
		}
		l, err := officelock.Current(tx.DB(), cur.ID, s.Now())
		if err != nil {
			return err
		}
		if l == nil || l.ID != lock {
			return router.NewApiError(http.StatusConflict, "The file was locked by someone else", nil)
		}
		if ifVersion != "" && cur.CurrentVersion != ifVersion {
			return router.NewApiError(http.StatusConflict, fmt.Sprintf("%q was changed since you opened it", cur.Name), nil)
		}
		if blob.SHA256 == cur.SHA && cur.SHA != "" {
			versionID = cur.CurrentVersion // the same bytes: nothing to record
			return nil
		}
		versionID, err = s.commitSave(tx, cur, l, e.Auth.Id, blob, mime)
		return err
	})
	if err != nil {
		var api *router.ApiError
		if errors.As(err, &api) {
			return api
		}
		return e.InternalServerError("Failed to save", err)
	}
	s.audit("save", e.Auth.Id, fmt.Sprintf("item=%s size=%d sha=%s", f.ID, blob.Size, blob.SHA256))
	if s.Uploads != nil && s.Uploads.Enqueue != nil {
		s.Uploads.Enqueue(e.Request.Context(), f.Workspace, blob.SHA256, mime)
	}
	realtime.NotifyFolders(s.App, f.Workspace, f.Parent)
	return e.JSON(http.StatusOK, map[string]any{"version": versionID, "sha256": blob.SHA256, "size": blob.Size})
}

// commitSave records a saved blob as the file's content under the one-version-per-session rule: the first save of an
// editing session adds a version labelled officelock.VersionLabel (and a "versioned" activity row), later saves under
// the same lock move that version to the newest blob. It returns the version row id. The caller has checked the lock.
func (s *Service) commitSave(tx core.App, cur *file, lock *officelock.Lock, user string, blob *blobs.Blob, mime string) (string, error) {
	if lock.SessionVersion != "" && lock.SessionVersion == cur.CurrentVersion && s.Now().Sub(officelock.Parse(lock.SessionStart)) < SessionMaxAge {
		return lock.SessionVersion, items.ReplaceVersionBlob(tx, cur.ID, lock.SessionVersion, user, blob, mime)
	}
	if err := items.AddVersion(tx, cur.ID, user, blob, mime); err != nil {
		return "", err
	}
	var versionID string
	if err := tx.DB().NewQuery("SELECT currentVersion FROM items WHERE id = {:id}").Bind(map[string]any{"id": cur.ID}).Row(&versionID); err != nil {
		return "", fmt.Errorf("read the new version of %s: %w", cur.ID, err)
	}
	if _, err := tx.DB().NewQuery("UPDATE file_versions SET label = {:l} WHERE id = {:id}").Bind(map[string]any{"l": officelock.VersionLabel, "id": versionID}).Execute(); err != nil {
		return "", fmt.Errorf("label version %s: %w", versionID, err)
	}
	if err := officelock.SetSession(tx.DB(), cur.ID, versionID, s.Now()); err != nil {
		return "", err
	}
	return versionID, activity.Record(tx.DB(), activity.Event{Workspace: cur.Workspace, Item: cur.ID, Actor: user, Action: activity.Versioned,
		Name: cur.Name, Type: types.TypeFile, Parent: cur.Parent, Editor: "office"})
}
