// @file importer_test.go
// @description Tests of the Planneer importer against the committed fixture (testdata/planneer, built by fixturegen): the mapping, the report, read-only sources, dry runs, determinism and id collisions.
package importer

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tests"

	"drift/internal/items"
	"drift/internal/testutil"
	"drift/internal/workspaces"
)

const fixtureDir = "testdata/planneer"

type env struct {
	t    *testing.T
	app  *tests.TestApp
	user *core.Record
}

func newEnv(t *testing.T) *env {
	t.Helper()
	app := testutil.NewApp(t)
	workspaces.RegisterHooks(app)
	items.RegisterHooks(app)
	user := testutil.CreateUser(t, app, "owner@example.com")
	return &env{t: t, app: app, user: user}
}

func (e *env) run(opts Options) *Report {
	e.t.Helper()
	if opts.Source == "" {
		opts.Source = fixtureDir
	}
	opts.UserEmail = "owner@example.com"
	rep, err := Run(context.Background(), e.app, opts)
	if err != nil {
		e.t.Fatalf("import: %v\n%s", err, rep.Markdown())
	}
	return rep
}

func (e *env) workspaceID(name string) string {
	e.t.Helper()
	var id string
	err := e.app.DB().NewQuery("SELECT id FROM workspaces WHERE name = {:n}").Bind(dbx.Params{"n": name}).Row(&id)
	if err != nil {
		e.t.Fatalf("find workspace %q: %v", name, err)
	}
	return id
}

type item struct {
	ID, Parent, Name, Type, Index, ViewSettings, Cover, Doc, Created, System string
}

// tree returns the live items of a workspace by path ("Pages/Wiki/Wiki.dpage").
func (e *env) tree(ws string) (paths map[string]item, byID map[string]item) {
	e.t.Helper()
	var rows []struct {
		ID           string `db:"id"`
		Parent       string `db:"parent"`
		Name         string `db:"name"`
		Type         string `db:"type"`
		Index        string `db:"index"`
		ViewSettings string `db:"vs"`
		Cover        string `db:"cv"`
		Doc          string `db:"dc"`
		Created      string `db:"created"`
		System       string `db:"system"`
	}
	err := e.app.DB().NewQuery("SELECT id, parent, name, type, `index`, COALESCE(viewSettings, '') AS vs, COALESCE(cover, '') AS cv, COALESCE(doc, '') AS dc, created, system FROM items WHERE workspace = {:ws} AND deleted = ''").
		Bind(dbx.Params{"ws": ws}).All(&rows)
	if err != nil {
		e.t.Fatal(err)
	}
	byID = map[string]item{}
	for _, r := range rows {
		byID[r.ID] = item{r.ID, r.Parent, r.Name, r.Type, r.Index, r.ViewSettings, r.Cover, r.Doc, r.Created, r.System}
	}
	var pathOf func(id string) string
	pathOf = func(id string) string {
		it := byID[id]
		if it.Parent == "" {
			return it.Name
		}
		return pathOf(it.Parent) + "/" + it.Name
	}
	paths = map[string]item{}
	for id, it := range byID {
		paths[pathOf(id)] = it
	}
	return paths, byID
}

func sortedKeys(m map[string]item) []string {
	out := make([]string, 0, len(m))
	for k := range m {
		out = append(out, k)
	}
	sort.Strings(out)
	return out
}

func mustHave(t *testing.T, paths map[string]item, want ...string) {
	t.Helper()
	for _, p := range want {
		if _, ok := paths[p]; !ok {
			t.Errorf("missing %q; the workspace has:\n  %s", p, strings.Join(sortedKeys(paths), "\n  "))
		}
	}
}

