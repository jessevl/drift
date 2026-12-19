// @file entries.go
// @description Listing a linked folder's directory live from disk: sorted, paged, with symlinks that leave the folder left out.
// Used by: routes.go (GET .../entries), index.go.
package linked

import (
	"cmp"
	"errors"
	"fmt"
	"mime"
	"os"
	"path"
	"path/filepath"
	"sort"
	"strings"
	"time"
)

// Entry is one row of a linked folder, shaped like what Drive's rows need.
type Entry struct {
	Name string `json:"name"`
	// Path is relative to the linked folder, slash-separated: what the client sends back to open it.
	Path     string `json:"path"`
	Type     string `json:"type"` // "folder" or "file"
	Size     int64  `json:"size"`
	Modified string `json:"modified"`
	Mime     string `json:"mime"`
}

// Page is one page of a directory.
type Page struct {
	Entries []Entry `json:"entries"`
	Total   int     `json:"total"`
	Offset  int     `json:"offset"`
}

// Sort says how a directory is ordered. Folders always come first, as in Drive's default.
type Sort struct {
	By   string // name, size, updated, kind
	Desc bool
}

// MaxPage bounds one page.
const MaxPage = 500

// MimeOf guesses a file's type from its name; the file view sniffs the bytes when it serves them.
func MimeOf(name string) string {
	if m := mime.TypeByExtension(strings.ToLower(filepath.Ext(name))); m != "" {
		return m
	}
	return "application/octet-stream"
}

type listed struct {
	name   string
	dir    bool
	real   string // resolved path, so a symlink is stat'ed at its target
	info   os.FileInfo
	loaded bool
}

// List returns one page of the directory rel of the folder. Entries that are not regular files or directories
// (sockets, devices) and symlinks whose target is outside the folder or missing are left out, so the client never
// sees a name it could not open.
func List(f Folder, rel string, sortBy Sort, offset, limit int) (Page, error) {
	dir, err := Resolve(f.Root, rel)
	if err != nil {
		return Page{}, err
	}
	realRoot, err := filepath.EvalSymlinks(f.Root)
	if err != nil {
		return Page{}, fmt.Errorf("resolve linked folder %s: %w", f.Root, err)
	}
	st, err := os.Stat(dir)
	if err != nil {
		return Page{}, err
	}
	if !st.IsDir() {
		return Page{}, fmt.Errorf("%s: %w", rel, errNotDir)
	}
	des, err := os.ReadDir(dir)
	if err != nil {
		return Page{}, fmt.Errorf("read %s: %w", rel, err)
	}
	var all []*listed
	for _, d := range des {
		l := &listed{name: d.Name(), real: filepath.Join(dir, d.Name())}
		switch {
		case d.Type()&os.ModeSymlink != 0:
			target, err := contain(realRoot, l.real)
			if err != nil {
				continue
			}
			info, err := os.Stat(target)
			if err != nil || !(info.IsDir() || info.Mode().IsRegular()) {
				continue
			}
			l.real, l.dir, l.info, l.loaded = target, info.IsDir(), info, true
		case d.IsDir():
			l.dir = true
		case d.Type().IsRegular():
		default:
			continue
		}
		all = append(all, l)
	}

	needInfo := sortBy.By == "size" || sortBy.By == "updated"
	if needInfo {
		for _, l := range all {
			l.stat()
		}
	}
	sort.SliceStable(all, func(i, j int) bool {
		a, b := all[i], all[j]
		if a.dir != b.dir {
			return a.dir
		}
		c := compare(sortBy.By, a, b)
		if sortBy.Desc {
			return c > 0
		}
		return c < 0
	})

	if limit < 1 || limit > MaxPage {
		limit = MaxPage
	}
	if offset < 0 || offset > len(all) {
		offset = len(all)
	}
	end := min(offset+limit, len(all))
	page := Page{Total: len(all), Offset: offset, Entries: make([]Entry, 0, end-offset)}
	for _, l := range all[offset:end] {
		l.stat()
		e := Entry{Name: l.name, Path: path.Join(strings.Trim(rel, "/"), l.name), Type: "file", Size: l.size(), Modified: l.mod().UTC().Format(time.RFC3339)}
		if l.dir {
			e.Type, e.Size = "folder", 0
		} else {
			e.Mime = MimeOf(l.name)
		}
		page.Entries = append(page.Entries, e)
	}
	return page, nil
}

func (l *listed) stat() {
	if l.loaded {
		return
	}
	l.loaded = true
	l.info, _ = os.Stat(l.real)
}

func (l *listed) size() int64 {
	if l.info == nil {
		return 0
	}
	return l.info.Size()
}

func (l *listed) mod() time.Time {
	if l.info == nil {
		return time.Time{}
	}
	return l.info.ModTime()
}

// compare orders two entries of the same kind by the sort key, falling back to the name so the order is total.
func compare(by string, a, b *listed) int {
	switch by {
	case "size":
		if c := cmp.Compare(a.size(), b.size()); c != 0 {
			return c
		}
	case "updated":
		if c := a.mod().Compare(b.mod()); c != 0 {
			return c
		}
	case "kind":
		if c := strings.Compare(strings.ToLower(filepath.Ext(a.name)), strings.ToLower(filepath.Ext(b.name))); c != 0 {
			return c
		}
	}
	// Names read case-insensitively, then by bytes.
	if c := strings.Compare(strings.ToLower(a.name), strings.ToLower(b.name)); c != 0 {
		return c
	}
	return strings.Compare(a.name, b.name)
}

var errNotDir = errors.New("not a directory")

// ErrNotDir is returned when a listing is asked for a file.
var ErrNotDir = errNotDir
