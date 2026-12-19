// @file index_test.go
// @description Tests for the index: every state and kind, ordering, escaping, empty folders, renamed and deleted workspaces, atomic replacement, and the query plans.
package index

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"testing"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/index/indextest"
	"drift/internal/testutil"
	"drift/internal/types"
	"drift/internal/uploads"
)

func indexPath(f *indextest.Fixture, id string) string {
	return filepath.Join(f.App.DataDir(), "storage", "index", id+".tsv")
}

func readIndex(t *testing.T, f *indextest.Fixture) string {
	t.Helper()
	b, err := os.ReadFile(indexPath(f, f.Workspace.Id))
	if err != nil {
		t.Fatalf("read index: %v", err)
	}
	return string(b)
}

func write(t *testing.T, f *indextest.Fixture, opts Options) Result {
	t.Helper()
	res, err := Write(context.Background(), f.App, opts)
	if err != nil {
		t.Fatalf("write index: %v", err)
	}
	return res
}

// parse reads the index of the fixture's workspace.
func parse(t *testing.T, f *indextest.Fixture) (Header, []Entry) {
	t.Helper()
	var h Header
	var out []Entry
	err := Read(strings.NewReader(readIndex(t, f)), func(x Header) (bool, error) { h = x; return true, nil },
		func(e Entry) error { out = append(out, e); return nil })
	if err != nil {
		t.Fatalf("parse index: %v", err)
	}
	return h, out
}

func find(entries []Entry, state, path string) *Entry {
	for i := range entries {
		if entries[i].State == state && entries[i].Path == path {
			return &entries[i]
		}
	}
	return nil
}

func TestStatesKindsAndHeader(t *testing.T) {
	f := indextest.New(t)
	f.Populate()
	now := time.Date(2026, 12, 8, 3, 4, 5, 0, time.UTC)
	write(t, f, Options{Now: func() time.Time { return now }})

	raw := readIndex(t, f)
	lines := strings.Split(strings.TrimSuffix(raw, "\n"), "\n")
	want := []string{"# drift index v1", "# workspace: Team", "# id: " + f.Workspace.Id, "# written: 2026-12-08T03:04:05Z",
		"# columns: state kind path blob size modified note"}
	for i, w := range want {
		if lines[i] != w {
			t.Errorf("header line %d = %q, want %q", i, lines[i], w)
		}
	}
	if !strings.HasPrefix(lines[5], "# change-mark: ") {
		t.Errorf("line 6 = %q, want the change mark", lines[5])
	}
	if strings.Contains(raw, "\r") {
		t.Error("index has a carriage return")
	}

	_, entries := parse(t, f)
	storage := filepath.Join(f.App.DataDir(), "storage")
	for _, c := range []struct{ state, kind, path string }{
		{StateLive, KindDir, "Docs"}, {StateLive, KindDir, "Docs/Taxes"}, {StateLive, KindDir, "Empty"},
		{StateLive, KindFile, "Docs/Taxes/2024.txt"}, {StateLive, KindFile, "root.bin"}, {StateLive, KindFile, "Docs/dup.txt"},
		{StateLive, KindNative, "Docs/Plan.dpage"}, {StateLive, KindNative, "Tasks.dtasks"},
		{StateTrash, KindFile, "Docs/old.txt"}, {StateVersion, KindFile, "Docs/readme.md"},
	} {
		e := find(entries, c.state, c.path)
		if e == nil || e.Kind != c.kind {
			t.Errorf("no %s %s row for %s: %+v", c.state, c.kind, c.path, e)
			continue
		}
		if c.kind == KindFile {
			b, err := os.ReadFile(filepath.Join(storage, e.Blob))
			if err != nil || int64(len(b)) != e.Size {
				t.Errorf("%s: blob %q does not hold %d bytes: %v", c.path, e.Blob, e.Size, err)
			}
		} else if e.Blob != "" {
			t.Errorf("%s: %s row has a blob %q", c.path, c.kind, e.Blob)
		}
	}
	// The current version is the live row; only the older one is a version row, with its time and label in the note.
	cur := find(entries, StateLive, "Docs/readme.md")
	old := find(entries, StateVersion, "Docs/readme.md")
	if cur == nil || old == nil || cur.Blob == old.Blob {
		t.Fatalf("readme.md: current %+v, older %+v", cur, old)
	}
	if b, _ := os.ReadFile(filepath.Join(storage, cur.Blob)); string(b) != "two" {
		t.Errorf("current readme.md = %q, want two", b)
	}
	if b, _ := os.ReadFile(filepath.Join(storage, old.Blob)); string(b) != "one" {
		t.Errorf("older readme.md = %q, want one", b)
	}
	if !strings.HasPrefix(old.Note, old.Modified.Format(time.RFC3339)) {
		t.Errorf("version note %q does not start with the version's time %s", old.Note, old.Modified.Format(time.RFC3339))
	}
	trash := find(entries, StateTrash, "Docs/old.txt")
	if _, err := time.Parse(time.RFC3339, trash.Note); err != nil {
		t.Errorf("trash note %q is not the time it was trashed: %v", trash.Note, err)
	}
	if find(entries, StateLive, "Docs/old.txt") != nil {
		t.Error("a trashed file is also listed live")
	}
	// Two names, one blob: the rows say so.
	if a, b := find(entries, StateLive, "root.bin"), find(entries, StateLive, "Docs/dup.txt"); a.Blob != b.Blob {
		t.Errorf("same bytes, different blobs: %s %s", a.Blob, b.Blob)
	}
}

