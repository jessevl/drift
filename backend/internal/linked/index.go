// @file index.go
// @description The name index of a linked folder: a background walk that lets a person search a library of many thousands of files by name without a disk walk per keystroke.
// Used by: routes.go (open, search), server wiring (hourly refresh).
//
// The index lives in memory (names and sizes only, about 100 bytes a file) and is rebuilt on open when it is older
// than a few minutes and every hour. It is a convenience, never the truth: opening a folder always lists the disk.
package linked

import (
	"io/fs"
	"log"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

// MaxIndexed caps one folder's index so a mis-linked disk cannot use all the memory.
const MaxIndexed = 3_000_000

// staleAfter is how old an index may be before opening the folder starts a new walk.
const staleAfter = 5 * time.Minute

type indexed struct {
	rel   string
	lower string
	dir   bool
	size  int64
}

type nameIndex struct {
	mu        sync.RWMutex
	entries   []indexed
	at        time.Time
	truncated bool
	building  atomic.Bool
}

// IndexInfo says how fresh a folder's index is.
type IndexInfo struct {
	Indexing  bool   `json:"indexing"`
	IndexedAt string `json:"indexedAt"`
	Count     int    `json:"count"`
	Truncated bool   `json:"truncated"`
}

func (s *Service) indexOf(f Folder) *nameIndex {
	key := strings.ToLower(f.Name)
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.indexes == nil {
		s.indexes = map[string]*nameIndex{}
	}
	idx := s.indexes[key]
	if idx == nil {
		idx = &nameIndex{}
		s.indexes[key] = idx
	}
	return idx
}

// Info reports the index state.
func (s *Service) Info(f Folder) IndexInfo {
	idx := s.indexOf(f)
	idx.mu.RLock()
	defer idx.mu.RUnlock()
	info := IndexInfo{Indexing: idx.building.Load(), Count: len(idx.entries), Truncated: idx.truncated}
	if !idx.at.IsZero() {
		info.IndexedAt = idx.at.UTC().Format(time.RFC3339)
	}
	return info
}

// Touch starts a background walk when the index is missing or stale ("refreshed on open").
func (s *Service) Touch(f Folder) {
	idx := s.indexOf(f)
	idx.mu.RLock()
	fresh := !idx.at.IsZero() && s.now().Sub(idx.at) < staleAfter
	idx.mu.RUnlock()
	if !fresh {
		go s.Reindex(f)
	}
}

// ReindexAll walks every linked folder; the hourly schedule calls it.
func (s *Service) ReindexAll() error {
	for _, f := range s.Folders {
		s.Reindex(f)
	}
	return nil
}

// Reindex walks the folder now. A walk already running makes this a no-op.
func (s *Service) Reindex(f Folder) {
	idx := s.indexOf(f)
	if !idx.building.CompareAndSwap(false, true) {
		return
	}
	defer idx.building.Store(false)
	realRoot, err := filepath.EvalSymlinks(f.Root)
	if err != nil {
		log.Printf("[linked] index %s: %v", f.Name, err)
		return
	}
	var out []indexed
	truncated := false
	// WalkDir does not follow symlinks, so a link to a directory is listed but not entered: no loops, nothing outside.
	err = filepath.WalkDir(realRoot, func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			if d != nil && d.IsDir() {
				return fs.SkipDir
			}
			return nil
		}
		if p == realRoot {
			return nil
		}
		if len(out) >= MaxIndexed {
			truncated = true
			return fs.SkipAll
		}
		rel, err := filepath.Rel(realRoot, p)
		if err != nil {
			return nil
		}
		isDir, size := d.IsDir(), int64(0)
		switch {
		case d.Type()&os.ModeSymlink != 0:
			target, err := contain(realRoot, p)
			if err != nil {
				return nil
			}
			info, err := os.Stat(target)
			if err != nil || !(info.IsDir() || info.Mode().IsRegular()) {
				return nil
			}
			isDir, size = info.IsDir(), info.Size()
		case isDir:
		case d.Type().IsRegular():
			if info, err := d.Info(); err == nil {
				size = info.Size()
			}
		default:
			return nil
		}
		out = append(out, indexed{rel: filepath.ToSlash(rel), lower: strings.ToLower(d.Name()), dir: isDir, size: size})
		return nil
	})
	if err != nil {
		log.Printf("[linked] index %s: %v", f.Name, err)
		return
	}
	idx.mu.Lock()
	idx.entries, idx.at, idx.truncated = out, s.now(), truncated
	idx.mu.Unlock()
}

// Search returns up to limit entries whose name contains every word of the query, folders first.
func (s *Service) Search(f Folder, query string, limit int) []Entry {
	words := strings.Fields(strings.ToLower(query))
	if len(words) == 0 {
		return []Entry{}
	}
	if limit < 1 || limit > MaxPage {
		limit = 100
	}
	idx := s.indexOf(f)
	idx.mu.RLock()
	defer idx.mu.RUnlock()
	var dirs, files []Entry
	for _, e := range idx.entries {
		if len(dirs)+len(files) >= limit*4 {
			break
		}
		match := true
		for _, w := range words {
			if !strings.Contains(e.lower, w) {
				match = false
				break
			}
		}
		if !match {
			continue
		}
		name := e.rel
		if i := strings.LastIndexByte(name, '/'); i >= 0 {
			name = name[i+1:]
		}
		row := Entry{Name: name, Path: e.rel, Type: "file", Size: e.size}
		if e.dir {
			row.Type, row.Size = "folder", 0
			dirs = append(dirs, row)
		} else {
			row.Mime = MimeOf(name)
			files = append(files, row)
		}
	}
	out := append(dirs, files...)
	if len(out) > limit {
		out = out[:limit]
	}
	return out
}
