// @file save.go
// @description Saving an edit (the browser's render, the recipe and the base version) as a new version with the original's EXIF, and Revert to original.
// Used by: imageedit.go (RegisterRoutes).
//
// Both write in one transaction that also checks the version the editor opened (409 when the file moved on) and the
// document editor's lock, like an upload over the file. The extension follows the stored format (decision 4): a HEIC,
// AVIF or raw edit is saved as JPEG and the file is renamed to .jpg with the usual " (2)" suffix when that name is
// taken; the meta remembers the old name so that Revert can give it back.
package imageedit

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"path/filepath"
	"strings"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"

	"drift/internal/activity"
	"drift/internal/blobs"
	"drift/internal/items"
	"drift/internal/officelock"
	"drift/internal/realtime"
	"drift/internal/types"
)

const (
	// maxBody bounds a save: a 100-megapixel JPEG at quality 92 is well under it.
	maxBody = 200 << 20
	// maxRecipe bounds the recipe JSON. The global edits are a few kilobytes; brush strokes of masks (stored as
	// points) and heal spots can take much more. It stays well under file_versions.meta's 256 KB bound.
	maxRecipe = 192 << 10
	// originalHead is how much of the original is read to find its EXIF (the same reach as the date extraction).
	originalHead = 1 << 20
)

// extensions are the names a stored format may carry; the first is the one a renamed file gets.
var extensions = map[string][]string{
	"image/jpeg": {".jpg", ".jpeg", ".jpe", ".jfif"},
	"image/webp": {".webp"},
	"image/png":  {".png"},
}

// nameFor returns the name with the extension of the stored format, or the name itself when it already fits.
func nameFor(name, mime string) string {
	ext := strings.ToLower(filepath.Ext(name))
	for _, ok := range extensions[mime] {
		if ext == ok {
			return name
		}
	}
	return strings.TrimSuffix(name, filepath.Ext(name)) + extensions[mime][0]
}

// parseRecipe checks that the recipe is a JSON object with a whole version number v of at least 1.
func parseRecipe(raw string) (json.RawMessage, int, bool) {
	if raw == "" || len(raw) > maxRecipe {
		return nil, 0, false
	}
	var head struct {
		V *float64 `json:"v"`
	}
	if err := json.Unmarshal([]byte(raw), &head); err != nil || head.V == nil || *head.V < 1 || *head.V != float64(int(*head.V)) {
		return nil, 0, false
	}
	return json.RawMessage(raw), int(*head.V), true
}

// result is what save and revert answer.
type result struct {
	Version string `json:"version"`
	Name    string `json:"name"`
}

func (s *Service) save(e *core.RequestEvent) error {
	f, err := s.loadFile(e)
	if err != nil {
		return err
	}
	if err := e.Request.ParseMultipartForm(32 << 20); err != nil {
		return e.BadRequestError("Send multipart form data with version, base, recipe and file", err)
	}
	opened, baseID := e.Request.FormValue("version"), e.Request.FormValue("base")
	recipe, v, ok := parseRecipe(e.Request.FormValue("recipe"))
	if opened == "" || !ok {
		return e.BadRequestError("Send the version you opened and a recipe with a version number v", nil)
	}
	base, err := loadVersion(e.App.DB(), f.ID, baseID)
	if err != nil {
		return err
	}
	if base == nil {
		return e.BadRequestError("The base is not a version of this file", nil)
	}
	part, _, err := e.Request.FormFile("file")
	if err != nil {
		return e.BadRequestError("Send the rendered picture as file", err)
	}
	picture, err := io.ReadAll(io.LimitReader(part, maxBody+1))
	part.Close()
	if err != nil {
		return fmt.Errorf("read the rendered picture: %w", err)
	}
	mime := http.DetectContentType(picture)
	if _, ok := extensions[mime]; !ok || len(picture) > maxBody {
		return e.BadRequestError("The picture must be a JPEG, WebP or PNG", nil)
	}
	if f.Version != opened {
		return router.NewApiError(http.StatusConflict, "This picture was changed since you opened it", nil)
	}

	head, err := s.head(base.SHA)
	if err != nil {
		return err
	}
	picture = spliceEXIF(mime, picture, head)
	if err := s.Uploads.CheckQuota(f.Workspace, int64(len(picture))); err != nil {
		return err
	}
	blob, err := s.Store.Ingest(e.Request.Context(), f.Workspace, bytes.NewReader(picture), mime)
	if err != nil {
		return fmt.Errorf("store the edited picture: %w", err)
	}

	meta := versionMeta{Edit: &Edit{V: v, Recipe: recipe, Base: base.ID}}
	if previous := parseMeta(f.Meta); previous.Edit != nil {
		meta.RenamedFrom = previous.RenamedFrom // re-editing an edit that was renamed keeps the way back
	}
	var out result
	err = e.App.RunInTransaction(func(tx core.App) error {
		newVersion, name, err := s.addVersion(tx, f, opened, e.Auth.Id, blob, mime, nameFor(f.Name, mime))
		if err != nil {
			return err
		}
		if name != f.Name {
			meta.RenamedFrom = f.Name
		}
		encoded, err := json.Marshal(meta)
		if err != nil {
			return err
		}
		if _, err := tx.DB().NewQuery("UPDATE file_versions SET meta = {:m}, editBase = {:b} WHERE id = {:v}").
			Bind(dbx.Params{"m": string(encoded), "b": base.ID, "v": newVersion}).Execute(); err != nil {
			return fmt.Errorf("store the recipe of %s: %w", newVersion, err)
		}
		out = result{Version: newVersion, Name: name}
		return nil
	})
	if err != nil {
		return err
	}
	s.after(e, f, blob.SHA256, mime)
	return e.JSON(http.StatusOK, out)
}

