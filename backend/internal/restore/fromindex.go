// @file fromindex.go
// @description The index mode of `drift tree`: rebuilds files and folders from <storage>/index/*.tsv when the database did not survive, or when asked.
// Used by: tree.go.
//
// Native items (pages, task lists, whiteboards, bases, albums, smart folders) keep their content in the database, so
// they are only listed in the summary.
package restore

import (
	"archive/zip"
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"

	"drift/internal/index"
)

func fromIndex(ctx context.Context, opts Options, storage, out string, sum *Summary) error {
	dir := filepath.Join(storage, index.Folder)
	entries, err := os.ReadDir(dir)
	if err != nil {
		return fmt.Errorf("no database in the data folder and no index folder to read: %w", err)
	}
	var files []string
	for _, e := range entries {
		if !e.IsDir() && strings.HasSuffix(e.Name(), ".tsv") {
			files = append(files, filepath.Join(dir, e.Name()))
		}
	}
	sort.Strings(files)
	if len(files) == 0 {
		return fmt.Errorf("%s holds no index files, so there is nothing to rebuild from", dir)
	}
	names := folderNames{}
	var seen []string
	matched := 0
	for _, file := range files {
		if err := ctx.Err(); err != nil {
			return err
		}
		ok, err := rebuildFromFile(opts, file, storage, out, names, sum, &seen)
		if err != nil {
			return err
		}
		if ok {
			matched++
		}
	}
	if matched == 0 {
		return fmt.Errorf("no workspace %q in the index; it holds: %s", opts.Workspace, strings.Join(seen, ", "))
	}
	return nil
}

// rebuildFromFile writes one workspace from its index file. It reports whether the file matched --workspace.
func rebuildFromFile(opts Options, file, storage, out string, names folderNames, sum *Summary, seen *[]string) (bool, error) {
	f, err := os.Open(file)
	if err != nil {
		return false, err
	}
	defer f.Close()
	var live, trash *dirSink
	var hdr index.Header
	matched := false
	err = index.Read(f, func(h index.Header) (bool, error) {
		hdr = h
		*seen = append(*seen, fmt.Sprintf("%q (%s)", h.Workspace, h.ID))
		if !(workspaceRow{ID: h.ID, Name: h.Workspace}).matches(opts.Workspace) {
			return false, nil
		}
		matched = true
		if !opts.DryRun {
			if err := os.MkdirAll(out, 0o755); err != nil {
				return false, err
			}
		}
		name := names.pick(h.Workspace, h.ID)
		sum.Workspaces = append(sum.Workspaces, h.Workspace)
		live = opts.newSink(filepath.Join(out, name), storage, sum, h.Workspace+": ")
		trash = opts.newSink(filepath.Join(out, name+" (trash)"), storage, sum, h.Workspace+" (trash): ")
		if !opts.DryRun {
			if err := os.MkdirAll(live.root, 0o755); err != nil {
				return false, err
			}
		}
		return true, nil
	}, func(e index.Entry) error {
		switch {
		case e.State == index.StateLive && e.Kind == index.KindNative:
			sum.NeedsDB = append(sum.NeedsDB, hdr.Workspace+": "+e.Path)
		case e.State == index.StateLive:
			return writeEntry(live, e)
		case e.State == index.StateTrash && opts.Trash && e.Kind == index.KindFile:
			if !opts.DryRun {
				if err := os.MkdirAll(trash.root, 0o755); err != nil {
					return err
				}
			}
			return writeEntry(trash, e)
		}
		return nil
	})
	if err != nil {
		if errors.Is(err, errCrossDevice) {
			return matched, errCrossDevice
		}
		return matched, fmt.Errorf("read %s: %w", file, err)
	}
	for _, s := range []*dirSink{live, trash} {
		if s != nil {
			if err := s.Close(); err != nil {
				return matched, err
			}
		}
	}
	return matched, nil
}

// writeEntry writes one folder or file of an index.
func writeEntry(s *dirSink, e index.Entry) error {
	if !s.Wants(e.Path) {
		return nil
	}
	switch e.Kind {
	case index.KindDir:
		_, err := s.CreateHeader(&zip.FileHeader{Name: e.Path + "/", Modified: e.Modified})
		return err
	case index.KindFile:
		if e.Blob == "" {
			s.skip(e.Path, "the index names no stored file")
			return nil
		}
		return s.copyFile(cleanRel(e.Path), e.Blob, e.Modified)
	}
	return nil
}