func TestFixtureImportMapsEverything(t *testing.T) {
	before := hashTree(t, fixtureDir)
	e := newEnv(t)
	rep := e.run(Options{WorkspaceName: "Imported"})
	ws := e.workspaceID("Imported")
	paths, byID := e.tree(ws)

	// Structure: collections with subpages are page folders, task boards stay beside their parent page folder.
	mustHave(t, paths,
		"Pages", "Tasks", "Pages/Journal", "Tasks/Inbox.dtasks",
		"Pages/Wiki", "Pages/Wiki/Wiki.dpage",
		"Pages/Wiki/Getting started", "Pages/Wiki/Getting started/Getting started.dpage", "Pages/Wiki/Getting started/Install.dpage",
		"Pages/Wiki/Whiteboard ideas.dpage", "Pages/Wiki/Meeting notes.dpage", "Pages/Wiki/Meeting notes (2).dpage", "Pages/Wiki/A-B tests.dpage",
		"Pages/Wiki todo.dtasks",
		"Pages/Recipes.dpage", "Pages/Orphaned page.dpage", "Pages/Broken content.dpage",
		"Pages/Journal/2026-01-05.dpage", "Pages/Journal/2026-01-06.dpage",
		"Tasks/Renovation.dtasks", "Tasks/Renovation notes.dpage", "Tasks/Empty board.dtasks",
	)
	// Page folders hold only pages.
	for p, it := range paths {
		if it.Type == "folder" && it.Index != "" {
			for q, child := range paths {
				if child.Parent == it.ID && child.Type != "page" && child.Type != "folder" {
					t.Errorf("%s holds a %s (%s)", p, child.Type, q)
				}
			}
		}
	}
	// Ids are kept where free; the page keeps its id and the folder is new.
	if got := paths["Pages/Wiki/Wiki.dpage"].ID; got != pid("wiki", 1) {
		t.Errorf("Wiki page id = %q", got)
	}
	if paths["Pages/Wiki"].ID == pid("wiki", 1) || paths["Pages/Wiki"].Index != pid("wiki", 1) {
		t.Errorf("the Wiki folder should be new with the page as its index: %+v", paths["Pages/Wiki"])
	}
	if got := paths["Tasks/Renovation.dtasks"].ID; got != pid("reno", 1) {
		t.Errorf("Renovation id = %q", got)
	}

	// The Wiki's children view and the original times.
	var vs map[string]any
	if err := json.Unmarshal([]byte(paths["Pages/Wiki"].ViewSettings), &vs); err != nil {
		t.Fatalf("Wiki viewSettings: %v (%q)", err, paths["Pages/Wiki"].ViewSettings)
	}
	if vs["mode"] != "grid" || vs["indexPlacement"] != "below" {
		t.Errorf("Wiki viewSettings = %v", vs)
	}
	if sort, _ := vs["sort"].(map[string]any); sort["by"] != "name" || sort["dir"] != "desc" {
		t.Errorf("Wiki sort = %v", vs["sort"])
	}
	if got := paths["Pages/Wiki/Wiki.dpage"].Created; !strings.HasPrefix(got, "2025-03-01 09:00:00") {
		t.Errorf("created time not kept: %q", got)
	}

	// Task list: sections, view settings, saved views; tasks in lists and in the Inbox.
	var td map[string]any
	if err := json.Unmarshal([]byte(paths["Tasks/Renovation.dtasks"].Doc), &td); err != nil {
		t.Fatal(err)
	}
	settings, _ := td["viewSettings"].(map[string]any)
	if settings["mode"] != "board" || settings["groupBy"] != "section" || settings["showCompleted"] != true {
		t.Errorf("Renovation viewSettings = %v", settings)
	}
	if views, _ := settings["savedViews"].([]any); len(views) != 1 {
		t.Errorf("saved views = %v", settings["savedViews"])
	}
	if secs, _ := td["sections"].([]any); len(secs) != 2 {
		t.Errorf("sections = %v", td["sections"])
	}
	counts := map[string]int{}
	rows, err := e.app.DB().NewQuery("SELECT i.name AS n, COUNT(*) AS c FROM tasks t JOIN items i ON i.id = t.list WHERE t.workspace = {:ws} GROUP BY i.name").Bind(dbx.Params{"ws": ws}).Rows()
	if err != nil {
		t.Fatal(err)
	}
	for rows.Next() {
		var n string
		var c int
		if err := rows.Scan(&n, &c); err != nil {
			t.Fatal(err)
		}
		counts[n] = c
	}
	rows.Close()
	if counts["Renovation.dtasks"] != 4 || counts["Inbox.dtasks"] != 3 || counts["Wiki todo.dtasks"] != 1 {
		t.Errorf("tasks per list = %v", counts)
	}
	var recurring, linked string
	_ = e.app.DB().NewQuery("SELECT COALESCE(recurrence, '') FROM tasks WHERE id = {:id}").Bind(dbx.Params{"id": pid("task", 3)}).Row(&recurring)
	_ = e.app.DB().NewQuery("SELECT COALESCE(linkedItems, '') FROM tasks WHERE id = {:id}").Bind(dbx.Params{"id": pid("task", 1)}).Row(&linked)
	if !strings.Contains(recurring, `"weekly"`) || !strings.Contains(linked, pid("recipes", 1)) {
		t.Errorf("task fields lost: recurrence=%q linkedItems=%q", recurring, linked)
	}

	// Attachments: no URL into Planneer's storage is left, every asset reference has a blob, and images know their size.
	var assetRefs int
	assetRe := regexp.MustCompile(`asset:([0-9a-f]{64})`)
	for _, it := range byID {
		if strings.Contains(it.Doc, "/api/files/pages/") && !strings.Contains(it.Name, "Broken") {
			t.Errorf("%s still points into Planneer's storage", it.Name)
		}
		for _, m := range assetRe.FindAllStringSubmatch(it.Doc+it.Cover, -1) {
			assetRefs++
			var n int
			_ = e.app.DB().NewQuery("SELECT COUNT(*) FROM blobs WHERE workspace = {:ws} AND sha256 = {:sha} AND size > 0 AND refCount > 0").Bind(dbx.Params{"ws": ws, "sha": m[1]}).Row(&n)
			if n != 1 {
				t.Errorf("%s references asset %s, which has no stored blob", it.Name, m[1])
			}
		}
	}
	if assetRefs < 6 {
		t.Errorf("expected at least 6 asset references (images, pdf, cover, scene image), found %d", assetRefs)
	}
	gs := paths["Pages/Wiki/Getting started/Getting started.dpage"].Doc
	if !strings.Contains(gs, `"width":8`) || !strings.Contains(gs, `"name":"diagram.png"`) {
		t.Errorf("image props not filled: %s", gs)
	}
	var cover map[string]any
	_ = json.Unmarshal([]byte(paths["Pages/Recipes.dpage"].Cover), &cover)
	if cover["kind"] != "image" || cover["attribution"] != "Photo by Test" {
		t.Errorf("Recipes cover = %v", cover)
	}

	// Whiteboard: a .dboard item with the scene image as an asset, and an ItemEmbed in the page.
	board := paths["Pages/Whiteboard ideas whiteboard.dboard"]
	if board.ID == "" {
		t.Fatalf("no whiteboard item; the workspace has:\n  %s", strings.Join(sortedKeys(paths), "\n  "))
	}
	if !strings.Contains(board.Doc, "asset:") || strings.Contains(board.Doc, "dataURL") {
		t.Errorf("whiteboard document keeps data URLs: %s", board.Doc)
	}
	ideas := paths["Pages/Wiki/Whiteboard ideas.dpage"].Doc
	if !strings.Contains(ideas, `"type":"ItemEmbed"`) || !strings.Contains(ideas, board.ID) || strings.Contains(ideas, `"type":"Whiteboard"`) {
		t.Errorf("embed not in place: %s", ideas)
	}
	// Other converted blocks.
	install := paths["Pages/Wiki/Getting started/Install.dpage"].Doc
	if strings.Contains(install, "Scribble") || strings.Contains(install, "Transcription") || strings.Contains(install, "Mystery") {
		t.Errorf("unsupported blocks left in the document: %s", install)
	}
	if !strings.Contains(install, "Hello from a recording.") || !strings.Contains(install, `"src":"asset:`) || strings.Contains(install, `"url"`) {
		t.Errorf("transcript or pdf not converted: %s", install)
	}

	// Every internal link and embed resolves to a live item of the workspace, except the one that was dangling in the source.
	dangling := 0
	for _, it := range byID {
		for _, target := range items.LinkTargets(it.Doc) {
			if _, ok := byID[target]; !ok {
				dangling++
			}
		}
	}
	if dangling != 1 || len(rep.Unresolved) != 1 {
		t.Errorf("unresolved links in the documents = %d, in the report = %v", dangling, rep.Unresolved)
	}
	// The link to a task points at the task's list.
	if !strings.Contains(paths["Pages/Wiki/Getting started/Getting started.dpage"].Doc, pid("reno", 1)) {
		t.Errorf("the task link was not pointed at the Renovation list: %s", gs)
	}

	// Counters equal a recount, and every item type is accounted for in the report.
	bad, err := items.CheckCounters(e.app, ws)
	if err != nil || len(bad) != 0 {
		t.Errorf("counters differ from Recount: %v (%v)", bad, err)
	}
	if rep.Notes != 9 || rep.Collections != 1 || rep.TaskBoards != 3 || rep.DailyNotes != 2 || rep.Tasks != 8 {
		t.Errorf("source counts: %+v", rep)
	}
	if rep.Pages != 13 || rep.PageFolders != 2 || rep.TaskLists != 3 || rep.Whiteboards != 1 || rep.TaskRows != 8 {
		t.Errorf("created counts: pages %d folders %d lists %d boards %d tasks %d", rep.Pages, rep.PageFolders, rep.TaskLists, rep.Whiteboards, rep.TaskRows)
	}
	if rep.WhiteboardBlocks != 2 || rep.ImageFiles != 3 || rep.AttachmentFiles != 1 || rep.Covers != 1 {
		t.Errorf("attachment counts: boards %d images %d files %d covers %d", rep.WhiteboardBlocks, rep.ImageFiles, rep.AttachmentFiles, rep.Covers)
	}
	if len(rep.Unreferenced) != 1 || !strings.Contains(rep.Unreferenced[0], "unused") {
		t.Errorf("unreferenced = %v", rep.Unreferenced)
	}
	if len(rep.Inboxed) != 3 {
		t.Errorf("inboxed = %v", rep.Inboxed)
	}
	if len(rep.Failed) != 1 || !strings.Contains(rep.Failed[0], "Broken content") {
		t.Errorf("failed = %v", rep.Failed)
	}
	if len(rep.Skipped) != 2 { // the scribble and the empty whiteboard
		t.Errorf("skipped = %v", rep.Skipped)
	}
	md := rep.Markdown()
	for _, want := range []string{"Meeting notes", "A/B tests", "Wiki todo", "Getting started", "Lost task"} {
		if !strings.Contains(md, want) {
			t.Errorf("the report does not mention %q:\n%s", want, md)
		}
	}

	// The source was only read.
	if after := hashTree(t, fixtureDir); after != before {
		t.Error("the source directory changed")
	}
}

