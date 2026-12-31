// @file service.go
// @description The upload completion path shared by tus and the batch endpoint: ingest the staged file, then create or update the item in one transaction.
// Used by: tus.go, batch.go.
//
// A finished upload is a staged file plus where it should go (workspace, folder, name) and what to do when the name
// is taken (suffix, replace, skip). Native extensions and .excalidraw files are read as packages and become native
// items; a package that does not validate becomes a plain file with a warning in its meta.
package uploads

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"strconv"
	"strings"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"

	"drift/internal/activity"
	"drift/internal/bases"
	"drift/internal/blobs"
	"drift/internal/extract"
	"drift/internal/items"
	"drift/internal/officelock"
	"drift/internal/realtime"
	"drift/internal/types"
	"drift/internal/types/pkg"
)

// Conflict says what happens when the target name is taken.
type Conflict string

const (
	// Suffix keeps both: the new file becomes "Name (2).ext".
	Suffix Conflict = "suffix"
	// Replace adds a new version to the existing file (or overwrites the existing native document).
	Replace Conflict = "replace"
	// Skip leaves the existing item alone.
	Skip Conflict = "skip"
	// Ask refuses with 409 when the name is taken and stores nothing, so the client can show its conflict dialog and
	// send the file again with one of the modes above.
	Ask Conflict = "ask"
)

// ParseConflict reads the metadata value; empty means Suffix.
func ParseConflict(v string) (Conflict, error) {
	switch Conflict(v) {
	case "", Suffix:
		return Suffix, nil
	case Replace, Skip, Ask:
		return Conflict(v), nil
	}
	return "", fmt.Errorf("conflict must be suffix, replace, skip or ask, not %q", v)
}

// guessName is the name a file will most likely get as an item: an Excalidraw scene becomes a whiteboard. It lets
// an upload be refused before any byte is sent; Complete decides for real.
func guessName(name string) string {
	const scene = ".excalidraw"
	if len(name) > len(scene) && strings.EqualFold(name[len(name)-len(scene):], scene) {
		def, _ := types.ByType(types.TypeWhiteboard)
		return name[:len(name)-len(scene)] + def.Extension
	}
	return name
}

// Status is what happened to one uploaded file.
type Status string

const (
	Created  Status = "created"
	Replaced Status = "replaced"
	Skipped  Status = "skipped"
	Failed   Status = "error"
)

// Service completes uploads.
type Service struct {
	App   core.App
	Store *blobs.Store
	// DefaultQuota is the storage limit of a workspace without its own; 0 is unlimited.
	DefaultQuota int64
	// Enqueue queues the follow-up jobs of a stored file (thumbnails). May be nil.
	Enqueue func(ctx context.Context, workspace, sha, mime string)
}

// Input is one staged file and its destination.
type Input struct {
	// ID is the id the client chose for the new item, or for the new version of a replace (repeat.go). Optional.
	ID        string
	Workspace string
	Parent    string // a folder id, "" or "root"
	Name      string
	Conflict  Conflict
	Actor     string
	Path      string // the staged file; Complete reads it but never deletes it
	// IfVersion makes a Replace conditional: the id of the version the caller edited. When the file has moved on to
	// another version the upload fails with 409 and nothing is stored (the editor offers "Save as copy" or "Overwrite").
	IfVersion string
	// Hidden stores a new plain file as WebDAV client junk (._* and .DS_Store): never listed, searched or counted.
	Hidden bool
	// Plain stores the bytes as a file even when they are an item package (file requests: an anonymous sender's
	// upload is never parsed as a document).
	Plain bool
	// Modified is the file's modified time on the sender's device (the `modified` upload field). A new photo or video
	// without a date in its name takes it as its capture date until the extraction job finds one in the file itself. Zero: none.
	Modified time.Time
}

// Bounds of an accepted `modified` value: a camera roll holds nothing older than 1980, and a clock a day ahead is
// still a clock; anything else is a wrong clock or a mangled value and is ignored.
var modifiedFloor = time.Date(1980, 1, 1, 0, 0, 0, 0, time.UTC)

