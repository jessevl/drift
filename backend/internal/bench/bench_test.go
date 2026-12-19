//go:build bench

// @file bench_test.go
// @description Performance harness on the seeded 1M-item workspace: benchmarks with their budgets, query-plan tests on the seeded data, and a table of results against the budgets.
// Run with `make bench`. Excluded from `make check` by the `bench` build tag.
//
// The database lives in backend/.bench (or DRIFT_BENCH_DIR) and is built once with the seeder when it is missing; delete
// the directory to rebuild. The move and delete benchmarks undo themselves, so runs can be repeated.
package bench

import (
	"context"
	"database/sql"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"testing"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/items"
	"drift/internal/search"
	"drift/internal/seed"
	"drift/internal/workspaces"

	_ "drift/migrations"
)

// The budgets. Zero means there is no budget: reported only.
const (
	budgetListing = 100 * time.Millisecond
	budgetSearch  = 150 * time.Millisecond
	budgetBulk    = 2 * time.Second
	// budgetSummary is the Photos month summary at 300k photos, uncached.
	budgetSummary = 150 * time.Millisecond
)

type env struct {
	app       core.App
	workspace string
	wide      string // id of the wide folder
	archive   string // id of the folder with the big subtree
	shared    string // a top-level folder to move the archive into
}

var (
	once    sync.Once
	e       env
	setErr  error
	results = map[string]result{}
	mu      sync.Mutex
)

type result struct {
	per    time.Duration
	budget time.Duration
}

func TestMain(m *testing.M) {
	code := m.Run()
	printTable()
	os.Exit(code)
}

func dataDir() string {
	if d := os.Getenv("DRIFT_BENCH_DIR"); d != "" {
		return d
	}
	return filepath.Join("..", "..", ".bench")
}

// setup opens (and, when missing, builds) the seeded database.
func setup(tb testing.TB) *env {
	tb.Helper()
	once.Do(func() { setErr = open() })
	if setErr != nil {
		tb.Fatalf("bench setup: %v", setErr)
	}
	return &e
}

func open() error {
	dir := dataDir()
	fresh := false
	if _, err := os.Stat(filepath.Join(dir, "data.db")); err != nil {
		fresh = true
	}
	app := core.NewBaseApp(core.BaseAppConfig{DataDir: dir})
	if err := app.Bootstrap(); err != nil {
		return err
	}
	if err := app.RunAllMigrations(); err != nil {
		return err
	}
	workspaces.RegisterHooks(app)
	items.RegisterHooks(app)

	ws, err := seed.EnsureSeedWorkspace(app, "")
	if err != nil {
		return err
	}
	if fresh {
		fmt.Fprintf(os.Stderr, "building the 1M-item benchmark database in %s (about two minutes) ...\n", dir)
		total := seed.DefaultItems
		if v := os.Getenv("DRIFT_BENCH_ITEMS"); v != "" { // a smaller database for trying the harness itself
			fmt.Sscan(v, &total)
		}
		stats, err := seed.SeedDrive(app, seed.DriveOptions{Workspace: ws, Items: total, WideFolder: seed.DefaultWideFolder,
			Depth: seed.DefaultDepth, BigSubtree: seed.DefaultBigSubtree, Seed: seed.DefaultSeed},
			func(format string, args ...any) { fmt.Fprintf(os.Stderr, format+"\n", args...) })
		if err != nil {
			return err
		}
		fmt.Fprintf(os.Stderr, "seeded %d items in %s\n", stats.Items, stats.Total.Round(time.Second))
	}

	e = env{app: app, workspace: ws}
	for name, dst := range map[string]*string{seed.WideFolderName: &e.wide, seed.BigFolderName: &e.archive, "Shared": &e.shared} {
		if err := app.DB().NewQuery("SELECT id FROM items WHERE workspace = {:ws} AND parent = '' AND name = {:n} AND deleted = ''").
			Bind(dbx.Params{"ws": ws, "n": name}).Row(dst); err != nil {
			return fmt.Errorf("find folder %q (rebuild with: rm -rf %s): %w", name, dir, err)
		}
	}
	return nil
}

