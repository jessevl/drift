// @file dirsink.go
// @description The folder sink of `drift tree`: receives the entries of the export walk and writes them as folders and files, copying or hard-linking the stored bytes.
// Used by: tree.go.
//
// It implements export.Sink, so the folder tree is built by the same walk that makes the workspace export zip. It also
// implements export.Linker (hard links and the dry run take a stored file without reading it) and export.Filter
// (`--path`). A file that cannot be written is skipped and counted; the walk goes on.
package restore

import (
	"archive/zip"
	"bytes"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"syscall"
	"time"

	"drift/internal/export"
)

// errCrossDevice stops a --link run whose target is on another filesystem than the storage.
var errCrossDevice = errors.New("--out is on another filesystem than the storage folder, so files cannot be hard-linked; run again without --link")

// dirSink writes below root.
type dirSink struct {
	root    string
	storage string // the storage folder of the source (the blobs are read from here)
	link    bool
	dry     bool
	// linkFn makes a hard link (os.Link; tests replace it).
	linkFn func(oldname, newname string) error
	// only, when set, limits the sink to this folder inside the workspace (lower case, "/"-separated, no end slash).
	only string
	sum  *Summary
	// label names the sink in skip reasons and dry-run lines.
	label string
	out   io.Writer

	cur    *os.File
	curRel string
	curMod time.Time
	curN   int64
	notes  bytes.Buffer
	dirs   map[string]time.Time
}

// blobKeyShape is the only blob value the store writes: `blobs/<2 hex>/<64 hex>`, lower case.
var blobKeyShape = regexp.MustCompile(`^blobs/([0-9a-f]{2})/([0-9a-f]{64})$`)

func newDirSink(root, storage string, sum *Summary, label string) *dirSink {
	return &dirSink{root: root, storage: storage, sum: sum, label: label, linkFn: os.Link, dirs: map[string]time.Time{}, out: io.Discard}
}

// cleanRel turns an entry name into a safe relative path: no empty, "." or ".." parts, no NUL.
func cleanRel(name string) string {
	var parts []string
	for _, p := range strings.Split(name, "/") {
		p = strings.ReplaceAll(p, "\x00", "_")
		switch p {
		case "":
			continue
		case ".", "..":
			p = "_"
		}
		parts = append(parts, p)
	}
	return strings.Join(parts, "/")
}

// Wants implements export.Filter.
func (s *dirSink) Wants(name string) bool {
	if s.only == "" {
		return true
	}
	n := strings.ToLower(strings.TrimSuffix(name, "/"))
	return n == s.only || strings.HasPrefix(n, s.only+"/")
}

// finish closes the entry being written and gives it its modified time.
func (s *dirSink) finish() {
	if s.cur == nil {
		return
	}
	f, rel := s.cur, s.curRel
	s.cur = nil
	if err := f.Close(); err != nil {
		s.skip(rel, "write failed: "+err.Error())
		return
	}
	if !s.curMod.IsZero() {
		_ = os.Chtimes(filepath.Join(s.root, rel), s.curMod, s.curMod)
	}
	s.sum.Files++
	s.sum.Copied++
	s.sum.Bytes += s.curN
	if rel == export.NotesName {
		s.readNotes()
	}
}

// readNotes turns the lines of EXPORT-NOTES.txt into skipped entries: those items could not be written.
func (s *dirSink) readNotes() {
	lines := strings.Split(strings.TrimSpace(s.notes.String()), "\n")
	for _, l := range lines[1:] { // the first line is the heading
		if l = strings.TrimSpace(l); l != "" {
			s.sum.Skipped = append(s.sum.Skipped, s.label+l)
		}
	}
}

func (s *dirSink) skip(rel, why string) {
	s.sum.Skipped = append(s.sum.Skipped, s.label+rel+": "+why)
}

type countWriter struct {
	w io.Writer
	n *int64
}

func (c countWriter) Write(p []byte) (int, error) {
	n, err := c.w.Write(p)
	*c.n += int64(n)
	return n, err
}

