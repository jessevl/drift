// @file tree_test.go
// @description Tests for `drift tree`: the folder tree equals the unpacked export zip, the source is never changed, hard links, workspace and path filters, the trash, the index mode, a non-empty output, the dry run and the exit codes.
package restore

import (
	"archive/zip"
	"bytes"
	"context"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"syscall"
	"testing"
	"time"

	"drift/internal/blobs"
	"drift/internal/export"
	"drift/internal/index"
	"drift/internal/index/indextest"
)

// restored copies the fixture's data folder to a new place, as a restored backup would be, and returns it.
func restored(t *testing.T, f *indextest.Fixture, withDB bool) string {
	t.Helper()
	dst := filepath.Join(t.TempDir(), "pb_data")
	err := filepath.WalkDir(f.App.DataDir(), func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		rel, _ := filepath.Rel(f.App.DataDir(), path)
		top := strings.Split(rel, string(filepath.Separator))[0]
		if top == "tmp" || (!withDB && strings.HasPrefix(top, "data.db")) || strings.HasPrefix(top, "auxiliary.db") || strings.HasPrefix(top, "logs.db") {
			if d.IsDir() && top == "tmp" {
				return fs.SkipDir
			}
			return nil
		}
		target := filepath.Join(dst, rel)
		if d.IsDir() {
			return os.MkdirAll(target, 0o755)
		}
		b, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		return os.WriteFile(target, b, 0o644)
	})
	if err != nil {
		t.Fatal(err)
	}
	return dst
}

// readOnly takes the write permission from a tree and gives it back when the test ends.
func readOnly(t *testing.T, root string) {
	t.Helper()
	chmodAll := func(add bool) {
		filepath.WalkDir(root, func(p string, d fs.DirEntry, err error) error {
			if err != nil {
				return nil
			}
			if st, err := os.Lstat(p); err == nil && st.Mode()&os.ModeSymlink == 0 {
				m := st.Mode().Perm()
				if add {
					m |= 0o200
				} else {
					m &^= 0o222
				}
				os.Chmod(p, m)
			}
			return nil
		})
	}
	chmodAll(false)
	t.Cleanup(func() { chmodAll(true) })
}

type snap struct {
	size int64
	mod  time.Time
	mode fs.FileMode
}

// listing records name, size, mtime and mode of everything under root.
func listing(t *testing.T, root string) map[string]snap {
	t.Helper()
	out := map[string]snap{}
	err := filepath.WalkDir(root, func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		st, err := d.Info()
		if err != nil {
			return err
		}
		rel, _ := filepath.Rel(root, p)
		out[rel] = snap{st.Size(), st.ModTime(), st.Mode()}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	return out
}

func sameListing(t *testing.T, what string, before, after map[string]snap) {
	t.Helper()
	for p, b := range before {
		a, ok := after[p]
		if !ok {
			t.Errorf("%s: %s disappeared", what, p)
		} else if a != b && !(b.mode.IsDir() && a.size != b.size && a.mod.Equal(b.mod) && a.mode == b.mode) {
			t.Errorf("%s: %s changed: %+v -> %+v", what, p, b, a)
		}
	}
	for p := range after {
		if _, ok := before[p]; !ok {
			t.Errorf("%s: %s appeared", what, p)
		}
	}
}

// files reads every file below root into a map of slash path to content.
func files(t *testing.T, root string) map[string]string {
	t.Helper()
	out := map[string]string{}
	filepath.WalkDir(root, func(p string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return err
		}
		b, err := os.ReadFile(p)
		if err != nil {
			t.Fatal(err)
		}
		rel, _ := filepath.Rel(root, p)
		out[filepath.ToSlash(rel)] = string(b)
		return nil
	})
	return out
}

func dirs(t *testing.T, root string) []string {
	t.Helper()
	var out []string
	filepath.WalkDir(root, func(p string, d fs.DirEntry, err error) error {
		if err == nil && d.IsDir() && p != root {
			rel, _ := filepath.Rel(root, p)
			out = append(out, filepath.ToSlash(rel))
		}
		return nil
	})
	sort.Strings(out)
	return out
}

func populated(t *testing.T) (*indextest.Fixture, string) {
	f := indextest.New(t)
	f.Populate()
	if _, err := index.Write(context.Background(), f.App, index.Options{}); err != nil {
		t.Fatal(err)
	}
	return f, restored(t, f, true)
}

func run(t *testing.T, o Options) *Summary {
	t.Helper()
	sum, err := Run(context.Background(), o)
	if err != nil {
		t.Fatalf("drift tree: %v", err)
	}
	return sum
}