// record stores the per-operation time of a benchmark for the final table.
func record(name string, b *testing.B, budget time.Duration) {
	if b.N == 0 {
		return
	}
	mu.Lock()
	results[name] = result{per: b.Elapsed() / time.Duration(b.N), budget: budget}
	mu.Unlock()
}

func printTable() {
	mu.Lock()
	defer mu.Unlock()
	if len(results) == 0 {
		return
	}
	names := make([]string, 0, len(results))
	for n := range results {
		names = append(names, n)
	}
	sort.Strings(names)
	var sb strings.Builder
	sb.WriteString("\n| Case | Time | Budget | Result |\n| --- | ---: | ---: | --- |\n")
	for _, n := range names {
		r := results[n]
		budget, verdict := "none", "reported"
		if r.budget > 0 {
			budget = r.budget.String()
			verdict = "PASS"
			if r.per > r.budget {
				verdict = "OVER BUDGET"
			}
		}
		fmt.Fprintf(&sb, "| %s | %s | %s | %s |\n", n, round(r.per), budget, verdict)
	}
	fmt.Fprint(os.Stderr, sb.String())
	_ = os.WriteFile(filepath.Join(dataDir(), "results.md"), []byte(sb.String()), 0o644)
}

func round(d time.Duration) time.Duration {
	switch {
	case d >= time.Second:
		return d.Round(10 * time.Millisecond)
	case d >= time.Millisecond:
		return d.Round(10 * time.Microsecond)
	}
	return d.Round(time.Microsecond)
}

// --- listings ---------------------------------------------------------------

func listParams(b testing.TB, e *env, sort string, desc bool, cursor string, extra ...string) items.ListParams {
	dir := "asc"
	if desc {
		dir = "desc"
	}
	q := url.Values{"sort": {sort}, "dir": {dir}, "cursor": {cursor}, "limit": {"200"}}
	for i := 0; i+1 < len(extra); i += 2 {
		q.Set(extra[i], extra[i+1])
	}
	p, err := items.ParseListParams(q)
	if err != nil {
		b.Fatal(err)
	}
	p.Workspace, p.Parent = e.workspace, e.wide
	return p
}

func BenchmarkListFirstPage(b *testing.B) {
	e := setup(b)
	for _, sort := range []string{"name", "updated", "size"} {
		for _, desc := range []bool{false, true} {
			name := fmt.Sprintf("list first page of the wide folder, %s %s", sort, map[bool]string{false: "asc", true: "desc"}[desc])
			b.Run(name, func(b *testing.B) {
				p := listParams(b, e, sort, desc, "")
				b.ResetTimer()
				for i := 0; i < b.N; i++ {
					page, err := items.ListChildren(e.app, p)
					if err != nil || len(page.Items) != 200 {
						b.Fatalf("page: %v (%d items)", err, len(page.Items))
					}
				}
				record(name, b, budgetListing)
			})
		}
	}
}

// deepCursor pages through the wide folder until about `skip` items are behind the cursor.
func deepCursor(b testing.TB, e *env, sortBy string, skip int) string {
	cursor, seen := "", 0
	for seen < skip {
		p := listParams(b, e, sortBy, false, cursor)
		p.Limit = items.MaxListLimit
		page, err := items.ListChildren(e.app, p)
		if err != nil {
			b.Fatal(err)
		}
		seen += len(page.Items)
		if page.NextCursor == nil {
			b.Fatalf("the wide folder ended after %d items", seen)
		}
		cursor = *page.NextCursor
	}
	return cursor
}

func BenchmarkListDeepCursor(b *testing.B) {
	e := setup(b)
	for _, sortBy := range []string{"name", "updated", "size"} {
		name := "list a deep cursor page (item 40,000), " + sortBy
		b.Run(name, func(b *testing.B) {
			cursor := deepCursor(b, e, sortBy, 40_000)
			p := listParams(b, e, sortBy, false, cursor)
			b.ResetTimer()
			for i := 0; i < b.N; i++ {
				if page, err := items.ListChildren(e.app, p); err != nil || len(page.Items) != 200 {
					b.Fatalf("page: %v", err)
				}
			}
			record(name, b, budgetListing)
		})
	}
}