const modifiedSlack = 24 * time.Hour

// ParseModified reads a `modified` value (Unix milliseconds). It returns the zero time for an empty, malformed,
// future (more than a day ahead) or pre-1980 value, so the upload keeps today's behaviour.
func ParseModified(v string, now time.Time) time.Time {
	ms, err := strconv.ParseInt(strings.TrimSpace(v), 10, 64)
	if err != nil {
		return time.Time{}
	}
	return clampModified(ms, now)
}

// clampModified is ParseModified for a number.
func clampModified(ms int64, now time.Time) time.Time {
	if ms < modifiedFloor.UnixMilli() || ms > now.Add(modifiedSlack).UnixMilli() {
		return time.Time{}
	}
	return time.UnixMilli(ms).UTC()
}

// Result reports one file. Item is empty for skipped and failed files.
type Result struct {
	Name    string `json:"name"`
	Status  Status `json:"status"`
	Item    string `json:"item,omitempty"`
	Type    string `json:"type,omitempty"`
	Warning string `json:"warning,omitempty"`
	Error   string `json:"error,omitempty"`
	// Code is the HTTP status the failure corresponds to.
	Code int `json:"code,omitempty"`
}

// Complete stores the staged file as an item. Failures that concern only this file come back as a Result with
// Status Failed (so a batch can go on); an error return means the server could not do its job.
func (s *Service) Complete(ctx context.Context, in Input) (Result, error) {
	res, err := s.complete(ctx, in)
	if in.ID != "" && (err != nil || res.Status == Failed) {
		// The first send of this file may have finished while this one ran: then its id is what stopped this one.
		if done, _, lookErr := s.earlier(in.Workspace, in.Actor, in.ID); lookErr == nil && done != nil {
			return *done, nil
		}
	}
	return res, err
}