func TestDryRunWritesNothing(t *testing.T) {
	e := newEnv(t)
	app := e.app
	beforeDB := dumpDB(t, app)
	beforeFiles := listFiles(t, app.DataDir())

	rep := e.run(Options{WorkspaceName: "Imported", DryRun: true})
	if !rep.DryRun || rep.Pages == 0 || rep.TaskRows == 0 {
		t.Fatalf("a dry run should still report what it would create: %+v", rep)
	}
	if after := dumpDB(t, app); after != beforeDB {
		t.Error("the database changed during a dry run")
	}
	if after := listFiles(t, app.DataDir()); after != beforeFiles {
		t.Errorf("files changed during a dry run:\n%s\n---\n%s", beforeFiles, after)
	}

	// The real run reports the same thing.
	real := e.run(Options{WorkspaceName: "Imported"})
	real.DryRun = true
	if rep.Markdown() != real.Markdown() {
		t.Errorf("dry run and real run differ:\n%s\n---\n%s", rep.Markdown(), real.Markdown())
	}
}

func TestImportsAreDeterministic(t *testing.T) {
	var reports, shapes []string
	for i := 0; i < 2; i++ {
		e := newEnv(t)
		rep := e.run(Options{WorkspaceName: "Imported"})
		paths, _ := e.tree(e.workspaceID("Imported"))
		var lines []string
		for _, p := range sortedKeys(paths) {
			it := paths[p]
			id := it.ID
			if it.System != "" { // created with the workspace, with random ids
				id = "system"
			}
			lines = append(lines, fmt.Sprintf("%s|%s|%s|%s", p, it.Type, id, it.Index))
		}
		reports = append(reports, rep.Markdown())
		shapes = append(shapes, strings.Join(lines, "\n"))
	}
	if reports[0] != reports[1] {
		t.Errorf("reports differ:\n%s\n---\n%s", reports[0], reports[1])
	}
	if shapes[0] != shapes[1] {
		t.Errorf("structures differ:\n%s\n---\n%s", shapes[0], shapes[1])
	}
}