// --- shapes, filters, validators, counts, media, trash, duplicates --------------------

func BenchmarkListingShapesAndFilters(b *testing.B) {
	e := setup(b)
	cases := []struct {
		name  string
		sort  string
		extra []string
	}{
		{"list first page of the wide folder, grid shape", "name", []string{"view", "grid"}},
		{"list first page of the wide folder, table shape, updated", "updated", []string{"view", "table"}},
		{"list first page of the wide folder, kind image", "name", []string{"view", "grid", "kinds", "image"}},
		{"list first page of the wide folder, extension .pdf", "name", []string{"view", "table", "ext", "pdf"}},
		{"list first page of the wide folder, type page", "name", []string{"types", "page"}},
		{"list first page of the wide folder, modified this month", "updated", []string{"modified", "month"}},
	}
	for _, tc := range cases {
		b.Run(tc.name, func(b *testing.B) {
			p := listParams(b, e, tc.sort, false, "", tc.extra...)
			b.ResetTimer()
			for i := 0; i < b.N; i++ {
				if _, err := items.ListChildren(e.app, p); err != nil {
					b.Fatal(err)
				}
			}
			record(tc.name, b, budgetListing)
		})
	}
}

func BenchmarkListingValidatorAndCounts(b *testing.B) {
	e := setup(b)
	p := listParams(b, e, "name", false, "")
	b.Run("validator (ETag) of the wide folder", func(b *testing.B) {
		for i := 0; i < b.N; i++ {
			if _, err := items.ListingETag(e.app, p); err != nil {
				b.Fatal(err)
			}
		}
		record("validator (ETag) of the wide folder", b, budgetListing)
	})
	b.Run("tab counts of the wide folder", func(b *testing.B) {
		for i := 0; i < b.N; i++ {
			if _, err := items.CountChildren(e.app, p); err != nil {
				b.Fatal(err)
			}
		}
		record("tab counts of the wide folder", b, budgetListing)
	})
}

func BenchmarkMediaTimeline(b *testing.B) {
	e := setup(b)
	for _, kind := range []string{"", "photo", "video"} {
		name := "media timeline first page, " + map[string]string{"": "all", "photo": "photos", "video": "videos"}[kind]
		b.Run(name, func(b *testing.B) {
			for i := 0; i < b.N; i++ {
				if page, err := items.ListMedia(e.app, e.workspace, kind, "", "120"); err != nil || len(page.Items) != 120 {
					b.Fatalf("page: %v", err)
				}
			}
			record(name, b, budgetListing)
		})
	}
	b.Run("media timeline deep page (item 20,000)", func(b *testing.B) {
		cursor := ""
		for seen := 0; seen < 20_000; seen += 500 {
			page, err := items.ListMedia(e.app, e.workspace, "", cursor, "500")
			if err != nil || page.NextCursor == nil {
				b.Fatalf("paging: %v", err)
			}
			cursor = *page.NextCursor
		}
		b.ResetTimer()
		for i := 0; i < b.N; i++ {
			if _, err := items.ListMedia(e.app, e.workspace, "", cursor, "120"); err != nil {
				b.Fatal(err)
			}
		}
		record("media timeline deep page (item 20,000)", b, budgetListing)
	})
}

