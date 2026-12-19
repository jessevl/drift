// @file files.go
// @description The webdav.File and os.FileInfo implementations: directories, lazily opened file reads, package reads of native items, and staged writes.
// Used by: fs.go.
//
// Nothing here opens a blob or builds a package until a byte is read: PROPFIND asks for the size and type of every
// child, and doing real work per child would turn a listing into a download. Native items report the exact size of
// the package a GET would stream (pkg.Size, computed from metadata), because clients compare it with what they get.
package webdav

import (
	"bytes"
	"context"
	"errors"
	"io"
	"io/fs"
	"mime"
	"os"
	"path"
	"sync"
	"time"

	"golang.org/x/net/webdav"

	"drift/internal/export"
	"drift/internal/types"
	"drift/internal/types/pkg"
)

// info is the os.FileInfo of a node. It also implements webdav.ETager and webdav.ContentTyper, so the library never
// opens the file to guess them.
type info struct {
	fsys *fileSystem
	n    *node

	once sync.Once
	size int64
}

func (i *info) Name() string { return i.n.Name }

func (i *info) Size() int64 {
	if i.n.Dir {
		return 0
	}
	if i.n.native() {
		i.once.Do(func() {
			size, err := i.fsys.packageSize(i.n)
			if err != nil {
				i.fsys.s.logf("size of %s: %v", i.n.ID, err)
				size = i.n.StoredSize
			}
			i.size = size
		})
		return i.size
	}
	return i.n.StoredSize
}

func (i *info) Mode() fs.FileMode {
	if i.n.Dir {
		return fs.ModeDir | 0o755
	}
	return 0o644
}

func (i *info) ModTime() time.Time { return i.n.Updated }
func (i *info) IsDir() bool        { return i.n.Dir }
func (i *info) Sys() any           { return nil }

func (i *info) ETag(context.Context) (string, error) { return i.fsys.etagOf(i.n), nil }

func (i *info) ContentType(context.Context) (string, error) {
	switch {
	case i.n.native():
		return "application/zip", nil
	case i.n.Mime != "":
		return i.n.Mime, nil
	}
	if t := mime.TypeByExtension(path.Ext(i.n.Name)); t != "" {
		return t, nil
	}
	return "application/octet-stream", nil
}

// etagOf is the content hash for files and "<id>-<updated>" for native items (the same value the REST download uses).
// A page folder's tag also changes when any of its subpages does (export.PageFolderETag).
func (fsys *fileSystem) etagOf(n *node) string {
	if n.SHA != "" && !n.native() {
		return `"` + n.SHA + `"`
	}
	if n.PageFolder {
		tag, err := export.PageFolderETag(fsys.s.app.DB(), n.ID)
		if err == nil {
			return tag
		}
		fsys.s.logf("etag of page folder %s: %v", n.ID, err)
	}
	return `"` + n.ID + "-" + n.UpdatedRaw + `"`
}

// dirFile is an open directory.
type dirFile struct {
	propStore
	fsys *fileSystem
	ctx  context.Context
	n    *node
	path string

	loaded   bool
	children []os.FileInfo
	pos      int
}

func (d *dirFile) Close() error { return nil }
func (d *dirFile) Read([]byte) (int, error) {
	return 0, &fs.PathError{Op: "read", Path: d.path, Err: errIsDir}
}
func (d *dirFile) Seek(int64, int) (int64, error) { return 0, nil }
func (d *dirFile) Write([]byte) (int, error) {
	return 0, &fs.PathError{Op: "write", Path: d.path, Err: errIsDir}
}
func (d *dirFile) Stat() (fs.FileInfo, error) { return &info{fsys: d.fsys, n: d.n}, nil }
func (d *dirFile) Readdir(count int) ([]fs.FileInfo, error) {
	if !d.loaded {
		nodes, err := d.fsys.t.children(d.n.ID)
		if err != nil {
			return nil, err
		}
		st := stateOf(d.ctx)
		d.children = make([]os.FileInfo, len(nodes))
		for i, n := range nodes {
			d.children[i] = &info{fsys: d.fsys, n: n}
			st.remember(fold(path.Join(d.path, n.Name)), n)
		}
		d.loaded = true
	}
	rest := d.children[d.pos:]
	if count <= 0 {
		d.pos = len(d.children)
		return rest, nil
	}
	if len(rest) == 0 {
		return nil, io.EOF
	}
	if count > len(rest) {
		count = len(rest)
	}
	d.pos += count
	return rest[:count], nil
}

var errIsDir = errors.New("is a collection")

// readFile is an open file or native item. Bytes are fetched on the first Read or Seek.
type readFile struct {
	propStore
	fsys *fileSystem
	n    *node

	body io.ReadSeekCloser
	err  error
}

func (r *readFile) open() error {
	if r.body != nil || r.err != nil {
		return r.err
	}
	switch {
	case r.n.native():
		r.body, r.err = r.fsys.openPackage(r.n)
	case r.n.SHA == "":
		r.body = nopSeekCloser{bytes.NewReader(nil)}
	default:
		r.body, _, r.err = r.fsys.s.store.OpenSeeker(r.n.SHA)
	}
	return r.err
}

func (r *readFile) Read(p []byte) (int, error) {
	if err := r.open(); err != nil {
		return 0, err
	}
	return r.body.Read(p)
}

func (r *readFile) Seek(offset int64, whence int) (int64, error) {
	if err := r.open(); err != nil {
		return 0, err
	}
	return r.body.Seek(offset, whence)
}

func (r *readFile) Close() error {
	if r.body == nil {
		return nil
	}
	return r.body.Close()
}

