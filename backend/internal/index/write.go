// @file write.go
// @description Writes the index folder: one `<workspace id>.tsv` per workspace and README.txt, atomically, through the storage Drift uses for blobs.
// Used by: service.go (nightly, shutdown, first start) and command.go (`drift index`).
//
// Rows are collected, sorted by an external merge sort (nothing holds a whole workspace) and streamed into the
// storage writer. Local storage writes a temporary file and renames it on close; S3 replaces the object in one PUT;
// either way a failed or cancelled write leaves the previous file. Only `index/<id>.tsv` and `index/README.txt` are
// written, and only `index/<id>.tsv` of workspaces that no longer exist are removed.
package index

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"io"
	"log"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"strings"
	"time"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/filesystem"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/filesystem/blob"
)

// Folder is the index folder inside the storage.
const Folder = "index"

// DefaultSpill is how many bytes of rows are sorted in memory before a sorted run goes to a temporary file.
const DefaultSpill = 32 << 20

// markHeader is the header line that carries a workspace's change mark.
const markHeader = "# change-mark: "

// testHook, set by tests only, runs while an index file is open: an error or a cancelled context aborts the write.
var testHook func(stage string) error

var indexFile = regexp.MustCompile(`^[a-z0-9]{15}\.tsv$`)

// Options tune a write.
type Options struct {
	// Now is the clock (tests replace it).
	Now func() time.Time
	// Spill is the in-memory sort budget in bytes (default DefaultSpill).
	Spill int
	// Force rewrites workspaces whose change mark did not move.
	Force bool
}

// Result says what a write did.
type Result struct {
	Written int // index files written
	Skipped int // workspaces whose index was already current
	Removed int // index files of workspaces that no longer exist
}

func key(name string) string { return Folder + "/" + name }

// Write brings the index folder up to date. When ctx ends first, the files written so far stay and the one in progress
// keeps its previous content.
func Write(ctx context.Context, app core.App, opts Options) (Result, error) {
	if opts.Now == nil {
		opts.Now = time.Now
	}
	if opts.Spill <= 0 {
		opts.Spill = DefaultSpill
	}
	var res Result
	list, err := Workspaces(ctx, app.DB())
	if err != nil {
		return res, err
	}
	fs, err := app.NewFilesystem()
	if err != nil {
		return res, fmt.Errorf("open storage: %w", err)
	}
	defer fs.Close()
	fs.SetContext(ctx)

	tmp := filepath.Join(app.DataDir(), "tmp")
	if err := os.MkdirAll(tmp, 0o755); err != nil {
		return res, fmt.Errorf("index scratch folder: %w", err)
	}

	for _, ws := range list {
		if err := ctx.Err(); err != nil {
			return res, err
		}
		if !opts.Force && readMark(fs, key(ws.ID+".tsv")) == ws.Mark {
			res.Skipped++
			continue
		}
		if err := writeWorkspace(ctx, app, fs, tmp, ws, opts); err != nil {
			return res, fmt.Errorf("index of workspace %s: %w", ws.ID, err)
		}
		res.Written++
	}
	if err := writeReadme(ctx, fs); err != nil {
		return res, err
	}
	n, err := removeStale(fs, list)
	res.Removed = n
	return res, err
}

// readMark returns the change mark in an index file's header, or "" when there is none.
func readMark(fs *filesystem.System, k string) string {
	r, err := fs.GetReader(k)
	if err != nil {
		return ""
	}
	defer r.Close()
	sc := bufio.NewScanner(io.LimitReader(r, 8<<10))
	for sc.Scan() {
		line := sc.Text()
		if !strings.HasPrefix(line, "#") {
			return ""
		}
		if m, ok := strings.CutPrefix(line, markHeader); ok {
			return strings.TrimSpace(m)
		}
	}
	return ""
}

func writeWorkspace(ctx context.Context, app core.App, fs *filesystem.System, tmp string, ws Workspace, opts Options) (err error) {
	s := newSorter(tmp, opts.Spill)
	defer s.close()
	if err := Scan(ctx, app.DB(), ws.ID, func(e Entry) error { return s.add(e.Line()) }); err != nil {
		return err
	}

	// A context of its own for this file: cancelling it before Close aborts the write and keeps the old file.
	wctx, cancel := context.WithCancel(ctx)
	defer cancel()
	fs.SetContext(wctx)
	defer fs.SetContext(ctx)
	w, err := fs.NewWriter(key(ws.ID+".tsv"), &blob.WriterOptions{ContentType: "text/tab-separated-values; charset=utf-8"})
	if err != nil {
		return fmt.Errorf("open index file: %w", err)
	}
	if testHook != nil {
		if err := testHook("opened"); err != nil {
			cancel()
			w.Close()
			return err
		}
	}
	closed := false
	defer func() {
		if !closed {
			cancel()
			w.Close()
		}
	}()

	bw := bufio.NewWriterSize(w, 256<<10)
	fmt.Fprintf(bw, "# drift index v%d\n# workspace: %s\n# id: %s\n# written: %s\n# columns: %s\n%s%s\n",
		Version, Escape(ws.Name), ws.ID, opts.Now().UTC().Format(time.RFC3339), Columns, markHeader, ws.Mark)
	err = s.each(func(line string) error {
		bw.WriteString(line)
		return bw.WriteByte('\n')
	})
	if err == nil {
		err = bw.Flush()
	}
	if err == nil {
		err = wctx.Err()
	}
	if err != nil {
		return err
	}
	closed = true
	if err := w.Close(); err != nil {
		return fmt.Errorf("finish index file: %w", err)
	}
	return nil
}

// writeReadme writes README.txt when it is missing or different.
func writeReadme(ctx context.Context, fs *filesystem.System) error {
	if r, err := fs.GetReader(key(ReadmeName)); err == nil {
		have, rerr := io.ReadAll(io.LimitReader(r, int64(len(Readme))+1))
		r.Close()
		if rerr == nil && string(have) == Readme {
			return nil
		}
	}
	fs.SetContext(ctx)
	if err := fs.Upload([]byte(Readme), key(ReadmeName)); err != nil {
		return fmt.Errorf("write %s: %w", ReadmeName, err)
	}
	return nil
}

// removeStale deletes the index files of workspaces that are gone. Nothing else in the folder is touched.
func removeStale(fs *filesystem.System, list []Workspace) (int, error) {
	objs, err := fs.List(Folder + "/")
	if err != nil {
		return 0, fmt.Errorf("list index folder: %w", err)
	}
	live := map[string]bool{}
	for _, ws := range list {
		live[ws.ID+".tsv"] = true
	}
	removed := 0
	for _, o := range objs {
		name := path.Base(o.Key)
		if path.Dir(o.Key) != Folder || !indexFile.MatchString(name) || live[name] {
			continue
		}
		if err := fs.Delete(o.Key); err != nil && !errors.Is(err, filesystem.ErrNotFound) {
			return removed, fmt.Errorf("remove %s: %w", o.Key, err)
		}
		removed++
		log.Printf("[index] removed the index of a deleted workspace: %s", name)
	}
	return removed, nil
}