func TestRowsAreSorted(t *testing.T) {
	f := indextest.New(t)
	f.Populate()
	write(t, f, Options{})
	var rows []string
	for _, l := range strings.Split(readIndex(t, f), "\n") {
		if l != "" && !strings.HasPrefix(l, "#") {
			rows = append(rows, l)
		}
	}
	if !sort.SliceIsSorted(rows, func(i, j int) bool { return lineLess(rows[i], rows[j]) }) {
		t.Errorf("rows are not sorted by state, then path:\n%s", strings.Join(rows, "\n"))
	}
	var states []string
	for _, l := range rows {
		s, _ := lineKey(l)
		if len(states) == 0 || states[len(states)-1] != s {
			states = append(states, s)
		}
	}
	if strings.Join(states, " ") != "live trash version" {
		t.Errorf("state order = %v", states)
	}
}

func TestExternalSortMatchesInMemory(t *testing.T) {
	f := indextest.New(t)
	f.Populate()
	write(t, f, Options{})
	inMemory := readIndex(t, f)
	// A budget of one byte spills a run per row: the merge must give the same rows.
	write(t, f, Options{Force: true, Spill: 1})
	spilled := readIndex(t, f)
	body := func(s string) string { return s[strings.Index(s, "live"):] }
	if body(inMemory) != body(spilled) {
		t.Errorf("spilled sort differs:\n%s\n---\n%s", body(inMemory), body(spilled))
	}
	if left, _ := filepath.Glob(filepath.Join(f.App.DataDir(), "tmp", "index-run-*")); len(left) > 0 {
		t.Errorf("run files left behind: %v", left)
	}
}

