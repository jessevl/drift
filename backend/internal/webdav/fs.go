// @file fs.go
// @description The webdav.FileSystem over the item tree: Stat, OpenFile, Mkdir, RemoveAll and Rename, plus the PUT completion that reuses the upload path.
// Used by: server.go (one fileSystem per request).
//
// Writes map to the item domain: DELETE moves to the trash, MOVE is a move plus a rename, MKCOL creates a folder, and a
// PUT goes through uploads.Service.Complete, the same path as browser uploads. A PUT never overwrites a native item
// unless the client proves it saw the current version with If-Match; otherwise the upload is kept as a conflict copy.
package webdav

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"os"
	"path"
	"strings"
	"sync"
	"time"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"
	"golang.org/x/net/webdav"

	"drift/internal/items"
	"drift/internal/officelock"
	"drift/internal/realtime"
	"drift/internal/types"
	"drift/internal/uploads"
)

// fileSystem is the view of one workspace for one authenticated user.
type fileSystem struct {
	s     *Server
	ws    string
	actor string
	t     *tree

	// quotaAsked is set when the PROPFIND names a quota property (quota.go); the figures are read once per request.
	quotaAsked bool
	quotaOnce  sync.Once
	quota      map[xml.Name]webdav.Property
	quotaErr   error
}

func newFileSystem(s *Server, ws, actor string) *fileSystem {
	return &fileSystem{s: s, ws: ws, actor: actor, t: &tree{app: s.app, ws: ws, cache: s.cache}}
}

var _ webdav.FileSystem = (*fileSystem)(nil)

func (f *fileSystem) Stat(ctx context.Context, name string) (fs.FileInfo, error) {
	n, err := f.t.lookup(ctx, cleanPath(name))
	if err != nil {
		return nil, err
	}
	return &info{fsys: f, n: n}, nil
}

// isWrite says whether the open creates or replaces content. A plain O_RDWR is how the library opens a resource to
// patch its properties, so it is a read here.
func isWrite(flag int) bool {
	return flag&(os.O_WRONLY|os.O_CREATE|os.O_TRUNC|os.O_APPEND) != 0
}

func (f *fileSystem) OpenFile(ctx context.Context, name string, flag int, _ fs.FileMode) (webdav.File, error) {
	p := cleanPath(name)
	if isWrite(flag) {
		return f.openForWrite(ctx, p, flag)
	}
	n, err := f.t.lookup(ctx, p)
	if err != nil {
		return nil, err
	}
	if n.Dir {
		return &dirFile{propStore: propStore{f, n}, fsys: f, ctx: ctx, n: n, path: p}, nil
	}
	return &readFile{propStore: propStore{f, n}, fsys: f, n: n}, nil
}

// openForWrite stages the body of a PUT. The parent must exist and be a collection (409 otherwise); a collection at
// the path itself cannot be written (405).
func (f *fileSystem) openForWrite(ctx context.Context, p string, flag int) (webdav.File, error) {
	st := stateOf(ctx)
	if p == "/" {
		st.fail(http.StatusMethodNotAllowed, "The root is a collection")
		return nil, errIsDir
	}
	switch n, err := f.t.lookup(ctx, p); {
	case err == nil && n.Dir:
		st.fail(http.StatusMethodNotAllowed, "This path is a collection")
		return nil, errIsDir
	case err != nil && !errors.Is(err, os.ErrNotExist):
		return nil, err
	}
	if _, err := f.parentOf(ctx, p); err != nil {
		return nil, err
	}
	tmp, err := f.s.tempFile()
	if err != nil {
		return nil, err
	}
	return &writeFile{fsys: f, ctx: ctx, path: p, flag: flag, tmp: tmp}, nil
}

// parentOf returns the collection that holds the path, or os.ErrNotExist.
func (f *fileSystem) parentOf(ctx context.Context, p string) (*node, error) {
	parent, err := f.t.lookup(ctx, path.Dir(p))
	if err != nil {
		return nil, err
	}
	if !parent.Dir {
		return nil, errNotDir
	}
	return parent, nil
}

func (f *fileSystem) Mkdir(ctx context.Context, name string, _ fs.FileMode) error {
	p := cleanPath(name)
	st := stateOf(ctx)
	st.forget()
	if _, err := f.t.lookup(ctx, p); err == nil {
		return os.ErrExist
	} else if !errors.Is(err, os.ErrNotExist) {
		return err
	}
	parent, err := f.parentOf(ctx, p)
	if err != nil {
		return err
	}
	leaf, err := types.NormalizeName(types.TypeFolder, path.Base(p))
	if err != nil {
		st.fail(http.StatusBadRequest, err.Error())
		return err
	}
	err = f.s.app.RunInTransaction(func(tx core.App) error {
		col, err := tx.FindCachedCollectionByNameOrId("items")
		if err != nil {
			return err
		}
		rec := core.NewRecord(col)
		rec.Set("workspace", f.ws)
		rec.Set("parent", parent.ID)
		rec.Set("name", leaf)
		rec.Set("type", types.TypeFolder)
		rec.Set("createdBy", f.actor)
		rec.Set("updatedBy", f.actor)
		return tx.Save(rec)
	})
	if err != nil {
		return f.report(st, err)
	}
	return nil
}