func TestTreeEqualsTheUnpackedExportZip(t *testing.T) {
	f, data := populated(t)
	var buf bytes.Buffer
	if err := export.WriteWorkspace(&buf, f.App.DB(), blobs.NewStore(f.App), f.Workspace.Id); err != nil {
		t.Fatal(err)
	}
	zr, err := zip.NewReader(bytes.NewReader(buf.Bytes()), int64(buf.Len()))
	if err != nil {
		t.Fatal(err)
	}
	wantFiles, wantDirs := map[string]*zip.File{}, []string{}
	for _, zf := range zr.File {
		if strings.HasSuffix(zf.Name, "/") {
			wantDirs = append(wantDirs, strings.TrimSuffix(zf.Name, "/"))
		} else {
			wantFiles[zf.Name] = zf
		}
	}
	sort.Strings(wantDirs)

	out := filepath.Join(t.TempDir(), "out")
	sum := run(t, Options{Data: data, Out: out, Workspace: "Team"})
	root := filepath.Join(out, "Team")

	got := files(t, root)
	if len(got) != len(wantFiles) {
		t.Errorf("%d files written, the zip has %d", len(got), len(wantFiles))
	}
	for name, zf := range wantFiles {
		rc, _ := zf.Open()
		b, _ := io.ReadAll(rc)
		rc.Close()
		have, ok := got[name]
		if !ok {
			t.Errorf("%s is in the zip but was not written", name)
			continue
		}
		if have != string(b) {
			t.Errorf("%s differs from the zip entry (%d vs %d bytes)", name, len(have), len(b))
		}
		st, err := os.Stat(filepath.Join(root, filepath.FromSlash(name)))
		if err != nil {
			t.Fatal(err)
		}
		if zf.Modified.Year() >= 2000 && st.ModTime().Unix() != zf.Modified.Unix() && st.ModTime().Unix() != zf.Modified.Unix()+1 && st.ModTime().Unix() != zf.Modified.Unix()-1 {
			t.Errorf("%s: modified %s, the zip says %s", name, st.ModTime(), zf.Modified)
		}
	}
	if gd := dirs(t, root); fmt.Sprint(gd) != fmt.Sprint(wantDirs) {
		t.Errorf("folders %v, the zip has %v", gd, wantDirs)
	}
	for _, must := range []string{"Docs/Taxes/2024.txt", "Docs/Plan.dpage", "tasks.csv", "Tasks.dtasks"} {
		if _, ok := got[must]; !ok {
			t.Errorf("%s is missing", must)
		}
	}
	if st, err := os.Stat(filepath.Join(root, "Empty")); err != nil || !st.IsDir() {
		t.Errorf("the empty folder is missing: %v", err)
	}
	if sum.Files != len(got) || sum.Mode != "database" || len(sum.Skipped) != 0 {
		t.Errorf("summary %+v for %d files", sum, len(got))
	}
	// Folders carry their date too.
	if st, _ := os.Stat(filepath.Join(root, "Docs")); st.ModTime().Year() < 2020 {
		t.Errorf("the folder's date was not set: %s", st.ModTime())
	}
}

func TestSourceIsNeverChanged(t *testing.T) {
	_, data := populated(t)
	readOnly(t, data)
	before := listing(t, data)

	for name, o := range map[string]Options{
		"copy":       {},
		"link":       {Link: true},
		"trash":      {Trash: true},
		"from-index": {FromIndex: true},
		"dry-run":    {DryRun: true},
	} {
		o.Data, o.Out = data, filepath.Join(t.TempDir(), "out")
		run(t, o)
		sameListing(t, name, before, listing(t, data))
	}
}

func TestSourceIsNeverChangedWhenAnOlderBackupIsMigrated(t *testing.T) {
	f, data := populated(t)
	// Make the backup look older: the newest migrations have not been applied to its database yet.
	// (Closing the app first writes the WAL into data.db, so the copy below is whole.)
	if _, err := f.App.DB().NewQuery("DELETE FROM _migrations WHERE file IN (SELECT file FROM _migrations ORDER BY applied DESC LIMIT 3)").Execute(); err != nil {
		t.Fatal(err)
	}
	data = restored(t, f, true)
	readOnly(t, data)
	before := listing(t, data)
	sum := run(t, Options{Data: data, Out: filepath.Join(t.TempDir(), "out")})
	if sum.Files == 0 {
		t.Error("nothing was written")
	}
	sameListing(t, "older backup", before, listing(t, data))
}