// BenchmarkMediaSummary is the uncached month summary (counts for every month, covers for twelve), which reads only
// the per-month counters.
func BenchmarkMediaSummary(b *testing.B) {
	e := setup(b)
	covers := []string{"2026-10", "2026-09", "2026-08", "2026-07", "2026-06", "2026-05", "2026-04", "2026-03", "2026-02", "2026-01", "2025-12", "2025-11"}
	for name, q := range map[string]items.MediaQuery{
		"all": {}, "photos": {Kind: "photo"}, "screenshots": {Screenshot: true},
	} {
		q.Workspace = e.workspace
		label := "photo month summary, uncached, " + name
		b.Run(label, func(b *testing.B) {
			for i := 0; i < b.N; i++ {
				if s, err := items.BuildMediaSummary(e.app, q, covers); err != nil || (name != "screenshots" && s.Total < 100_000) {
					b.Fatalf("summary: %v", err)
				}
			}
			record(label, b, budgetSummary)
		})
	}
}

// TestMediaMonthCountersMatchARecountAtScale compares the per-month counters of the seeded workspace to a grouped
// scan of the photos, for the photo and video classes.
func TestMediaMonthCountersMatchARecountAtScale(t *testing.T) {
	e := setup(t)
	type monthN struct {
		Month string `db:"month"`
		N     int    `db:"n"`
	}
	for cls, cond := range map[string]string{"photo": "mime LIKE 'image/%'", "video": "mime LIKE 'video/%'"} {
		var counted, kept []monthN
		if err := e.app.DB().NewQuery(`SELECT substr(takenAt, 1, 7) AS month, COUNT(*) AS n FROM items INDEXED BY idx_items_media
			WHERE workspace = {:ws} AND type = 'file' AND (mime LIKE 'image/%' OR mime LIKE 'video/%') AND deleted = '' AND hidden = 0 AND ` + cond + `
			GROUP BY month ORDER BY month`).Bind(dbx.Params{"ws": e.workspace}).All(&counted); err != nil {
			t.Fatal(err)
		}
		if err := e.app.DB().NewQuery("SELECT month, n FROM media_months WHERE workspace = {:ws} AND cls = {:cls} ORDER BY month").
			Bind(dbx.Params{"ws": e.workspace, "cls": cls}).All(&kept); err != nil {
			t.Fatal(err)
		}
		if fmt.Sprint(counted) != fmt.Sprint(kept) || len(kept) == 0 {
			t.Errorf("%s counters differ from a recount:\n%v\n%v", cls, kept, counted)
		}
	}
}

func BenchmarkTrashRoots(b *testing.B) {
	e := setup(b)
	// The trash holds 100,001 rows (a folder and its subtree) but one root: the listing must not walk the rest.
	if _, err := items.SoftDelete(e.app, e.archive); err != nil {
		b.Fatal(err)
	}
	defer func() {
		if _, err := items.Restore(e.app, e.archive); err != nil {
			b.Fatal(err)
		}
	}()
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		if page, err := items.ListTrash(e.app, e.workspace, "", "200", ""); err != nil || len(page.Items) != 1 {
			b.Fatalf("trash: %v", err)
		}
	}
	record("trash listing with a 100k-descendant root", b, budgetListing)
}

func BenchmarkDuplicates(b *testing.B) {
	e := setup(b)
	for i := 0; i < b.N; i++ {
		if page, err := items.ListDuplicates(e.app, e.workspace, "", "", "25"); err != nil || len(page.Groups) == 0 {
			b.Fatalf("duplicates: %v", err)
		}
	}
	record("duplicate finder first page (25 groups)", b, 0)
}

// --- bulk operations ----------------------------------------------------------

func BenchmarkMove100kSubtree(b *testing.B) {
	e := setup(b)
	for i := 0; i < b.N; i++ {
		if _, err := items.Move(e.app, "", []string{e.archive}, e.shared, items.ConflictSuffix); err != nil {
			b.Fatal(err)
		}
		b.StopTimer()
		if _, err := items.Move(e.app, "", []string{e.archive}, "", items.ConflictSuffix); err != nil {
			b.Fatal(err)
		}
		b.StartTimer()
	}
	record("move a folder with 100k descendants", b, budgetBulk)
}