func TestImportingTwiceIntoOneDatabaseChangesIds(t *testing.T) {
	e := newEnv(t)
	first := e.run(Options{WorkspaceName: "One"})
	if len(first.IDChanges) != 0 {
		t.Fatalf("the first import should keep every id: %v", first.IDChanges)
	}
	second := e.run(Options{WorkspaceName: "Two"})
	if len(second.IDChanges) == 0 {
		t.Fatal("the second import must report the ids it had to change")
	}
	ws := e.workspaceID("Two")
	paths, byID := e.tree(ws)
	mustHave(t, paths, "Pages/Wiki/Wiki.dpage", "Tasks/Renovation.dtasks")
	if paths["Tasks/Renovation.dtasks"].ID == pid("reno", 1) {
		t.Error("the id was reused")
	}
	// Links follow the new ids.
	gs := paths["Pages/Wiki/Getting started/Getting started.dpage"].Doc
	for _, target := range items.LinkTargets(gs) {
		if _, ok := byID[target]; !ok {
			t.Errorf("link target %s is not an item of the second workspace", target)
		}
	}
	if !strings.Contains(second.Markdown(), "internal link rewritten to a changed id") {
		t.Errorf("the rewrite is not in the report:\n%s", second.Markdown())
	}
	bad, err := items.CheckCounters(e.app, ws)
	if err != nil || len(bad) != 0 {
		t.Errorf("counters: %v %v", bad, err)
	}
}