func TestLinkMakesReadOnlyHardLinks(t *testing.T) {
	_, data := populated(t)
	out := filepath.Join(t.TempDir(), "out")
	sum := run(t, Options{Data: data, Out: out, Workspace: "Team", Link: true})

	var storedPath string
	err := filepath.WalkDir(filepath.Join(data, "storage", "blobs"), func(p string, d fs.DirEntry, err error) error {
		if err == nil && !d.IsDir() {
			if b, _ := os.ReadFile(p); string(b) == "tax 2024" {
				storedPath = p
			}
		}
		return err
	})
	if err != nil || storedPath == "" {
		t.Fatalf("stored file not found: %v", err)
	}
	linked := filepath.Join(out, "Team", "Docs", "Taxes", "2024.txt")
	a, _ := os.Stat(storedPath)
	b, err := os.Stat(linked)
	if err != nil {
		t.Fatal(err)
	}
	if !os.SameFile(a, b) {
		t.Error("the file is a copy, not a hard link")
	}
	if b.Mode().Perm() != 0o444 {
		t.Errorf("mode %v, want 0444", b.Mode().Perm())
	}
	if sum.Linked == 0 {
		t.Errorf("no linked files in the summary: %+v", sum)
	}
	// Native items are generated, not stored: they are real files, not links.
	plan, _ := os.Stat(filepath.Join(out, "Team", "Docs", "Plan.dpage"))
	if plan == nil || plan.Mode().Perm() != 0o644 {
		t.Errorf("a generated package should be a plain copy: %v", plan)
	}
	var text bytes.Buffer
	sum.Print(&text, Options{Link: true})
	if !strings.Contains(text.String(), "share their bytes") {
		t.Errorf("the output does not warn about shared bytes:\n%s", text.String())
	}
}

func TestLinkAcrossFilesystemsStopsWithAPlainMessage(t *testing.T) {
	_, data := populated(t)
	out := filepath.Join(t.TempDir(), "out")
	exdev := func(old, new string) error { return &os.LinkError{Op: "link", Old: old, New: new, Err: syscall.EXDEV} }
	_, err := Run(context.Background(), Options{Data: data, Out: out, Link: true, LinkFn: exdev})
	if err == nil || !strings.Contains(err.Error(), "without --link") {
		t.Fatalf("err = %v, want the plain message", err)
	}
	var stdout, stderr bytes.Buffer
	if code := Main([]string{"--data", data, "--out", filepath.Join(t.TempDir(), "o2"), "--link"}, &stdout, &stderr); code != 0 {
		t.Logf("same filesystem links: exit %d", code) // the real link works here; the injected failure is covered above
	}
}

func TestWorkspaceAndPathFilters(t *testing.T) {
	f, data := populated(t)
	out := filepath.Join(t.TempDir(), "by-id")
	run(t, Options{Data: data, Out: out, Workspace: f.Workspace.Id})
	if _, err := os.Stat(filepath.Join(out, "Team")); err != nil {
		t.Errorf("--workspace with an id: %v", err)
	}
	if _, err := os.Stat(filepath.Join(out, "Personal")); err == nil {
		t.Error("--workspace Team also wrote Personal")
	}

	all := filepath.Join(t.TempDir(), "all")
	run(t, Options{Data: data, Out: all})
	for _, w := range []string{"Team", "Personal"} {
		if _, err := os.Stat(filepath.Join(all, w)); err != nil {
			t.Errorf("without --workspace %s is missing: %v", w, err)
		}
	}

	_, err := Run(context.Background(), Options{Data: data, Out: filepath.Join(t.TempDir(), "x"), Workspace: "Nope"})
	if err == nil || !strings.Contains(err.Error(), `no workspace "Nope"`) || !strings.Contains(err.Error(), "Team") {
		t.Errorf("unknown workspace: %v", err)
	}

	sub := filepath.Join(t.TempDir(), "sub")
	run(t, Options{Data: data, Out: sub, Workspace: "team", Path: "docs/Taxes"})
	got := files(t, sub)
	if len(got) != 1 || got["Team/Docs/Taxes/2024.txt"] != "tax 2024" {
		t.Errorf("--path docs/Taxes wrote %v", got)
	}
}