// RemoveAll moves the item to the trash. Client junk (hidden items) is deleted for good: nobody could see it in the
// trash, and Finder creates and removes these files constantly.
func (f *fileSystem) RemoveAll(ctx context.Context, name string) error {
	p := cleanPath(name)
	st := stateOf(ctx)
	st.forget()
	if p == "/" {
		st.fail(http.StatusForbidden, "The root cannot be deleted")
		return fs.ErrPermission
	}
	n, err := f.t.lookup(ctx, p)
	if err != nil {
		return err
	}
	if _, err := items.SoftDelete(f.s.app, n.ID); err != nil {
		return f.report(st, err)
	}
	if n.Hidden {
		if err := items.PurgeRoot(f.s.app, n.ID); err != nil {
			return f.report(st, err)
		}
	}
	realtime.NotifyFolders(f.s.app, f.ws, n.Parent)
	return nil
}

// Rename implements MOVE (the library has already removed an overwritten destination).
func (f *fileSystem) Rename(ctx context.Context, oldName, newName string) error {
	from, to := cleanPath(oldName), cleanPath(newName)
	st := stateOf(ctx)
	st.forget()
	if from == "/" || to == "/" {
		st.fail(http.StatusForbidden, "The root cannot be moved")
		return fs.ErrPermission
	}
	src, err := f.t.lookup(ctx, from)
	if err != nil {
		return err
	}
	dstParent, err := f.parentOf(ctx, to)
	if err != nil {
		return err
	}
	if dst, err := f.t.lookup(ctx, to); err == nil && dst.ID != src.ID {
		st.fail(http.StatusPreconditionFailed, "The destination exists")
		return os.ErrExist
	}
	storedName, err := f.storedName(src, path.Base(to))
	if err != nil {
		st.fail(http.StatusForbidden, err.Error())
		return err
	}

	err = f.s.app.RunInTransaction(func(tx core.App) error {
		if storedName != src.storedName() {
			rec, err := tx.FindRecordById("items", src.ID)
			if err != nil {
				return err
			}
			rec.Set("name", storedName)
			rec.Set("updatedBy", f.actor)
			if err := tx.Save(rec); err != nil {
				return err
			}
		}
		if dstParent.ID != src.Parent {
			if _, err := items.Move(tx, f.actor, []string{src.ID}, dstParent.ID, items.ConflictError); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return f.report(st, err)
	}
	realtime.NotifyFolders(f.s.app, f.ws, src.Parent, dstParent.ID)
	return nil
}

// storedName is the item name for a name in the tree. A native item keeps its extension, and a page folder's name is
// the tree name without the page folder extension (".dpages").
func (f *fileSystem) storedName(src *node, treeName string) (string, error) {
	switch {
	case src.PageFolder:
		if len(treeName) <= len(pageFolderExt) || !strings.EqualFold(treeName[len(treeName)-len(pageFolderExt):], pageFolderExt) {
			return "", fmt.Errorf("a page must keep the %s extension", pageFolderExt)
		}
		return types.NormalizeName(types.TypeFolder, treeName[:len(treeName)-len(pageFolderExt)])
	case src.native():
		want, err := types.NormalizeName(src.Type, treeName)
		if err != nil {
			return "", err
		}
		if !strings.EqualFold(want, treeName) {
			return "", fmt.Errorf("a %s must keep its %s extension", src.Type, path.Ext(src.Name))
		}
		return want, nil
	}
	return types.NormalizeName(src.Type, treeName)
}

// storedName of an unchanged node.
func (n *node) storedName() string {
	if n.PageFolder {
		return strings.TrimSuffix(n.Name, pageFolderExt)
	}
	return n.Name
}

// report maps a domain error to the status the response will carry and returns it for the library to log.
func (f *fileSystem) report(st *reqState, err error) error {
	var apiErr *router.ApiError
	if errors.As(err, &apiErr) {
		st.fail(apiErr.Status, apiErr.Message)
		return err
	}
	st.fail(http.StatusInternalServerError, "Internal error")
	f.s.logf("%v", err)
	return err
}

// commitPut turns a staged PUT body into an item.
func (f *fileSystem) commitPut(w *writeFile) error {
	ctx, st := w.ctx, stateOf(w.ctx)
	st.forget()

	existing, err := f.t.lookup(ctx, w.path)
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return f.report(st, err)
	}
	if existing != nil && w.written == 0 && w.flag&os.O_TRUNC == 0 {
		return nil // opened for writing but never written: a LOCK on an existing file, for example
	}
	parent, err := f.parentOf(ctx, w.path)
	if err != nil {
		return f.report(st, err)
	}

	in := uploads.Input{
		Workspace: f.ws, Parent: parent.ID, Name: path.Base(w.path),
		Conflict: uploads.Suffix, Actor: f.actor, Path: w.tmp.Name(), Hidden: isJunk(path.Base(w.path)),
	}
	conflict := false
	if existing != nil {
		switch {
		case existing.Dir:
			st.fail(http.StatusMethodNotAllowed, "This path is a collection")
			return errIsDir
		}
		in.Name = existing.Name
		in.Hidden = false
		if holder, locked, lerr := officelock.LockedBy(f.s.app.DB(), existing.ID, time.Now()); lerr != nil {
			return f.report(st, lerr)
		} else if locked {
			st.fail(http.StatusLocked, officelock.Message(holder))
			return errors.New(officelock.Message(holder))
		}
		if f.mayReplace(existing, st.ifMatch) {
			in.Conflict = uploads.Replace
		} else {
			conflict = true
			in.Name = conflictName(existing)
		}
	}

	if existing != nil && !conflict && !existing.native() && existing.SHA != "" {
		// Same bytes as the current version: sync clients re-send unchanged files, and each would add a version.
		if same, err := fileHasSHA(w.tmp.Name(), existing.SHA); err == nil && same {
			w.etag = f.etagOf(existing)
			return nil
		}
	}
	if err := f.s.svc.CheckQuota(f.ws, w.written); err != nil {
		var apiErr *router.ApiError
		if errors.As(err, &apiErr) && apiErr.Status == http.StatusRequestEntityTooLarge {
			st.fail(http.StatusInsufficientStorage, apiErr.Message)
			return err
		}
		return f.report(st, err)
	}
	res, err := f.s.svc.Complete(ctx, in)
	if err != nil {
		return f.report(st, err)
	}
	if res.Status == uploads.Failed {
		status := res.Code
		if status == http.StatusRequestEntityTooLarge {
			status = http.StatusInsufficientStorage
		}
		if status < 400 {
			status = http.StatusInternalServerError
		}
		st.fail(status, res.Error)
		return errors.New(res.Error)
	}
	if res.Warning != "" {
		f.s.logf("PUT %s: %s", w.path, res.Warning)
	}

	var etag string
	if saved, err := f.t.byID(res.Item); err == nil {
		etag = f.etagOf(saved)
	}
	w.etag = etag
	if conflict {
		st.mu.Lock()
		st.out.conflict, st.out.etag = path.Join(path.Dir(w.path), res.Name), etag
		st.mu.Unlock()
	}
	realtime.NotifyFolders(f.s.app, f.ws, parent.ID)
	return nil
}

// mayReplace says whether a PUT may overwrite the existing item. Plain files keep their history as versions, so
// they are replaced unless the client names an out-of-date version. A native item is replaced only when the client
// sends the ETag it last saw.
func (f *fileSystem) mayReplace(existing *node, ifMatch string) bool {
	if ifMatch == "" {
		return !existing.native()
	}
	return etagMatches(ifMatch, f.etagOf(existing))
}

// etagMatches implements If-Match's comparison: "*" or any listed entity tag, weak markers ignored.
func etagMatches(header, etag string) bool {
	for _, part := range strings.Split(header, ",") {
		part = strings.TrimPrefix(strings.TrimSpace(part), "W/")
		if part == "*" || part == etag {
			return true
		}
	}
	return false
}

// conflictName is "Name (conflict).ext" (the page folder's own file name for a page folder).
func conflictName(n *node) string {
	name := n.Name
	ext := ""
	if def, ok := types.ByType(n.Type); ok && def.Extension != "" && strings.HasSuffix(strings.ToLower(name), def.Extension) {
		ext = name[len(name)-len(def.Extension):]
	} else if e := path.Ext(name); e != "" && e != name {
		ext = e
	}
	return strings.TrimSuffix(name, ext) + " (conflict)" + ext
}

// isJunk matches the files Finder and other clients scatter around: AppleDouble files and .DS_Store.
func isJunk(name string) bool {
	return name == ".DS_Store" || strings.HasPrefix(name, "._")
}

// fileHasSHA reports whether the file at path hashes (SHA-256, hex) to want, the way blobs are addressed.
func fileHasSHA(path, want string) (bool, error) {
	in, err := os.Open(path)
	if err != nil {
		return false, err
	}
	defer in.Close()
	h := sha256.New()
	if _, err := io.Copy(h, in); err != nil {
		return false, err
	}
	return hex.EncodeToString(h.Sum(nil)) == want, nil
}
