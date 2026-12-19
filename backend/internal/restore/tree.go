// @file tree.go
// @description `drift tree`: rebuilds the real folder tree of every workspace from a data folder, without a server, an account or the network.
// Used by: cmd/drift (wiring), tree_test.go.
//
// The source is never changed. With a database present, data.db (and its WAL) is copied to a scratch folder and booted
// there, and stored files are read from the original storage folder (source.go). Without one, or with FromIndex, the
// index files in <storage>/index are read instead and only files and folders come back. The folders are written by the
// workspace export walk (internal/export) given a folder sink (dirsink.go).
package restore

import (
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"sort"
	"strings"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/export"
	"drift/internal/index"
)

// Options are the settings of one run (the flags of `drift tree`).
type Options struct {
	Data      string // the pb_data folder
	Out       string // the folder to write; must not exist or be empty
	Workspace string // a workspace name or id; empty for all
	Path      string // a folder inside the workspace; empty for everything
	Trash     bool
	Link      bool
	FromIndex bool
	DryRun    bool

	// LinkFn makes hard links (os.Link when nil; tests replace it).
	LinkFn func(oldname, newname string) error
	// Stdout receives the dry-run listing.
	Stdout io.Writer
}

// Summary is what a run did.
type Summary struct {
	Workspaces []string
	Folders    int
	Files      int
	Bytes      int64
	Copied     int
	Linked     int
	// Skipped lists what was not written because of an error, with the reason.
	Skipped []string
	// Warnings are problems that did not stop a file from being written.
	Warnings []string
	// NeedsDB lists native items (pages, task lists, ...) that an index run cannot rebuild.
	NeedsDB []string
	// Mode is "database" or "index".
	Mode string
}

// Run rebuilds the folder tree.
func Run(ctx context.Context, opts Options) (*Summary, error) {
	if opts.Data == "" || opts.Out == "" {
		return nil, errors.New("--data and --out are required")
	}
	data, err := filepath.Abs(opts.Data)
	if err != nil {
		return nil, err
	}
	out, err := filepath.Abs(opts.Out)
	if err != nil {
		return nil, err
	}
	if st, err := os.Stat(data); err != nil || !st.IsDir() {
		return nil, fmt.Errorf("--data %s is not a folder", opts.Data)
	}
	if rel, err := filepath.Rel(data, out); err == nil && !strings.HasPrefix(rel, "..") {
		return nil, fmt.Errorf("--out %s is inside the data folder; the data folder is never written to", opts.Out)
	}
	if err := checkOut(out); err != nil {
		return nil, err
	}
	if opts.Stdout == nil {
		opts.Stdout = io.Discard
	}
	if opts.LinkFn == nil {
		opts.LinkFn = os.Link
	}
	storage := filepath.Join(data, "storage")
	if _, err := os.Stat(storage); err != nil {
		// A files disk mounted on its own is the storage folder itself: it holds index/ and blobs/ at its top.
		if st, ierr := os.Stat(filepath.Join(data, index.Folder)); ierr == nil && st.IsDir() {
			storage = data
		}
	}
	_, dbErr := os.Stat(filepath.Join(data, "data.db"))
	sum := &Summary{Mode: "database"}
	if opts.FromIndex || dbErr != nil {
		sum.Mode = "index"
		err = fromIndex(ctx, opts, storage, out, sum)
	} else {
		err = fromDatabase(ctx, opts, data, storage, out, sum)
	}
	return sum, err
}

// checkOut refuses an --out that holds something.
func checkOut(out string) error {
	entries, err := os.ReadDir(out)
	switch {
	case errors.Is(err, os.ErrNotExist):
		return nil
	case err != nil:
		return fmt.Errorf("--out %s: %w", out, err)
	case len(entries) > 0:
		return fmt.Errorf("--out %s is not empty; choose a new or empty folder so nothing is overwritten", out)
	}
	return nil
}

type workspaceRow struct {
	ID   string `db:"id"`
	Name string `db:"name"`
}

// matches reports whether the --workspace value names the workspace.
func (w workspaceRow) matches(want string) bool {
	return want == "" || w.ID == want || strings.EqualFold(w.Name, want)
}

// folderNames gives every workspace its own folder name under --out.
type folderNames map[string]bool