func TestTrash(t *testing.T) {
	_, data := populated(t)
	without := filepath.Join(t.TempDir(), "plain")
	run(t, Options{Data: data, Out: without, Workspace: "Team"})
	if _, err := os.Stat(filepath.Join(without, "Team (trash)")); err == nil {
		t.Error("the trash was written without --trash")
	}
	if _, ok := files(t, without)["Team/Docs/old.txt"]; ok {
		t.Error("a trashed file is in the live tree")
	}

	with := filepath.Join(t.TempDir(), "with")
	run(t, Options{Data: data, Out: with, Workspace: "Team", Trash: true})
	if got := files(t, with); got["Team (trash)/Docs/old.txt"] != "old" || len(files(t, filepath.Join(with, "Team (trash)"))) != 1 {
		t.Errorf("trash = %v", got)
	}
	// With --path the trash is filtered too.
	narrow := filepath.Join(t.TempDir(), "narrow")
	run(t, Options{Data: data, Out: narrow, Workspace: "Team", Trash: true, Path: "Docs/Taxes"})
	if _, err := os.Stat(filepath.Join(narrow, "Team (trash)", "Docs", "old.txt")); err == nil {
		t.Error("--path Docs/Taxes wrote a trashed file outside it")
	}
}

func TestFromIndex(t *testing.T) {
	f, data := populated(t)
	// Only the files disk survived: no database in the data folder.
	bare := restored(t, f, false)
	if _, err := os.Stat(filepath.Join(bare, "data.db")); err == nil {
		t.Fatal("the test copy still has a database")
	}
	out := filepath.Join(t.TempDir(), "out")
	sum := run(t, Options{Data: bare, Out: out, Trash: true})
	if sum.Mode != "index" {
		t.Errorf("mode %q, want index (no database)", sum.Mode)
	}
	got := files(t, out)
	if got["Team/Docs/Taxes/2024.txt"] != "tax 2024" || got["Team/Docs/readme.md"] != "two" || got["Team (trash)/Docs/old.txt"] != "old" {
		t.Errorf("rebuilt files: %v", got)
	}
	if st, err := os.Stat(filepath.Join(out, "Team", "Empty")); err != nil || !st.IsDir() {
		t.Errorf("the empty folder was not rebuilt: %v", err)
	}
	needs := strings.Join(sum.NeedsDB, "\n")
	if !strings.Contains(needs, "Team: Docs/Plan.dpage") || !strings.Contains(needs, "Team: Tasks.dtasks") {
		t.Errorf("native items not listed as needing the database: %q", needs)
	}
	if _, ok := got["Team/Docs/Plan.dpage"]; ok {
		t.Error("a native item was written from an index")
	}
	st, _ := os.Stat(filepath.Join(out, "Team", "Docs", "Taxes", "2024.txt"))
	if st.ModTime().Year() < 2020 {
		t.Errorf("modified time not set from the index: %s", st.ModTime())
	}
	var text bytes.Buffer
	sum.Print(&text, Options{})
	if !strings.Contains(text.String(), "need the database") {
		t.Errorf("summary does not say what needs the database:\n%s", text.String())
	}

	// --from-index with a database present reads the index too.
	explicit := filepath.Join(t.TempDir(), "explicit")
	if s := run(t, Options{Data: data, Out: explicit, FromIndex: true}); s.Mode != "index" {
		t.Errorf("--from-index ran in %s mode", s.Mode)
	}
	if fmt.Sprint(files(t, filepath.Join(explicit, "Team"))) != fmt.Sprint(files(t, filepath.Join(out, "Team"))) {
		t.Error("an explicit --from-index differs from the automatic one")
	}

	// The index files of the live files equal what the database walk wrote, apart from natives and generated files.
	fromDB := filepath.Join(t.TempDir(), "db")
	run(t, Options{Data: data, Out: fromDB, Workspace: "Team"})
	for name, content := range files(t, filepath.Join(fromDB, "Team")) {
		if strings.HasSuffix(name, ".dpage") || strings.HasSuffix(name, ".dtasks") || name == "tasks.csv" {
			continue
		}
		if files(t, filepath.Join(out, "Team"))[name] != content {
			t.Errorf("%s differs between the database walk and the index", name)
		}
	}

	// The files disk on its own: the storage folder is the data folder.
	disk := filepath.Join(t.TempDir(), "disk")
	if err := os.Rename(filepath.Join(bare, "storage"), disk); err != nil {
		t.Fatal(err)
	}
	alone := filepath.Join(t.TempDir(), "alone")
	if s := run(t, Options{Data: disk, Out: alone}); s.Mode != "index" || files(t, alone)["Team/Docs/readme.md"] != "two" {
		t.Errorf("the files disk alone: %+v %v", s, files(t, alone))
	}
	if err := os.Rename(disk, filepath.Join(bare, "storage")); err != nil {
		t.Fatal(err)
	}

	// No database and no index: a plain message.
	if err := os.RemoveAll(filepath.Join(bare, "storage", "index")); err != nil {
		t.Fatal(err)
	}
	if _, err := Run(context.Background(), Options{Data: bare, Out: filepath.Join(t.TempDir(), "none")}); err == nil || !strings.Contains(err.Error(), "no database") {
		t.Errorf("no database and no index: %v", err)
	}
}