func BenchmarkSoftDelete100k(b *testing.B) {
	e := setup(b)
	for i := 0; i < b.N; i++ {
		if _, err := items.SoftDelete(e.app, e.archive); err != nil {
			b.Fatal(err)
		}
		b.StopTimer()
		if _, err := items.Restore(e.app, e.archive); err != nil {
			b.Fatal(err)
		}
		b.StartTimer()
	}
	record("soft-delete a folder with 100k descendants", b, budgetBulk)
}

// BenchmarkRestore100k times the way back, which adds the photos of the subtree to the month counters.
func BenchmarkRestore100k(b *testing.B) {
	e := setup(b)
	for i := 0; i < b.N; i++ {
		b.StopTimer()
		if _, err := items.SoftDelete(e.app, e.archive); err != nil {
			b.Fatal(err)
		}
		b.StartTimer()
		if _, err := items.Restore(e.app, e.archive); err != nil {
			b.Fatal(err)
		}
	}
	record("restore a folder with 100k descendants", b, budgetBulk)
}

// --- search -------------------------------------------------------------------

func BenchmarkSearchNames(b *testing.B) {
	e := setup(b)
	queries := map[string]string{
		"common word":           "invoice",
		"substring":             "oice 20",
		"photo file number":     "IMG_00123",
		"two words":             "report budget",
		"no match":              "zzzzqx",
		"short prefix (2 char)": "ab",
		"one char":              "q",
	}
	for label, q := range queries {
		name := fmt.Sprintf("search names on 1M items: %s", label)
		b.Run(name, func(b *testing.B) {
			// What a typing-time client asks for: names only (the budget is for names).
			p := search.Params{Query: q, Workspace: e.workspace, Limit: 20, Include: []string{"names"}}
			b.ResetTimer()
			for i := 0; i < b.N; i++ {
				if _, err := search.Run(e.app, p); err != nil {
					b.Fatal(err)
				}
			}
			record(name, b, budgetSearch)
		})
	}
}

// BenchmarkSearchEverything is the full search (names, document text, tasks). It has no budget; common
// words make the content ranking read many documents.
func BenchmarkSearchEverything(b *testing.B) {
	e := setup(b)
	for label, q := range map[string]string{"rare word": "zzzzqx", "common word in documents": "review", "name hit": "invoice"} {
		name := "search everything on 1M items: " + label
		b.Run(name, func(b *testing.B) {
			p := search.Params{Query: q, Workspace: e.workspace, Limit: 20}
			b.ResetTimer()
			for i := 0; i < b.N; i++ {
				if _, err := search.Run(e.app, p); err != nil {
					b.Fatal(err)
				}
			}
			record(name, b, 0)
		})
	}
}

// --- sync set -----------------------------------------------------------------

// The sync set is the native items plus the folders that contain them, as two queries
// (one query with OR would walk the whole workspace).
const (
	syncNative  = "SELECT id, updated FROM items WHERE workspace = {:ws} AND type IN ('page', 'tasks', 'whiteboard', 'sheet') AND deleted = ''"
	syncFolders = "SELECT id, updated FROM items WHERE workspace = {:ws} AND type = 'folder' AND (nativeCount > 0 OR size = 0) AND deleted = ''"
)

func BenchmarkSyncSet(b *testing.B) {
	e := setup(b)
	for i := 0; i < b.N; i++ {
		var rows []struct {
			ID      string `db:"id"`
			Updated string `db:"updated"`
		}
		for _, q := range []string{syncNative, syncFolders} {
			if err := e.app.DB().NewQuery(q).Bind(dbx.Params{"ws": e.workspace}).All(&rows); err != nil {
				b.Fatal(err)
			}
		}
	}
	record("sync set: ids of all native items and their folders", b, 0)
}

// --- query plans on the seeded data --------------------------------------------