func TestEscapeRoundTrip(t *testing.T) {
	for _, s := range []string{"", "plain", `a\b`, "tab\there", "line\nbreak", "cr\rhere", `\n is not a newline`, "\\\t\n\r\\", `trailing\`, "ünïcödé 日本"} {
		esc := Escape(s)
		if strings.ContainsAny(esc, "\t\n\r") {
			t.Errorf("Escape(%q) = %q still holds a control character", s, esc)
		}
		if got := Unescape(esc); got != s {
			t.Errorf("Unescape(Escape(%q)) = %q", s, got)
		}
	}
	e := Entry{State: StateLive, Kind: KindFile, Path: "a\tb/c\nd\\e", Blob: "blobs/aa/x", Size: 12, Modified: time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC), Note: "x\ty"}
	got, err := ParseLine(e.Line())
	if err != nil || got != e {
		t.Errorf("ParseLine(Line) = %+v, %v; want %+v", got, err, e)
	}
	if n := strings.Count(e.Line(), "\t"); n != 6 {
		t.Errorf("a row has %d TABs, want 6", n)
	}
}

func TestUnusualNames(t *testing.T) {
	// Drift refuses backslashes, tabs and line breaks in names (the escaping in the format is for readers and future
	// names); spaces, dots and non-Latin letters are common and must come through unchanged.
	f := indextest.New(t)
	f.Upload("", "double  spaces  inside.txt", "x", uploads.Suffix)
	f.Upload("", "日本語 ünï.txt", "y", uploads.Suffix)
	write(t, f, Options{})
	_, entries := parse(t, f)
	for _, p := range []string{"double  spaces  inside.txt", "日本語 ünï.txt"} {
		if find(entries, StateLive, p) == nil {
			t.Errorf("%q is missing from the index", p)
		}
	}
}

func TestEmptyWorkspaceAndPageFolder(t *testing.T) {
	f := indextest.New(t)
	f.Folder("", "Wiki")
	f.Native("Wiki", "Home.dpage", "page")
	if _, err := f.App.DB().NewQuery("UPDATE items SET `index` = {:p} WHERE id = {:id}").Bind(dbx.Params{"p": f.IDs["Wiki/Home.dpage"], "id": f.IDs["Wiki"]}).Execute(); err != nil {
		t.Fatal(err)
	}
	write(t, f, Options{})
	_, entries := parse(t, f)
	if e := find(entries, StateLive, "Wiki"+types.PageFolderExtension()); e == nil || e.Kind != KindNative {
		t.Errorf("a page folder is one native entry: %+v", entries)
	}
	if find(entries, StateLive, "Wiki") != nil || find(entries, StateLive, "Wiki/Home.dpage") != nil {
		t.Errorf("the inside of a page folder is listed: %+v", entries)
	}
}

func TestRenamedAndDeletedWorkspaces(t *testing.T) {
	f := indextest.New(t)
	other := testutil.CreateWorkspace(t, f.App, f.User, "Other")
	write(t, f, Options{})
	otherFile := indexPath(f, other.Id)
	if _, err := os.Stat(otherFile); err != nil {
		t.Fatalf("no index for the second workspace: %v", err)
	}
	foreign := filepath.Join(f.App.DataDir(), "storage", "index", "notes-from-someone.txt")
	if err := os.WriteFile(foreign, []byte("keep"), 0o644); err != nil {
		t.Fatal(err)
	}

	f.Workspace.Set("name", "Team renamed")
	if err := f.App.Save(f.Workspace); err != nil {
		t.Fatal(err)
	}
	if res := write(t, f, Options{}); res.Written != 1 || res.Skipped != 2 {
		t.Errorf("after a rename: %+v, want the renamed one written and the others skipped", res)
	}
	if h, _ := parse(t, f); h.Workspace != "Team renamed" {
		t.Errorf("header name = %q", h.Workspace)
	}

	if err := f.App.Delete(other); err != nil {
		t.Fatalf("delete workspace: %v", err)
	}
	if res := write(t, f, Options{}); res.Removed != 1 {
		t.Errorf("after a delete: %+v, want the stale file removed", res)
	}
	if _, err := os.Stat(otherFile); !errors.Is(err, os.ErrNotExist) {
		t.Errorf("the index of a deleted workspace is still there: %v", err)
	}
	if b, err := os.ReadFile(foreign); err != nil || string(b) != "keep" {
		t.Errorf("a file that is not an index file was touched: %v %q", err, b)
	}
	if _, err := os.Stat(filepath.Join(f.App.DataDir(), "storage", "index", ReadmeName)); err != nil {
		t.Errorf("README.txt missing: %v", err)
	}
}

func TestFailedWriteKeepsThePreviousIndex(t *testing.T) {
	f := indextest.New(t)
	f.Populate()
	write(t, f, Options{})
	before := readIndex(t, f)
	f.Upload("", "new.txt", "new", uploads.Suffix)
	t.Cleanup(func() { testHook = nil })

	// An error while the file is open.
	testHook = func(string) error { return errors.New("disk full") }
	if _, err := Write(context.Background(), f.App, Options{}); err == nil {
		t.Fatal("a failed write returned no error")
	}
	if got := readIndex(t, f); got != before {
		t.Errorf("the index changed after a failed write:\n%s", got)
	}

	// The context ends while the file is open (the shutdown budget).
	ctx, cancel := context.WithCancel(context.Background())
	testHook = func(string) error { cancel(); return nil }
	if _, err := Write(ctx, f.App, Options{}); err == nil {
		t.Fatal("a cancelled write returned no error")
	}
	if got := readIndex(t, f); got != before {
		t.Errorf("the index changed after a cancelled write:\n%s", got)
	}
	entries, _ := os.ReadDir(filepath.Join(f.App.DataDir(), "storage", "index"))
	for _, e := range entries {
		if strings.Contains(e.Name(), ".tmp") {
			t.Errorf("temporary file left behind: %s", e.Name())
		}
	}

	testHook = nil
	write(t, f, Options{})
	if got := readIndex(t, f); !strings.Contains(got, "new.txt") {
		t.Error("the next write did not pick the change up")
	}
}

func TestNativeTypesAreAllListed(t *testing.T) {
	// Every type whose content is in the database must be in nativeTypes, or its items would be missing from the index.
	for _, tp := range []string{types.TypePage, types.TypeTasks, types.TypeWhiteboard, types.TypeBase, types.TypeSmart, types.TypeAlbum, types.TypeFolder, types.TypeFile} {
		listed := false
		for _, n := range nativeTypes {
			listed = listed || n == tp
		}
		if types.IsNative(tp) != listed {
			t.Errorf("type %s: IsNative=%v but listed=%v", tp, types.IsNative(tp), listed)
		}
	}
}

func TestQueriesUseIndexes(t *testing.T) {
	app := testutil.NewApp(t)
	native, nativeParams := queryNative()
	nativeParams["ws"] = "w"
	for _, c := range []struct {
		name, query string
		params      dbx.Params
		index       string
	}{
		{"folders", queryFolders, dbx.Params{"ws": "w"}, "idx_items_type_mime"},
		{"files and trash", queryFiles, dbx.Params{"ws": "w"}, "idx_items_type_mime"},
		{"native items", native, nativeParams, "idx_items_type_mime"},
		{"versions", queryVersions, dbx.Params{"ws": "w"}, "idx_items_type_mime"},
		{"live counts", queryLiveCounts, dbx.Params{"ws": "w"}, "COVERING INDEX idx_items_updated"},
		{"trash counts", queryTrashCounts, dbx.Params{"ws": "w"}, "idx_items_trash_roots"},
		{"version counts", queryVersionCount, dbx.Params{"ws": "w"}, "idx_file_versions_item"},
	} {
		plan := testutil.ExplainPlan(t, app, c.query, c.params)
		if !strings.Contains(plan, c.index) || !strings.Contains(plan, "workspace=?") {
			t.Errorf("%s: plan does not use %s with a seek on the workspace:\n%s", c.name, c.index, plan)
		}
		for _, line := range strings.Split(plan, "\n") {
			if strings.HasPrefix(line, "SCAN ") {
				t.Errorf("%s: plan scans a table: %s\n%s", c.name, line, plan)
			}
		}
	}
	// A version row is reached by its item, not by a scan of the versions.
	if plan := testutil.ExplainPlan(t, app, queryVersions, dbx.Params{"ws": "w"}); !strings.Contains(plan, "idx_file_versions_item") {
		t.Errorf("versions are not found through idx_file_versions_item:\n%s", plan)
	}
}

// fmtSscan reads the minute and hour of a cron expression.
func fmtSscan(expr string, min, hour *int) (int, error) { return fmt.Sscanf(expr, "%d %d", min, hour) }