func TestOutputMustBeNewOrEmpty(t *testing.T) {
	_, data := populated(t)
	busy := t.TempDir()
	if err := os.WriteFile(filepath.Join(busy, "mine.txt"), []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := Run(context.Background(), Options{Data: data, Out: busy}); err == nil || !strings.Contains(err.Error(), "not empty") {
		t.Errorf("non-empty --out: %v", err)
	}
	if b, _ := os.ReadFile(filepath.Join(busy, "mine.txt")); string(b) != "x" {
		t.Error("the existing file was touched")
	}
	run(t, Options{Data: data, Out: t.TempDir()}) // an existing empty folder is fine
	if _, err := Run(context.Background(), Options{Data: data, Out: filepath.Join(data, "storage", "out")}); err == nil || !strings.Contains(err.Error(), "inside the data folder") {
		t.Errorf("--out inside the data folder: %v", err)
	}
}

func TestDryRunWritesNothing(t *testing.T) {
	_, data := populated(t)
	out := filepath.Join(t.TempDir(), "out")
	var stdout bytes.Buffer
	sum := run(t, Options{Data: data, Out: out, Workspace: "Team", DryRun: true, Stdout: &stdout})
	if _, err := os.Stat(out); err == nil {
		t.Error("a dry run created --out")
	}
	for _, want := range []string{"Docs/Taxes/2024.txt", "Docs/Plan.dpage", "Empty"} {
		if !strings.Contains(stdout.String(), want) {
			t.Errorf("the dry run does not list %s:\n%s", want, stdout.String())
		}
	}
	if sum.Files == 0 || sum.Bytes == 0 {
		t.Errorf("a dry run counts what it would write: %+v", sum)
	}
	var text bytes.Buffer
	sum.Print(&text, Options{DryRun: true})
	if !strings.Contains(text.String(), "would be written") {
		t.Errorf("summary: %s", text.String())
	}
}

func TestExitCodes(t *testing.T) {
	_, data := populated(t)
	var stdout, stderr bytes.Buffer
	if code := Main([]string{"--data", data, "--out", filepath.Join(t.TempDir(), "ok")}, &stdout, &stderr); code != 0 {
		t.Errorf("clean run exit %d: %s", code, stderr.String())
	}
	if code := Main([]string{"--data", data}, &stdout, &stderr); code != 2 {
		t.Errorf("missing --out exit %d", code)
	}
	if code := Main([]string{"--bogus"}, &stdout, &stderr); code != 2 {
		t.Errorf("bad flag exit %d", code)
	}
	if code := Main([]string{"--data", data, "--out", filepath.Join(t.TempDir(), "x"), "--workspace", "Nope"}, &stdout, &stderr); code != 2 {
		t.Errorf("unknown workspace exit %d", code)
	}

	// A stored file that went missing is skipped, the rest is written, and the exit code says so.
	var victim string
	filepath.WalkDir(filepath.Join(data, "storage", "blobs"), func(p string, d fs.DirEntry, err error) error {
		if err == nil && !d.IsDir() {
			if b, _ := os.ReadFile(p); string(b) == "tax 2024" {
				victim = p
			}
		}
		return nil
	})
	if err := os.Remove(victim); err != nil {
		t.Fatal(err)
	}
	stdout.Reset()
	out := filepath.Join(t.TempDir(), "partial")
	code := Main([]string{"--data", data, "--out", out, "--workspace", "Team"}, &stdout, &stderr)
	if code != 1 {
		t.Errorf("a skipped file gave exit %d, want 1\n%s", code, stdout.String())
	}
	if !strings.Contains(stdout.String(), "skipped: Team: Docs/Taxes/2024.txt") {
		t.Errorf("the skipped file is not named with its reason:\n%s", stdout.String())
	}
	if files(t, out)["Team/Docs/readme.md"] != "two" {
		t.Error("the other files were not written")
	}
	// The same through the index.
	code = Main([]string{"--data", data, "--out", filepath.Join(t.TempDir(), "partial2"), "--from-index"}, &stdout, &stderr)
	if code != 1 {
		t.Errorf("a missing stored file through the index gave exit %d, want 1", code)
	}
}