// capture runs fn and returns the statements it issued, with their parameters filled in (dbx logs them that way).
func capture(e *env, fn func()) []string {
	var (
		mu   sync.Mutex
		sqls []string
	)
	add := func(q string) {
		mu.Lock()
		sqls = append(sqls, q)
		mu.Unlock()
	}
	// The app reads through one connection pool and writes through another.
	for _, builder := range []dbx.Builder{e.app.ConcurrentDB(), e.app.NonconcurrentDB()} {
		db, ok := builder.(*dbx.DB)
		if !ok {
			panic("the benchmark app has no *dbx.DB")
		}
		prevQuery, prevExec := db.QueryLogFunc, db.ExecLogFunc
		db.QueryLogFunc = func(_ context.Context, _ time.Duration, q string, _ *sql.Rows, _ error) { add(q) }
		db.ExecLogFunc = func(_ context.Context, _ time.Duration, q string, _ sql.Result, _ error) { add(q) }
		defer func() { db.QueryLogFunc, db.ExecLogFunc = prevQuery, prevExec }()
	}
	fn()
	return sqls
}

// scansWithoutIndex reports whether the plan reads a whole items or tasks table. (A scan of an index, "SCAN items USING
// INDEX ...", is allowed: with a LIMIT it stops early.)
func scansWithoutIndex(plan string) bool {
	for _, line := range strings.Split(plan, "\n") {
		line = strings.TrimSpace(strings.TrimLeft(line, "|`- "))
		if strings.HasPrefix(line, "SCAN ") && !strings.Contains(line, "USING") && !strings.Contains(line, "VIRTUAL TABLE") {
			return true
		}
	}
	return false
}

// plan returns the query plan of a statement as one string.
func plan(b testing.TB, e *env, q string) string {
	var rows []struct {
		Detail string `db:"detail"`
	}
	if err := e.app.DB().NewQuery("EXPLAIN QUERY PLAN " + q).All(&rows); err != nil {
		b.Fatalf("explain %q: %v", q, err)
	}
	lines := make([]string, len(rows))
	for i, r := range rows {
		lines[i] = r.Detail
	}
	return strings.Join(lines, "\n")
}

// itemQueries keeps the statements that read or write the items table (not PocketBase's own bookkeeping).
func itemQueries(sqls []string, verb string) []string {
	var out []string
	for _, q := range sqls {
		if strings.HasPrefix(strings.TrimSpace(q), verb) && strings.Contains(q, " items") {
			out = append(out, q)
		}
	}
	return out
}