func TestSourceInReadOnlyDirectory(t *testing.T) {
	dir := t.TempDir()
	copyTree(t, fixtureDir, dir)
	// Switch the copy to WAL like a live Planneer, then make everything read-only.
	db, err := sql.Open("sqlite", filepath.Join(dir, "data.db"))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec("PRAGMA journal_mode=WAL"); err != nil {
		t.Fatal(err)
	}
	db.Close()
	for _, f := range []string{"data.db-wal", "data.db-shm"} {
		_ = os.Remove(filepath.Join(dir, f))
	}
	if err := os.Chmod(dir, 0o555); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chmod(dir, 0o755) })

	e := newEnv(t)
	rep := e.run(Options{Source: dir, WorkspaceName: "RO", DryRun: true})
	if rep.Pages == 0 {
		t.Fatal("nothing read from a read-only source")
	}
	if entries, _ := os.ReadDir(dir); len(entries) != 2 { // data.db and storage
		var names []string
		for _, en := range entries {
			names = append(names, en.Name())
		}
		t.Errorf("the importer left files in the source: %v", names)
	}
}

func TestSourceErrors(t *testing.T) {
	e := newEnv(t)
	if _, err := Run(context.Background(), e.app, Options{Source: t.TempDir(), UserEmail: "owner@example.com"}); err == nil {
		t.Error("an empty directory should be refused")
	}
	if _, err := Run(context.Background(), e.app, Options{Source: fixtureDir, UserEmail: "nobody@example.com"}); err == nil {
		t.Error("an unknown user should be refused")
	}
	src, err := openSource(fixtureDir)
	if err != nil {
		t.Fatal(err)
	}
	defer src.close()
	src.workspaces = append(src.workspaces, srcWorkspace{ID: "second", Name: "Second"})
	if _, err := src.workspace(""); err == nil || !strings.Contains(err.Error(), "--source-workspace") {
		t.Errorf("several workspaces need a choice: %v", err)
	}
	if w, err := src.workspace("second"); err != nil || w.Name != "Second" {
		t.Errorf("choose by id: %v %v", w, err)
	}
}