func (f folderNames) pick(name, id string) string {
	base := cleanRel(strings.ReplaceAll(name, "/", "_"))
	if base == "" {
		base = id
	}
	for _, try := range []string{base, base + " (" + id + ")"} {
		if !f[strings.ToLower(try)] && !f[strings.ToLower(try+" (trash)")] {
			f[strings.ToLower(try)], f[strings.ToLower(try+" (trash)")] = true, true
			return try
		}
	}
	return base + " (" + id + ")"
}

func (o Options) newSink(root, storage string, sum *Summary, label string) *dirSink {
	s := newDirSink(root, storage, sum, label)
	s.link, s.dry, s.linkFn, s.out = o.Link, o.DryRun, o.LinkFn, o.Stdout
	s.only = strings.ToLower(strings.Trim(cleanRel(o.Path), "/"))
	return s
}

func fromDatabase(ctx context.Context, opts Options, data, storage, out string, sum *Summary) error {
	src, err := openSource(data)
	if err != nil {
		return err
	}
	defer src.cleanup()
	var all []workspaceRow
	if err := src.db.NewQuery("SELECT id, name FROM workspaces ORDER BY name COLLATE NOCASE, id").All(&all); err != nil {
		return fmt.Errorf("list workspaces: %w", err)
	}
	var chosen []workspaceRow
	for _, w := range all {
		if w.matches(opts.Workspace) {
			chosen = append(chosen, w)
		}
	}
	if len(chosen) == 0 {
		return noWorkspace(opts.Workspace, all)
	}
	if !opts.DryRun {
		if err := os.MkdirAll(out, 0o755); err != nil {
			return fmt.Errorf("create --out: %w", err)
		}
	}
	names := folderNames{}
	for _, w := range chosen {
		name := names.pick(w.Name, w.ID)
		sum.Workspaces = append(sum.Workspaces, w.Name)
		sink := opts.newSink(filepath.Join(out, name), storage, sum, w.Name+": ")
		if !opts.DryRun {
			if err := os.MkdirAll(sink.root, 0o755); err != nil {
				return err
			}
		}
		if err := export.WriteWorkspaceTo(sink, src.db, src.blobs, w.ID); err != nil {
			if errors.Is(err, errCrossDevice) {
				return errCrossDevice
			}
			return fmt.Errorf("write workspace %q: %w", w.Name, err)
		}
		if opts.Trash {
			if err := writeTrash(ctx, opts, src.db, w, filepath.Join(out, name+" (trash)"), storage, sum); err != nil {
				return err
			}
		}
	}
	return nil
}

func noWorkspace(want string, all []workspaceRow) error {
	names := make([]string, len(all))
	for i, w := range all {
		names[i] = fmt.Sprintf("%q (%s)", w.Name, w.ID)
	}
	if want == "" {
		return errors.New("the database holds no workspace")
	}
	return fmt.Errorf("no workspace %q; the data holds: %s", want, strings.Join(names, ", "))
}

// writeTrash writes the trashed files of a workspace under "<name> (trash)".
func writeTrash(ctx context.Context, opts Options, db dbx.Builder, w workspaceRow, root, storage string, sum *Summary) error {
	var entries []index.Entry
	err := index.Scan(ctx, db, w.ID, func(e index.Entry) error {
		if e.State == index.StateTrash && e.Kind == index.KindFile {
			entries = append(entries, e)
		}
		return nil
	})
	if err != nil {
		return fmt.Errorf("list the trash of %q: %w", w.Name, err)
	}
	sort.Slice(entries, func(i, j int) bool { return entries[i].Path < entries[j].Path })
	return writeEntries(opts, entries, root, storage, sum, w.Name+" (trash): ")
}

// writeEntries writes index entries (files, and folders) from the storage folder.
func writeEntries(opts Options, entries []index.Entry, root, storage string, sum *Summary, label string) error {
	if len(entries) == 0 {
		return nil
	}
	sink := opts.newSink(root, storage, sum, label)
	if !opts.DryRun {
		if err := os.MkdirAll(root, 0o755); err != nil {
			return err
		}
	}
	for _, e := range entries {
		if err := writeEntry(sink, e); err != nil {
			return err
		}
	}
	return sink.Close()
}