func (s *Service) revert(e *core.RequestEvent) error {
	f, err := s.loadFile(e)
	if err != nil {
		return err
	}
	var in struct {
		Version string `json:"version"`
	}
	if err := e.BindBody(&in); err != nil || in.Version == "" {
		return e.BadRequestError(`Send {"version"}`, nil)
	}
	if f.Version != in.Version {
		return router.NewApiError(http.StatusConflict, "This picture was changed since you opened it", nil)
	}
	meta := parseMeta(f.Meta)
	if meta.Edit == nil {
		return e.BadRequestError("This picture is not an edit", nil)
	}
	base, err := loadVersion(e.App.DB(), f.ID, meta.Edit.Base)
	if err != nil {
		return err
	}
	if base == nil {
		return e.BadRequestError("The original of this edit is no longer kept", nil)
	}
	var blob blobs.Blob
	if err := e.App.DB().NewQuery("SELECT id, workspace, sha256, size, mime, storageKey, refCount FROM blobs WHERE id = {:id}").
		Bind(dbx.Params{"id": base.Blob}).One(&blob); err != nil {
		return fmt.Errorf("load the original of %s: %w", f.ID, err)
	}
	name := f.Name
	if meta.RenamedFrom != "" {
		name = meta.RenamedFrom
	}
	var out result
	err = e.App.RunInTransaction(func(tx core.App) error {
		newVersion, final, err := s.addVersion(tx, f, in.Version, e.Auth.Id, &blob, base.Mime, name)
		out = result{Version: newVersion, Name: final}
		return err
	})
	if err != nil {
		return err
	}
	s.after(e, f, blob.SHA256, base.Mime)
	return e.JSON(http.StatusOK, out)
}

// addVersion makes the blob the file's current version (after the lock and version checks), renames the file when
// name differs, logs the new version, and returns the version id and the final name.
func (s *Service) addVersion(tx core.App, f *file, opened, actor string, blob *blobs.Blob, mime, name string) (string, string, error) {
	if holder, locked, err := officelock.LockedBy(tx.DB(), f.ID, time.Now()); err != nil {
		return "", "", err
	} else if locked {
		return "", "", router.NewApiError(http.StatusConflict, officelock.Message(holder), nil)
	}
	var current string
	if err := tx.DB().NewQuery("SELECT COALESCE(currentVersion, '') FROM items WHERE id = {:id}").Bind(dbx.Params{"id": f.ID}).Row(&current); err != nil {
		return "", "", fmt.Errorf("read the current version of %s: %w", f.ID, err)
	}
	if current != opened {
		return "", "", router.NewApiError(http.StatusConflict, "This picture was changed since you opened it", nil)
	}
	if err := items.AddVersion(tx, f.ID, actor, blob, mime); err != nil {
		return "", "", err
	}
	final, err := items.RenameFile(tx, f.ID, name)
	if err != nil {
		return "", "", err
	}
	if err := activity.Record(tx.DB(), activity.Event{Workspace: f.Workspace, Item: f.ID, Actor: actor, Action: activity.Versioned, Name: final, Type: types.TypeFile, Parent: f.Parent}); err != nil {
		return "", "", fmt.Errorf("log the new version of %s: %w", f.ID, err)
	}
	var newVersion string
	if err := tx.DB().NewQuery("SELECT currentVersion FROM items WHERE id = {:id}").Bind(dbx.Params{"id": f.ID}).Row(&newVersion); err != nil {
		return "", "", fmt.Errorf("read the new version of %s: %w", f.ID, err)
	}
	return newVersion, final, nil
}

// after queues thumbnails and extraction for the item (as an upload does) and tells the folder's viewers.
func (s *Service) after(e *core.RequestEvent, f *file, sha, mime string) {
	if s.Uploads != nil && s.Uploads.Enqueue != nil {
		s.Uploads.Enqueue(e.Request.Context(), f.Workspace, sha, mime)
	}
	realtime.NotifyFolders(e.App, f.Workspace, f.Parent)
}

// head reads the start of a stored blob, where its EXIF is.
func (s *Service) head(sha string) ([]byte, error) {
	rc, _, _, err := s.Store.Open(sha)
	if err != nil {
		return nil, fmt.Errorf("open the original: %w", err)
	}
	defer rc.Close()
	b, err := io.ReadAll(io.LimitReader(rc, originalHead))
	if err != nil {
		return nil, fmt.Errorf("read the original: %w", err)
	}
	return b, nil
}