func TestSearchFindsImportedText(t *testing.T) {
	e := newEnv(t)
	e.run(Options{WorkspaceName: "Imported"})
	var n int
	err := e.app.DB().NewQuery("SELECT COUNT(*) FROM items_fts WHERE items_fts MATCH 'wallpaper OR journal'").Row(&n)
	if err != nil {
		t.Fatal(err)
	}
	if n == 0 {
		t.Error("imported text is not searchable")
	}
}

func TestItemName(t *testing.T) {
	cases := []struct {
		in, want string
		changed  bool
	}{
		{"Plain", "Plain", false},
		{"A/B tests", "A-B tests", true},
		{`a\b`, "a-b", true},
		{"  padded ", "padded", true},
		{"..", "Untitled", true},
		{"", "Untitled", true},
		{"tab\there", "tabhere", true},
	}
	for _, c := range cases {
		got, changed := itemName(c.in, ".dpage")
		if got != c.want || changed != c.changed {
			t.Errorf("itemName(%q) = %q, %v; want %q, %v", c.in, got, changed, c.want, c.changed)
		}
	}
	long, _ := itemName(strings.Repeat("é", 300), ".dpage")
	if len(long)+len(".dpage")+8 > 255 || !strings.HasPrefix(long, "é") {
		t.Errorf("long names are cut on a character: %d bytes", len(long))
	}
}

func TestHelpers(t *testing.T) {
	if got := tagsOf("a, b,,A"); fmt.Sprint(got) != "[a b]" {
		t.Errorf("comma tags = %v", got)
	}
	if got := tagsOf(`["x","y"]`); fmt.Sprint(got) != "[x y]" {
		t.Errorf("json tags = %v", got)
	}
	if cleanFilename("photo_ab12cd34ef.png") != "photo.png" || cleanFilename("plain.png") != "plain.png" {
		t.Error("cleanFilename")
	}
	if gradientFor("linear-gradient(red, blue)") != gradientFor("linear-gradient(red, blue)") {
		t.Error("gradients are not stable")
	}
	if id := derivedID("seed", 0); !validID.MatchString(id) || id == derivedID("seed", 1) {
		t.Errorf("derived ids: %s", id)
	}
	if groupByOf("parentPage") != "list" || groupByOf("section") != "section" || groupByOf("weird") != "" {
		t.Error("groupByOf")
	}
}