func TestPlansOnSeededData(t *testing.T) {
	e := setup(t)

	// check asserts on the statements that contain `only` (all of them when empty).
	check := func(name string, sqls []string, wantIndex string, only ...string) {
		t.Helper()
		if len(only) > 0 {
			var kept []string
			for _, q := range sqls {
				if strings.Contains(q, only[0]) {
					kept = append(kept, q)
				}
			}
			sqls = kept
		}
		if len(sqls) == 0 {
			t.Errorf("%s: no statement was captured", name)
			return
		}
		for _, q := range sqls {
			p := plan(t, e, q)
			if scansWithoutIndex(p) {
				t.Errorf("%s scans a table without an index:\n%s\n%s", name, q, p)
			}
			if wantIndex != "" && !strings.Contains(p, wantIndex) {
				t.Errorf("%s does not use %s:\n%s\n%s", name, wantIndex, q, p)
			}
		}
	}

	for _, sortBy := range []string{"name", "updated", "size"} {
		want := map[string]string{"name": "idx_items_list_name", "updated": "idx_items_list_updated", "size": "idx_items_list_size"}[sortBy]
		for _, desc := range []bool{false, true} {
			label := fmt.Sprintf("first page by %s desc=%v", sortBy, desc)
			p := listParams(t, e, sortBy, desc, "")
			check(label, itemQueries(capture(e, func() { _, _ = items.ListChildren(e.app, p) }), "SELECT"), want)

			cursor := deepCursor(t, e, sortBy, 3_000)
			deep := listParams(t, e, sortBy, desc, cursor)
			check("deep page by "+sortBy, itemQueries(capture(e, func() { _, _ = items.ListChildren(e.app, deep) }), "SELECT"), want)
		}
	}

	names := func(q string) search.Params {
		return search.Params{Query: q, Workspace: e.workspace, Limit: 20, Include: []string{"names"}}
	}
	filtered := listParams(t, e, "name", false, "", "view", "grid", "kinds", "image")
	// The Kind sort index (migration 035d) ends in type, name, id: with the
	// folder test and type pinned by the filter it serves the name order
	// without a sort step, and it is more selective than the name index.
	check("filtered grid listing", itemQueries(capture(e, func() { _, _ = items.ListChildren(e.app, filtered) }), "SELECT"), "idx_items_list_kind")
	check("media timeline", itemQueries(capture(e, func() { _, _ = items.ListMedia(e.app, e.workspace, "photo", "", "120") }), "SELECT"), "idx_items_media")
	check("photo month summary", []string{strings.NewReplacer("{:ws}", "'"+e.workspace+"'").Replace(
		"SELECT month, n, cover FROM media_months WHERE workspace = {:ws} AND cls IN ('photo', 'video') ORDER BY month DESC, coverKey DESC, cover DESC")}, "PRIMARY KEY")
	check("tab counts", itemQueries(capture(e, func() { _, _ = items.CountChildren(e.app, filtered) }), "SELECT"), "")
	var blobQueries []string
	for _, q := range capture(e, func() { _, _ = items.ListDuplicates(e.app, e.workspace, "", "", "5") }) {
		if strings.Contains(q, "FROM blobs") && strings.Contains(q, "refCount") {
			blobQueries = append(blobQueries, q)
		}
	}
	check("shared blobs", blobQueries, "idx_blobs_shared")

	check("name search", itemQueries(capture(e, func() { _, _ = search.Run(e.app, names("invoice")) }), "SELECT"),
		"VIRTUAL TABLE INDEX", "items_name_fts")
	check("short name search", itemQueries(capture(e, func() { _, _ = search.Run(e.app, names("ab")) }), "SELECT"),
		"VIRTUAL TABLE INDEX", "name :")

	check("sync set, native items", []string{strings.NewReplacer("{:ws}", "'"+e.workspace+"'").Replace(syncNative)}, "idx_items_")
	check("sync set, folders", []string{strings.NewReplacer("{:ws}", "'"+e.workspace+"'").Replace(syncFolders)}, "idx_items_")
}

// TestMoveAndDeleteUseThePathIndex checks the statements of the bulk operations that must rewrite 100k paths at once.
func TestMoveAndDeleteUseThePathIndex(t *testing.T) {
	e := setup(t)
	undo := func(f func() error) {
		if err := f(); err != nil {
			t.Fatal(err)
		}
	}

	moved := capture(e, func() {
		undo(func() error {
			_, err := items.Move(e.app, "", []string{e.archive}, e.shared, items.ConflictSuffix)
			return err
		})
	})
	undo(func() error {
		_, err := items.Move(e.app, "", []string{e.archive}, "", items.ConflictSuffix)
		return err
	})
	deleted := capture(e, func() {
		undo(func() error { _, err := items.SoftDelete(e.app, e.archive); return err })
	})
	restored := capture(e, func() {
		undo(func() error { _, err := items.Restore(e.app, e.archive); return err })
	})

	for name, sqls := range map[string][]string{"move": moved, "soft delete": deleted, "restore": restored} {
		updates := itemQueries(sqls, "UPDATE")
		if len(updates) == 0 {
			t.Fatalf("%s: no UPDATE of items captured", name)
		}
		for _, q := range updates {
			p := plan(t, e, q)
			if scansWithoutIndex(p) {
				t.Errorf("%s: %s\n%s", name, q, p)
			}
		}
	}
}

// TestCountersMatchARecountAtScale is the check that the seeder's single recount left every folder consistent.
func TestCountersMatchARecountAtScale(t *testing.T) {
	e := setup(t)
	bad, err := items.CheckCounters(e.app, e.workspace)
	if err != nil {
		t.Fatal(err)
	}
	if len(bad) != 0 {
		t.Fatalf("%d folders differ from a recount, first: %+v", len(bad), bad[0])
	}
}