// CreateHeader implements export.Sink.
func (s *dirSink) CreateHeader(hdr *zip.FileHeader) (io.Writer, error) {
	s.finish()
	rel := cleanRel(hdr.Name)
	if rel == "" {
		return io.Discard, nil
	}
	if strings.HasSuffix(hdr.Name, "/") {
		s.sum.Folders++
		if s.dry {
			fmt.Fprintf(s.out, "folder  %s/\n", s.show(rel))
			return io.Discard, nil
		}
		if err := os.MkdirAll(filepath.Join(s.root, rel), 0o755); err != nil {
			s.sum.Folders--
			s.skip(rel, "folder not created: "+err.Error())
			return io.Discard, nil
		}
		s.dirs[rel] = hdr.Modified
		return io.Discard, nil
	}
	if s.dry {
		fmt.Fprintf(s.out, "file    %s\n", s.show(rel))
		s.sum.Files++
		s.sum.Copied++
		return countWriter{io.Discard, &s.sum.Bytes}, nil
	}
	full := filepath.Join(s.root, rel)
	if err := os.MkdirAll(filepath.Dir(full), 0o755); err != nil {
		s.skip(rel, "folder not created: "+err.Error())
		return io.Discard, nil
	}
	f, err := os.OpenFile(full, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o644)
	if err != nil {
		s.skip(rel, "file not created: "+err.Error())
		return io.Discard, nil
	}
	s.cur, s.curRel, s.curMod, s.curN = f, rel, hdr.Modified, 0
	if rel == export.NotesName {
		s.notes.Reset()
		return countWriter{io.MultiWriter(f, &s.notes), &s.curN}, nil
	}
	return countWriter{f, &s.curN}, nil
}

func (s *dirSink) show(rel string) string { return filepath.Join(s.root, rel) }

// Link implements export.Linker: with --link the file becomes a hard link to the blob; in a dry run nothing is read.
func (s *dirSink) Link(hdr *zip.FileHeader, sha string) (bool, error) {
	if !s.link && !s.dry {
		return false, nil
	}
	s.finish()
	rel := cleanRel(hdr.Name)
	src := filepath.Join(s.storage, "blobs", sha[:2], sha)
	return true, s.linkFile(rel, src, hdr.Modified)
}

// linkFile puts a hard link to src at rel (or, in a dry run, only says so).
func (s *dirSink) linkFile(rel, src string, mod time.Time) error {
	st, err := os.Stat(src)
	if err != nil {
		s.skip(rel, "the stored file is missing: "+filepath.Base(src))
		return nil
	}
	if s.dry {
		fmt.Fprintf(s.out, "file    %s\n", s.show(rel))
		s.sum.Files++
		s.sum.Linked++
		s.sum.Bytes += st.Size()
		return nil
	}
	full := filepath.Join(s.root, rel)
	if err := os.MkdirAll(filepath.Dir(full), 0o755); err != nil {
		s.skip(rel, "folder not created: "+err.Error())
		return nil
	}
	if err := s.linkFn(src, full); err != nil {
		if errors.Is(err, syscall.EXDEV) {
			return errCrossDevice
		}
		s.skip(rel, "not linked: "+err.Error())
		return nil
	}
	// The link shares the blob's inode: marking it read-only protects the stored file, and its date stays the
	// blob's own, because setting the item's date would change the stored file.
	if err := os.Chmod(full, 0o444); err != nil {
		s.sum.Warnings = append(s.sum.Warnings, s.label+rel+": not marked read-only: "+err.Error())
	}
	s.sum.Files++
	s.sum.Linked++
	s.sum.Bytes += st.Size()
	return nil
}

// copyFile writes a stored file from the storage folder (used for trashed files and for the index).
func (s *dirSink) copyFile(rel, blobKey string, mod time.Time) error {
	// The blob value comes from an index file on a disk that may not be trusted: only the key shape the store
	// writes is followed, so "../" and absolute values cannot reach files outside the storage folder.
	if !blobKeyShape.MatchString(blobKey) {
		s.skip(rel, "the index names an invalid stored file")
		return nil
	}
	src := filepath.Join(s.storage, filepath.FromSlash(blobKey))
	if s.link || s.dry {
		return s.linkFile(rel, src, mod)
	}
	in, err := os.Open(src)
	if err != nil {
		if errors.Is(err, fs.ErrNotExist) {
			s.skip(rel, "the stored file is missing: "+blobKey)
			return nil
		}
		s.skip(rel, "cannot read the stored file: "+err.Error())
		return nil
	}
	defer in.Close()
	w, err := s.CreateHeader(&zip.FileHeader{Name: rel, Modified: mod})
	if err != nil {
		return err
	}
	if _, err := io.Copy(w, in); err != nil {
		s.skip(rel, "copy failed: "+err.Error())
	}
	s.finish()
	return nil
}

// Close implements export.Sink: it ends the last file and sets the folders' dates, deepest first.
func (s *dirSink) Close() error {
	s.finish()
	names := make([]string, 0, len(s.dirs))
	for rel := range s.dirs {
		names = append(names, rel)
	}
	sort.Slice(names, func(i, j int) bool { return len(names[i]) > len(names[j]) })
	for _, rel := range names {
		if mod := s.dirs[rel]; !mod.IsZero() {
			_ = os.Chtimes(filepath.Join(s.root, rel), mod, mod)
		}
	}
	return nil
}