func TestConvertKeepsUnknownBlockText(t *testing.T) {
	rep := newReport()
	src := &source{dir: t.TempDir()}
	cc := &convCtx{rep: rep, src: src, assets: newAssetSet(), pageIDs: map[string]string{}, taskList: map[string]string{}, names: map[string]string{},
		boardIDs: func(seed string) (string, error) { return derivedID(seed, 0), nil }}
	content := `{"b1":{"id":"b1","type":"Mystery","meta":{"order":0,"depth":1},"value":[{"id":"e","type":"mystery","children":[{"text":"keep me"}],"props":{}}]},` +
		`"b2":{"id":"b2","type":"Scribble","meta":{"order":1,"depth":0},"value":[{"id":"e2","type":"scribble","children":[{"text":""}],"props":{}}]}}`
	res, err := cc.convertPage(&srcPage{ID: "p", Title: "T", Content: content})
	if err != nil {
		t.Fatal(err)
	}
	doc := string(res.Doc)
	if !strings.Contains(doc, "keep me") || !strings.Contains(doc, `"type":"Paragraph"`) || strings.Contains(doc, "Scribble") {
		t.Errorf("doc = %s", doc)
	}
	if len(rep.Skipped) != 1 || rep.Conversions["unsupported Mystery block -> paragraph with its text"] != 1 {
		t.Errorf("report: %+v", rep)
	}
}

// ---- helpers ----

// pid builds the 15-character ids fixturegen gives its records: the prefix, zeros, the number.
func pid(prefix string, n int) string {
	s := fmt.Sprintf("%d", n)
	for len(prefix)+len(s) < 15 {
		prefix += "0"
	}
	return prefix + s
}

// hashTree hashes the names and contents of every file under dir.
func hashTree(t *testing.T, dir string) string {
	t.Helper()
	h := sha256.New()
	err := filepath.WalkDir(dir, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		rel, _ := filepath.Rel(dir, path)
		fmt.Fprintln(h, rel, d.IsDir())
		if d.IsDir() {
			return nil
		}
		f, err := os.Open(path)
		if err != nil {
			return err
		}
		defer f.Close()
		_, err = io.Copy(h, f)
		return err
	})
	if err != nil {
		t.Fatal(err)
	}
	return hex.EncodeToString(h.Sum(nil))
}

// listFiles lists the files under dir with their sizes, ignoring SQLite's own files and logs.
func listFiles(t *testing.T, dir string) string {
	t.Helper()
	var lines []string
	_ = filepath.WalkDir(dir, func(path string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return nil
		}
		if strings.HasSuffix(path, ".db") || strings.Contains(path, ".db-") {
			return nil
		}
		info, _ := d.Info()
		rel, _ := filepath.Rel(dir, path)
		lines = append(lines, fmt.Sprintf("%s %d", rel, info.Size()))
		return nil
	})
	sort.Strings(lines)
	return strings.Join(lines, "\n")
}

// dumpDB hashes the content of every table of the data database.
func dumpDB(t *testing.T, app core.App) string {
	t.Helper()
	var tables []string
	if err := app.DB().NewQuery("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '%_fts%' ORDER BY name").Column(&tables); err != nil {
		t.Fatal(err)
	}
	h := sha256.New()
	for _, name := range tables {
		rows, err := app.DB().NewQuery("SELECT * FROM `" + name + "` ORDER BY rowid").Rows()
		if err != nil {
			continue // a table without rowid
		}
		cols, _ := rows.Columns()
		fmt.Fprintln(h, "table", name, cols)
		for rows.Next() {
			vals := make([]any, len(cols))
			ptrs := make([]any, len(cols))
			for i := range vals {
				ptrs[i] = &vals[i]
			}
			if err := rows.Scan(ptrs...); err != nil {
				t.Fatal(err)
			}
			fmt.Fprintln(h, vals...)
		}
		rows.Close()
	}
	return hex.EncodeToString(h.Sum(nil))
}

func copyTree(t *testing.T, from, to string) {
	t.Helper()
	err := filepath.WalkDir(from, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		rel, _ := filepath.Rel(from, path)
		target := filepath.Join(to, rel)
		if d.IsDir() {
			return os.MkdirAll(target, 0o755)
		}
		data, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		return os.WriteFile(target, data, 0o644)
	})
	if err != nil {
		t.Fatal(err)
	}
}