func (r *readFile) Write([]byte) (int, error)          { return 0, fs.ErrPermission }
func (r *readFile) Readdir(int) ([]fs.FileInfo, error) { return nil, fs.ErrInvalid }
func (r *readFile) Stat() (fs.FileInfo, error)         { return &info{fsys: r.fsys, n: r.n}, nil }

type nopSeekCloser struct{ *bytes.Reader }

func (nopSeekCloser) Close() error { return nil }

// packageReader serves the package of a native item. The size is known up front (Seek to the end is what
// http.ServeContent does first); the bytes are written to a temporary file when the first one is read, so a Range
// request can seek in it.
type packageReader struct {
	fsys *fileSystem
	id   string
	doc  pkg.Document
	size int64

	off int64
	tmp *os.File
}

func (fsys *fileSystem) openPackage(n *node) (io.ReadSeekCloser, error) {
	doc, err := fsys.documentOf(n)
	if err != nil {
		return nil, err
	}
	if doc.Type == types.TypeBase {
		// A base streams its rows, so its length is only known once the package is written: build it now.
		p := &packageReader{fsys: fsys, id: n.ID, doc: doc}
		if err := p.materialize(); err != nil {
			return nil, err
		}
		st, err := p.tmp.Stat()
		if err != nil {
			discard(p.tmp)
			return nil, err
		}
		p.size = st.Size()
		return p, nil
	}
	size, err := pkg.Size(doc)
	if err != nil {
		return nil, err
	}
	return &packageReader{fsys: fsys, id: n.ID, doc: doc, size: size}, nil
}

// documentOf builds the package document of a native item or a page folder (pagefolder.go).
func (fsys *fileSystem) documentOf(n *node) (pkg.Document, error) {
	if n.PageFolder {
		return fsys.s.readPageFolder(n)
	}
	return export.DocumentOf(fsys.s.app.DB(), fsys.s.store, n.ID)
}

// packageSize is the exact length of the package of a native item or page folder.
func (fsys *fileSystem) packageSize(n *node) (int64, error) {
	if n.Type == types.TypeBase {
		return n.StoredSize, nil // the real length needs the whole package; a listing reports the stored size (schema plus row bytes)
	}
	doc, err := fsys.documentOf(n)
	if err != nil {
		return 0, err
	}
	return pkg.Size(doc)
}

func (p *packageReader) materialize() error {
	if p.tmp != nil {
		return nil
	}
	f, err := p.fsys.s.tempFile()
	if err != nil {
		return err
	}
	if err := export.WriteDocument(f, p.fsys.s.app.DB(), p.fsys.s.store, p.doc); err != nil {
		discard(f)
		return err
	}
	p.tmp = f
	return nil
}

func (p *packageReader) Read(b []byte) (int, error) {
	if p.off >= p.size {
		return 0, io.EOF
	}
	if err := p.materialize(); err != nil {
		return 0, err
	}
	n, err := p.tmp.ReadAt(b, p.off)
	p.off += int64(n)
	if errors.Is(err, io.EOF) && n > 0 {
		err = nil
	}
	return n, err
}

func (p *packageReader) Seek(offset int64, whence int) (int64, error) {
	var base int64
	switch whence {
	case io.SeekStart:
	case io.SeekCurrent:
		base = p.off
	case io.SeekEnd:
		base = p.size
	default:
		return 0, fs.ErrInvalid
	}
	if base+offset < 0 {
		return 0, fs.ErrInvalid
	}
	p.off = base + offset
	return p.off, nil
}

func (p *packageReader) Close() error {
	if p.tmp == nil {
		return nil
	}
	discard(p.tmp)
	p.tmp = nil
	return nil
}

// discard closes and removes a temporary file.
func discard(f *os.File) {
	name := f.Name()
	f.Close()
	os.Remove(name)
}

// writeFile stages a PUT in a temporary file. The item is created or updated when the file is closed, because only
// then is the whole body known (and the library reads the result's ETag after Close).
type writeFile struct {
	fsys *fileSystem
	ctx  context.Context
	path string
	flag int

	tmp     *os.File
	written int64
	closed  bool
	etag    string
}

func (w *writeFile) Write(p []byte) (int, error) {
	n, err := w.tmp.Write(p)
	w.written += int64(n)
	return n, err
}

func (w *writeFile) Read([]byte) (int, error)           { return 0, fs.ErrPermission }
func (w *writeFile) Seek(int64, int) (int64, error)     { return 0, fs.ErrInvalid }
func (w *writeFile) Readdir(int) ([]fs.FileInfo, error) { return nil, fs.ErrInvalid }
func (w *writeFile) Stat() (fs.FileInfo, error) {
	return &writeInfo{w: w, name: path.Base(w.path)}, nil
}

func (w *writeFile) Close() error {
	if w.closed {
		return nil
	}
	w.closed = true
	defer discard(w.tmp)
	if err := w.tmp.Sync(); err != nil {
		return err
	}
	return w.fsys.commitPut(w)
}

// writeInfo is what Stat reports while a PUT is in progress. Its ETag is known only after Close.
type writeInfo struct {
	w    *writeFile
	name string
}

func (i *writeInfo) Name() string       { return i.name }
func (i *writeInfo) Size() int64        { return i.w.written }
func (i *writeInfo) Mode() fs.FileMode  { return 0o644 }
func (i *writeInfo) ModTime() time.Time { return time.Now() }
func (i *writeInfo) IsDir() bool        { return false }
func (i *writeInfo) Sys() any           { return nil }
func (i *writeInfo) ETag(context.Context) (string, error) {
	if i.w.etag == "" {
		return "", webdav.ErrNotImplemented
	}
	return i.w.etag, nil
}