func (s *Service) complete(ctx context.Context, in Input) (Result, error) {
	res := Result{Name: in.Name}
	fail := func(code int, format string, args ...any) (Result, error) {
		res.Status, res.Code, res.Error = Failed, code, fmt.Sprintf(format, args...)
		return res, nil
	}

	parent, err := items.ResolveParent(s.App, in.Workspace, in.Parent)
	if err != nil {
		return failFrom(res, err), nil
	}
	if in.ID != "" {
		done, id, err := s.earlier(in.Workspace, in.Actor, in.ID)
		if err != nil {
			return res, err
		}
		if done != nil {
			return *done, nil
		}
		in.ID = id
	}
	f, err := os.Open(in.Path)
	if err != nil {
		return res, fmt.Errorf("open staged upload: %w", err)
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil {
		return res, err
	}

	// Decide what the file is before any bytes move: a package becomes a native item under its own name.
	target := plan{name: in.Name, itemType: types.TypeFile}
	if in.Plain {
		// Stored as the bytes they are: nothing an anonymous sender uploads is parsed as a package.
	} else if native, warning := s.readNative(f, info.Size(), in.Name); native != nil {
		target = plan{name: native.name, itemType: native.pkg.Type, pkg: native.pkg}
		if native.pkg.Tree != nil { // a page folder: its name is the file name without .dpages
			target.itemType = types.TypeFolder
		}
	} else if warning != "" {
		target.warning = warning
	}
	name, err := types.NormalizeName(target.itemType, target.name)
	if err != nil {
		return fail(http.StatusBadRequest, "Invalid file name %q: %v", in.Name, err)
	}
	res.Name = name
	shown := name // the name as the user sees it; a page folder `Budget` is the file Budget.dpages
	pageFolder := target.pkg != nil && target.pkg.Tree != nil
	if pageFolder {
		shown = name + types.PageFolderExtension()
		res.Name = shown
	}

	var existing *items.Found
	if pageFolder {
		existing, err = items.FindOccupant(s.App, in.Workspace, parent, name)
	} else {
		existing, err = items.FindByName(s.App, in.Workspace, parent, name)
	}
	if err != nil {
		return res, err
	}
	if existing != nil && (in.Conflict == Skip || in.Conflict == Ask) {
		same, err := s.sameFile(existing, f, info.Size())
		if err != nil {
			return res, err
		}
		if same {
			// The file is here already, so there is nothing to ask; sending a photo again can still bring the date it lacked.
			if err := s.adoptDate(in.Workspace, parent, existing.ID, extract.StartDate(existing.Name, in.Modified)); err != nil {
				return res, err
			}
			res.Status, res.Item, res.Type = Skipped, existing.ID, existing.Type
			return res, nil
		}
	}
	if existing != nil && in.Conflict == Skip {
		res.Status, res.Item, res.Type = Skipped, existing.ID, existing.Type
		return res, nil
	}
	if existing != nil && in.Conflict == Ask {
		return fail(http.StatusConflict, "%q already exists in this folder", shown)
	}

	if pageFolder {
		return s.completePageFolder(ctx, in, parent, name, existing, target, res)
	}
	if target.pkg != nil {
		return s.completeNative(ctx, in, parent, name, existing, target, res)
	}
	return s.completeFile(ctx, in, parent, name, existing, target, f, res)
}

// plan is how a staged file will be stored.
type plan struct {
	name     string
	itemType string
	pkg      *pkg.Package
	warning  string
}

type nativeRead struct {
	name string
	pkg  *pkg.Package
}

// readNative tries to read a file with a native extension (or .excalidraw) as a package. A file that is not such a
// file returns (nil, ""); one that is, but does not validate, returns (nil, warning).
func (s *Service) readNative(f *os.File, size int64, name string) (*nativeRead, string) {
	if guess := guessName(name); guess != name {
		p, err := pkg.ImportExcalidraw(io.NewSectionReader(f, 0, size))
		if err != nil {
			return nil, "This Excalidraw file could not be converted to a whiteboard: " + err.Error()
		}
		return &nativeRead{name: guess, pkg: p}, ""
	}
	if base, ok := cutPageFolderExt(name); ok {
		p, err := pkg.ReadTree(f, size)
		if err != nil {
			return nil, "This file is not a valid page folder package, so it was stored as a plain file: " + err.Error()
		}
		return &nativeRead{name: base, pkg: p}, ""
	}
	itemType := types.FromName(name)
	if itemType == types.TypeFile {
		return nil, ""
	}
	p, err := pkg.Read(f, size)
	if err == nil && p.Type != itemType {
		err = fmt.Errorf("the file is a %s package, not a %s", p.Type, itemType)
	}
	if err != nil {
		return nil, "This file is not a valid " + itemType + " package, so it was stored as a plain file: " + err.Error()
	}
	return &nativeRead{name: name, pkg: p}, ""
}

// cutPageFolderExt returns the name without the page folder extension (".dpages"), if it has it.
func cutPageFolderExt(name string) (string, bool) {
	ext := types.PageFolderExtension()
	if len(name) > len(ext) && strings.EqualFold(name[len(name)-len(ext):], ext) {
		return name[:len(name)-len(ext)], true
	}
	return "", false
}

// completePageFolder recreates a page folder from a .dpages package, or replaces the contents of the existing one.
// Assets go in first (they are blobs of their own); the pages then reference them and take their reference counts.
func (s *Service) completePageFolder(ctx context.Context, in Input, parent, name string, existing *items.Found, target plan, res Result) (Result, error) {
	for _, a := range target.pkg.Assets {
		if err := s.ingestAsset(ctx, in.Workspace, a); err != nil {
			return s.asPlainFile(ctx, in, parent, err, res)
		}
	}
	ext := types.PageFolderExtension()
	replace := existing != nil && in.Conflict == Replace && existing.IsPageFolder()
	err := s.App.RunInTransaction(func(tx core.App) error {
		if replace {
			res.Status, res.Item = Replaced, existing.ID
			res.Name = existing.Name + ext
			return items.ReplacePageFolder(tx, existing.ID, in.Actor, target.pkg.Tree)
		}
		id, final, err := items.CreatePageFolder(tx, items.NewPageFolder{
			Workspace: in.Workspace, Parent: parent, Name: name, Actor: in.Actor, Tree: target.pkg.Tree,
		})
		res.Status, res.Item, res.Name = Created, id, final+ext
		return err
	})
	if err != nil {
		var apiErr *router.ApiError
		if errors.As(err, &apiErr) || strings.Contains(err.Error(), "validation") {
			return s.asPlainFile(ctx, in, parent, err, res)
		}
		return failOrError(res, err)
	}
	res.Type = types.TypeFolder
	s.announce(in.Workspace, parent, res)
	return res, nil
}

// completeFile stores a plain file: ingest the bytes, then create the item or add a version.
func (s *Service) completeFile(ctx context.Context, in Input, parent, name string, existing *items.Found, target plan, f *os.File, res Result) (Result, error) {
	mime, err := DetectMime(f, name)
	if err != nil {
		return res, err
	}
	if _, err := f.Seek(0, io.SeekStart); err != nil {
		return res, err
	}
	blob, err := s.Store.Ingest(ctx, in.Workspace, f, mime)
	if err != nil {
		return res, fmt.Errorf("store %q: %w", name, err)
	}

	replace := existing != nil && in.Conflict == Replace && existing.Type == types.TypeFile
	err = s.App.RunInTransaction(func(tx core.App) error {
		if replace {
			if holder, locked, err := officelock.LockedBy(tx.DB(), existing.ID, time.Now()); err != nil {
				return err
			} else if locked {
				return router.NewApiError(http.StatusConflict, officelock.Message(holder), nil)
			}
			if in.IfVersion != "" {
				var current string
				if err := tx.DB().NewQuery("SELECT COALESCE(currentVersion, '') FROM items WHERE id = {:id}").Bind(dbx.Params{"id": existing.ID}).Row(&current); err != nil {
					return fmt.Errorf("read the current version of %s: %w", existing.ID, err)
				}
				if current != in.IfVersion {
					return router.NewApiError(http.StatusConflict, fmt.Sprintf("%q was changed since you opened it", name), nil)
				}
			}
			res.Status, res.Item = Replaced, existing.ID
			if err := items.AddVersionWithID(tx, in.ID, existing.ID, in.Actor, blob, mime); err != nil {
				return err
			}
			if in.Actor != "" {
				if err := activity.Record(tx.DB(), activity.Event{Workspace: in.Workspace, Item: existing.ID, Actor: in.Actor, Action: activity.Versioned, Name: existing.Name, Type: types.TypeFile, Parent: parent}); err != nil {
					return fmt.Errorf("log the new version of %s: %w", existing.ID, err)
				}
			}
			return nil
		}
		id, final, err := items.CreateFile(tx, items.NewFile{
			ID: in.ID, Workspace: in.Workspace, Parent: parent, Name: name, Mime: mime, Actor: in.Actor, Blob: blob, Warning: target.warning, Hidden: in.Hidden, TakenHint: extract.StartDate(name, in.Modified),
		})
		res.Status, res.Item, res.Name = Created, id, final
		return err
	})
	if err != nil {
		return failOrError(res, err)
	}
	res.Type, res.Warning = types.TypeFile, target.warning
	if s.Enqueue != nil {
		s.Enqueue(ctx, in.Workspace, blob.SHA256, mime)
	}
	s.announce(in.Workspace, parent, res)
	return res, nil
}

// completeNative stores a package as a native item: assets first (they are blobs of their own), then the item.
func (s *Service) completeNative(ctx context.Context, in Input, parent, name string, existing *items.Found, target plan, res Result) (Result, error) {
	for _, a := range target.pkg.Assets {
		if err := s.ingestAsset(ctx, in.Workspace, a); err != nil {
			// A broken asset makes the whole package invalid; the caller stores the file as it came instead.
			return s.asPlainFile(ctx, in, parent, err, res)
		}
	}

	replace := existing != nil && in.Conflict == Replace && existing.Type == target.itemType
	var report items.AlbumReport
	err := s.App.RunInTransaction(func(tx core.App) error {
		if replace {
			res.Status, res.Item = Replaced, existing.ID
			if err := items.ReplaceNative(tx, existing.ID, in.Actor, target.pkg.Doc, target.pkg.Meta, &report); err != nil {
				return err
			}
			if target.itemType == types.TypeBase {
				return bases.ClearRows(tx, existing.ID) // the package's rows replace the old ones
			}
			return nil
		}
		id, final, err := items.CreateNative(tx, items.NewNative{
			ID: in.ID, Workspace: in.Workspace, Parent: parent, Name: name, Type: target.itemType, Actor: in.Actor,
			Doc: target.pkg.Doc, Meta: target.pkg.Meta, Report: &report,
		})
		res.Status, res.Item, res.Name = Created, id, final
		return err
	})
	if err != nil {
		// The package passed validation but the database refused it (for example an enum value): keep the bytes.
		var apiErr *router.ApiError
		if errors.As(err, &apiErr) || strings.Contains(err.Error(), "validation") {
			return s.asPlainFile(ctx, in, parent, err, res)
		}
		return failOrError(res, err)
	}
	if target.itemType == types.TypeBase && target.pkg.Rows != nil {
		// The rows go in after the item exists, in chunks of their own (a 100,000-row package is not one transaction).
		if _, err := bases.ImportPackage(s.App, res.Item, in.Actor, target.pkg, nil); err != nil {
			return failOrError(res, fmt.Errorf("load the rows of %s: %w", res.Name, err))
		}
	}
	res.Type = target.itemType
	// An album package lists photos by content; the ones this workspace does not hold are left out, and the report says which.
	res.Warning = report.Warning()
	s.announce(in.Workspace, parent, res)
	return res, nil
}

// asPlainFile stores a file that looked like a package but could not be restored as an ordinary file with a warning.
func (s *Service) asPlainFile(ctx context.Context, in Input, parent string, cause error, res Result) (Result, error) {
	f, err := os.Open(in.Path)
	if err != nil {
		return res, err
	}
	defer f.Close()
	name := in.Name
	// The package's name may differ from the file's (.excalidraw), so look the plain name up afresh.
	existing, err := items.FindByName(s.App, in.Workspace, parent, name)
	if err != nil {
		return res, err
	}
	if existing != nil && in.Conflict == Skip {
		res.Status, res.Item, res.Type = Skipped, existing.ID, existing.Type
		return res, nil
	}
	if existing != nil && in.Conflict == Ask {
		res.Status, res.Code, res.Error = Failed, http.StatusConflict, fmt.Sprintf("%q already exists in this folder", name)
		return res, nil
	}
	res.Name = name
	return s.completeFile(ctx, in, parent, name, existing, plan{name: name, itemType: types.TypeFile, warning: "The package could not be restored, so it was stored as a plain file: " + cause.Error()}, f, res)
}

func (s *Service) ingestAsset(ctx context.Context, workspace string, a pkg.Asset) error {
	rc, err := a.Open()
	if err != nil {
		return err
	}
	defer rc.Close()
	_, err = s.Store.Ingest(ctx, workspace, rc, a.Mime)
	return err
}

// announce tells realtime that the folder changed. Replacing a version writes with SQL and fires no record event.
func (s *Service) announce(workspace, parent string, res Result) {
	if res.Status == Replaced {
		realtime.NotifyFolders(s.App, workspace, parent)
	}
}

// failFrom turns a domain error into a failed result.
func failFrom(res Result, err error) Result {
	res.Status, res.Error, res.Code = Failed, err.Error(), http.StatusInternalServerError
	var apiErr *router.ApiError
	if errors.As(err, &apiErr) {
		res.Code, res.Error = apiErr.Status, apiErr.Message
	}
	return res
}

// failOrError reports domain errors (a name that cannot be used, a deleted folder) as failed files and everything
// else as a server error.
func failOrError(res Result, err error) (Result, error) {
	var apiErr *router.ApiError
	if errors.As(err, &apiErr) && apiErr.Status < http.StatusInternalServerError {
		return failFrom(res, err), nil
	}
	return res, err
}
