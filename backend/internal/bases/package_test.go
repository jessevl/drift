// @file package_test.go
// @description Package round trip (10k rows), streaming memory, bulk import counters, plan tests on a few thousand rows, order keys, and the source rules (no OFFSET, no COUNT on the write path).
package bases_test

import (
	"archive/zip"
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"math/rand"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/basepack"
	"drift/internal/bases"
	"drift/internal/testutil"
	"drift/internal/types"
	"drift/internal/types/pkg"
)

// generated returns a row source of n rows with a text, a number and a status cell.
func generated(n int) func() (*bases.ImportRow, error) {
	i := 0
	return func() (*bases.ImportRow, error) {
		if i >= n {
			return nil, io.EOF
		}
		i++
		name, _ := json.Marshal(fmt.Sprintf("Row number %d with some padding text to give it weight", i))
		qty, _ := json.Marshal(i % 997)
		stat, _ := json.Marshal([]string{"o_todo", "o_doing", "o_done"}[i%3])
		due, _ := json.Marshal(fmt.Sprintf("2026-%02d-%02d", 1+i%12, 1+i%28))
		return &bases.ImportRow{Data: map[string]json.RawMessage{"f_name": name, "f_qty": qty, "f_stat": stat, "f_due": due}}, nil
	}
}

func (w *world) importRows(n int) *bases.ImportReport {
	w.t.Helper()
	rep, err := bases.ImportRows(w.s.App, w.base0(), w.user.Id, generated(n), nil)
	if err != nil {
		w.t.Fatal(err)
	}
	return rep
}

func (w *world) recount() (count, bytes int64) {
	w.t.Helper()
	if err := w.s.App.DB().NewQuery("SELECT COUNT(*), COALESCE(SUM(bytes), 0) FROM base_rows WHERE base = {:b} AND deleted = ''").Bind(dbx.Params{"b": w.base.Id}).Row(&count, &bytes); err != nil {
		w.t.Fatal(err)
	}
	return
}

func TestBulkImportKeepsCountersExact(t *testing.T) {
	w := newWorld(t)
	rep := w.importRows(2500)
	if rep.Rows != 2500 || rep.Dropped != 0 {
		t.Fatalf("report = %+v", rep)
	}
	count, bytes, size := w.meta()
	wantCount, wantBytes := w.recount()
	if count != 2500 || count != wantCount || bytes != wantBytes || size != int64(len(testDoc))+wantBytes {
		t.Fatalf("counters %d/%d bytes %d/%d size %d", count, wantCount, bytes, wantBytes, size)
	}
	// Imported rows keep the order they arrived in, and auto numbers are assigned.
	rows := w.query(bases.QueryRequest{Limit: 3}).Rows
	if names(rows) != "Row number 1 with some padding text to give it weight,Row number 2 with some padding text to give it weight,Row number 3 with some padding text to give it weight" {
		t.Fatalf("first rows = %q", names(rows))
	}
	if string(rows[2].Calc["f_auto"]) != "3" {
		t.Fatalf("auto number = %s", rows[2].Calc["f_auto"])
	}
	// A bad cell is dropped and reported; the row stays.
	rep, err := bases.ImportRows(w.s.App, w.base0(), w.user.Id, func() func() (*bases.ImportRow, error) {
		done := false
		return func() (*bases.ImportRow, error) {
			if done {
				return nil, io.EOF
			}
			done = true
			return &bases.ImportRow{Data: map[string]json.RawMessage{"f_qty": json.RawMessage(`"x"`), "f_name": json.RawMessage(`"kept"`)}}, nil
		}
	}(), nil)
	if err != nil || rep.Rows != 1 || rep.Dropped != 1 || len(rep.Errors) != 1 {
		t.Fatalf("bad cell: %+v %v", rep, err)
	}
}

func TestPackageRoundTripTenThousandRows(t *testing.T) {
	w := newWorld(t)
	page := testutil.CreateItem(t, w.s.App, w.ws, "", "Linked.dpage", types.TypePage)
	w.importRows(10_000)
	w.apply(bases.Op{Op: "set", ID: w.query(bases.QueryRequest{Limit: 1}).Rows[0].ID, Cells: map[string]bases.CellIn{"f_page": cell(page.Id, hlc(5, "aa"))}})
	// One trashed row: it is not part of the package.
	first := w.query(bases.QueryRequest{Limit: 2}).Rows[1]
	w.apply(bases.Op{Op: "delete", ID: first.ID, HLC: hlc(900_000_000_000_000, "aa")})

	rec, _ := w.s.App.FindRecordById("items", w.base.Id)
	var buf bytes.Buffer
	doc := pkg.Document{Type: types.TypeBase, Doc: json.RawMessage(rec.GetString("doc")), ID: w.base.Id}
	if err := basepack.Write(&buf, w.s.App.DB(), doc, nil); err != nil {
		t.Fatal(err)
	}
	zr, err := zip.NewReader(bytes.NewReader(buf.Bytes()), int64(buf.Len()))
	if err != nil {
		t.Fatal(err)
	}
	var entries []string
	for _, f := range zr.File {
		entries = append(entries, f.Name)
	}
	if strings.Join(entries, ",") != "manifest.json,doc.json,rows.ndjson" {
		t.Fatalf("entries = %v", entries)
	}

	p, err := pkg.Read(bytes.NewReader(buf.Bytes()), int64(buf.Len()))
	if err != nil {
		t.Fatalf("read the package: %v", err)
	}
	if p.Type != types.TypeBase || p.Rows == nil {
		t.Fatalf("package = %+v", p)
	}
	copyRec := w.newBase("Restored.dbase", string(p.Doc))
	rep, err := bases.ImportPackage(w.s.App, copyRec.Id, w.user.Id, p, nil)
	if err != nil || rep.Rows != 9_999 {
		t.Fatalf("import: %+v %v", rep, err)
	}

	orig, restored := w.base0(), mustLoad(t, w, copyRec.Id)
	for _, check := range []struct {
		name string
		b    *bases.Base
	}{{"original", orig}, {"restored", restored}} {
		if check.b.RowCount != 9_999 && check.name == "restored" {
			t.Errorf("%s rowCount = %d", check.name, check.b.RowCount)
		}
	}
	// Same rows in the same order with the same cells; ids belong to the original rows, so the restored ones get their own.
	var a, b []bases.Row
	for _, pair := range []struct {
		base *bases.Base
		out  *[]bases.Row
	}{{orig, &a}, {restored, &b}} {
		var cursor []json.RawMessage
		for {
			res, err := bases.Query(w.s.App, pair.base, w.user.Id, bases.QueryRequest{Limit: 500, After: cursor})
			if err != nil {
				t.Fatal(err)
			}
			*pair.out = append(*pair.out, res.Rows...)
			if res.Next == nil {
				break
			}
			cursor = res.Next
		}
	}
	if len(a) != 9_999 || len(b) != 9_999 {
		t.Fatalf("rows %d and %d", len(a), len(b))
	}
	for i := range a {
		if a[i].ID == b[i].ID || a[i].Order != b[i].Order || fmt.Sprint(a[i].Data) != fmt.Sprint(b[i].Data) {
			t.Fatalf("row %d differs:\n%+v\n%+v", i, a[i], b[i])
		}
	}
	var links int
	_ = w.s.App.DB().NewQuery("SELECT COUNT(*) FROM item_links WHERE source = {:s} AND target = {:t}").Bind(dbx.Params{"s": copyRec.Id, "t": page.Id}).Row(&links)
	if links != 1 {
		t.Errorf("the restored base's page links = %d", links)
	}
	var count, rowBytes int64
	_ = w.s.App.DB().NewQuery("SELECT COALESCE(json_extract(meta,'$.rowCount'),0), COALESCE(json_extract(meta,'$.rowBytes'),0) FROM items WHERE id = {:id}").Bind(dbx.Params{"id": copyRec.Id}).Row(&count, &rowBytes)
	var wantBytes int64
	_ = w.s.App.DB().NewQuery("SELECT COALESCE(SUM(bytes),0) FROM base_rows WHERE base = {:b} AND deleted = ''").Bind(dbx.Params{"b": copyRec.Id}).Row(&wantBytes)
	if count != 9_999 || rowBytes != wantBytes {
		t.Errorf("restored counters %d %d (want bytes %d)", count, rowBytes, wantBytes)
	}

	// An id that is free is kept.
	free, err := bases.ImportRows(w.s.App, mustLoad(t, w, copyRec.Id), w.user.Id, func() func() (*bases.ImportRow, error) {
		done := false
		return func() (*bases.ImportRow, error) {
			if done {
				return nil, io.EOF
			}
			done = true
			return &bases.ImportRow{ID: "freeidfreeidfre", Data: map[string]json.RawMessage{"f_name": json.RawMessage(`"free"`)}}, nil
		}
	}(), nil)
	if err != nil || free.Rows != 1 {
		t.Fatal(err)
	}
	if got, err := bases.ByIDs(w.s.App, mustLoad(t, w, copyRec.Id), []string{"freeidfreeidfre"}, false); err != nil || len(got) != 1 {
		t.Errorf("a free id was not kept: %v %v", got, err)
	}
	// The plain JSON form carries rows too.
	jsonDoc := `{"format":"drift/base","version":1,"meta":{},"doc":` + string(p.Doc) + `,"rows":[{"id":"zzzzzzzzzzzzzz1","data":{"f_name":"from json"}}]}`
	jp, err := pkg.Read(strings.NewReader(jsonDoc), int64(len(jsonDoc)))
	if err != nil || jp.Rows == nil {
		t.Fatalf("json base: %v", err)
	}
	// A document that is not a base schema is refused.
	bad := `{"format":"drift/base","version":1,"doc":{"version":2,"fields":{},"views":{}}}`
	if _, err := pkg.Read(strings.NewReader(bad), int64(len(bad))); err == nil {
		t.Error("a base with version 2 was accepted")
	}
	// rows.ndjson in a page package is refused.
	var pageZip bytes.Buffer
	zw := zip.NewWriter(&pageZip)
	for name, body := range map[string]string{"manifest.json": `{"format":"drift/page","version":1}`, "doc.json": `{}`, "rows.ndjson": "{}\n"} {
		f, _ := zw.Create(name)
		_, _ = f.Write([]byte(body))
	}
	_ = zw.Close()
	if _, err := pkg.Read(bytes.NewReader(pageZip.Bytes()), int64(pageZip.Len())); err == nil {
		t.Error("a page package with rows was accepted")
	}
}

func mustLoad(t *testing.T, w *world, id string) *bases.Base {
	t.Helper()
	b, err := bases.LoadBase(w.s.App.DB(), id)
	if err != nil {
		t.Fatal(err)
	}
	return b
}

func TestReplacingARowsPackageClearsTheOldRows(t *testing.T) {
	w := newWorld(t)
	w.importRows(50)
	if err := w.s.App.RunInTransaction(func(tx core.App) error { return bases.ClearRows(tx, w.base.Id) }); err != nil {
		t.Fatal(err)
	}
	if n, b, size := w.meta(); n != 0 || b != 0 || size != int64(len(testDoc)) {
		t.Fatalf("after clear: rows %d bytes %d size %d", n, b, size)
	}
	if c, _ := w.recount(); c != 0 {
		t.Fatalf("%d rows left", c)
	}
}

// The package writer and reader hold one chunk of rows, not the whole base: four times the rows must not cost four
// times the heap.
func TestPackageStreamingStaysFlat(t *testing.T) {
	if testing.Short() {
		t.Skip("memory check")
	}
	w := newWorld(t)
	rec, _ := w.s.App.FindRecordById("items", w.base.Id)
	dir := t.TempDir()

	measure := func(label string) (write, read int64) {
		doc := pkg.Document{Type: types.TypeBase, Doc: json.RawMessage(rec.GetString("doc")), ID: w.base.Id}
		file := filepath.Join(dir, label+".dbase")
		f, err := os.Create(file)
		if err != nil {
			t.Fatal(err)
		}
		write = samplePeak(func() {
			if err := basepack.Write(f, w.s.App.DB(), doc, nil); err != nil {
				t.Fatal(err)
			}
		})
		_ = f.Close()
		rf, _ := os.Open(file)
		defer rf.Close()
		st, _ := rf.Stat()
		p, err := pkg.Read(rf, st.Size())
		if err != nil {
			t.Fatal(err)
		}
		other := w.newBase(label+".dbase", string(p.Doc))
		read = samplePeak(func() {
			if _, err := bases.ImportPackage(w.s.App, other.Id, w.user.Id, p, nil); err != nil {
				t.Fatal(err)
			}
		})
		return
	}

	w.importRows(8_000)
	w8, r8 := measure("small")
	w.importRows(24_000)
	w32, r32 := measure("large")
	t.Logf("peak heap growth with 8k rows: write %d read %d; with 32k rows: write %d read %d", w8, r8, w32, r32)
	if w32 > 2*w8+2<<20 {
		t.Errorf("writing four times the rows took %d bytes of heap against %d", w32, w8)
	}
	if r32 > 2*r8+2<<20 {
		t.Errorf("reading four times the rows took %d bytes of heap against %d", r32, r8)
	}
}

// samplePeak runs fn and returns the largest growth of live heap seen while it ran.
func samplePeak(fn func()) int64 {
	runtime.GC()
	var base runtime.MemStats
	runtime.ReadMemStats(&base)
	var peak atomic.Int64
	stop := make(chan struct{})
	done := make(chan struct{})
	go func() {
		defer close(done)
		var ms runtime.MemStats
		for {
			select {
			case <-stop:
				return
			case <-time.After(5 * time.Millisecond):
				runtime.GC()
				runtime.ReadMemStats(&ms)
				if g := int64(ms.HeapAlloc) - int64(base.HeapAlloc); g > peak.Load() {
					peak.Store(g)
				}
			}
		}
	}()
	fn()
	close(stop)
	<-done
	return peak.Load()
}

func TestQueryOffsetJumpsIntoTheOrder(t *testing.T) {
	w := newWorld(t)
	w.importRows(300)
	all := w.query(bases.QueryRequest{Limit: 300}).Rows
	if len(all) != 300 {
		t.Fatalf("seeded %d rows", len(all))
	}
	jumped := w.query(bases.QueryRequest{Offset: 120, Limit: 50})
	if len(jumped.Rows) != 50 || jumped.Rows[0].ID != all[120].ID || jumped.Rows[49].ID != all[169].ID {
		t.Fatalf("a jump to 120 starts at %s, want %s", jumped.Rows[0].ID, all[120].ID)
	}
	// The window then continues by cursor, with no gap and no repeat.
	more := w.query(bases.QueryRequest{After: jumped.Next, Limit: 10})
	if more.Rows[0].ID != all[170].ID {
		t.Errorf("the page after a jump starts at %s, want %s", more.Rows[0].ID, all[170].ID)
	}
	// Past the end is an empty page; an offset out of range is refused.
	if past := w.query(bases.QueryRequest{Offset: 300, Limit: 10}); len(past.Rows) != 0 || past.Next != nil {
		t.Errorf("past the end: %d rows", len(past.Rows))
	}
	for _, off := range []int{-1, bases.MaxCount + 1} {
		if _, err := bases.Query(w.s.App, w.base0(), w.user.Id, bases.QueryRequest{Offset: off}); err == nil {
			t.Errorf("offset %d accepted", off)
		}
	}
}

func TestQueryPlansUseTheIndexes(t *testing.T) {
	w := newWorld(t)
	w.importRows(6000)
	if _, err := w.s.App.DB().NewQuery("ANALYZE base_rows").Execute(); err != nil {
		t.Fatal(err)
	}
	b := w.base0()
	plan := func(req bases.QueryRequest) string {
		sql, params := bases.PageSQLForTest(w.s.App, b, req)
		return testutil.ExplainPlan(t, w.s.App, sql, params)
	}

	first := plan(bases.QueryRequest{})
	if !strings.Contains(first, "idx_base_rows_order") || strings.Contains(first, "TEMP B-TREE") {
		t.Errorf("the default first page:\n%s", first)
	}
	res := w.query(bases.QueryRequest{Limit: 200})
	jump := plan(bases.QueryRequest{Offset: 5000})
	if !strings.Contains(jump, "idx_base_rows_order") || strings.Contains(jump, "TEMP B-TREE") || strings.Contains(jump, "SCAN base_rows") {
		t.Errorf("a jump to an offset:\n%s", jump)
	}
	next := plan(bases.QueryRequest{After: res.Next})
	if !strings.Contains(next, "idx_base_rows_order") || strings.Contains(next, "SCAN base_rows") {
		t.Errorf("the next page by cursor:\n%s", next)
	}
	filtered := plan(bases.QueryRequest{Filter: &bases.Filter{Field: "f_stat", Op: "is", Value: json.RawMessage(`"o_done"`)}})
	if !strings.Contains(filtered, "idx_base_rows_order") && !strings.Contains(filtered, "idx_base_rows_updated") {
		t.Errorf("a filtered page does not search by base:\n%s", filtered)
	}
	changes := testutil.ExplainPlan(t, w.s.App, "SELECT id FROM base_rows WHERE base = {:b} AND (updated, id) > ({:s}, {:a}) ORDER BY updated, id LIMIT 201", dbx.Params{"b": b.ID, "s": "2026", "a": ""})
	if !strings.Contains(changes, "idx_base_rows_updated") || strings.Contains(changes, "TEMP B-TREE") {
		t.Errorf("the changes window:\n%s", changes)
	}
	children := testutil.ExplainPlan(t, w.s.App, "SELECT id FROM base_rows WHERE base = {:b} AND parentRow != '' AND parentRow = {:p} ORDER BY `order`", dbx.Params{"b": b.ID, "p": "x"})
	if !strings.Contains(children, "idx_base_rows_parent") {
		t.Errorf("children of a row:\n%s", children)
	}
	links := testutil.ExplainPlan(t, w.s.App, "SELECT source FROM base_links WHERE target = {:t} AND field = {:f}", dbx.Params{"t": "x", "f": "f"})
	if !strings.Contains(links, "idx_base_links_target") {
		t.Errorf("reverse links:\n%s", links)
	}
}

// The read path pages by keyset (the one OFFSET is the bound jump of a window's first page, in query.go; the median's
// seek to the middle of one group's index range, in median.go, is not paging) and the write path never counts rows.
func TestSourceRules(t *testing.T) {
	files, err := filepath.Glob("*.go")
	if err != nil {
		t.Fatal(err)
	}
	for _, f := range files {
		if strings.HasSuffix(f, "_test.go") {
			continue
		}
		src, _ := os.ReadFile(f)
		var code []string
		for _, line := range strings.Split(string(src), "\n") {
			if !strings.HasPrefix(strings.TrimSpace(line), "//") {
				code = append(code, line)
			}
		}
		text := strings.Join(code, "\n")
		if f == "query.go" {
			text = strings.ReplaceAll(text, ` OFFSET {:offset}"`, "")
		}
		if f == "median.go" {
			text = strings.ReplaceAll(text, ` OFFSET {:mo}"`, "")
		}
		if strings.Contains(strings.ToUpper(text), " OFFSET ") {
			t.Errorf("%s pages with OFFSET", f)
		}
		switch f {
		case "batch.go", "importrows.go", "rows.go", "package.go", "copy.go":
			if strings.Contains(strings.ToUpper(text), "COUNT(*)") {
				t.Errorf("%s counts rows on the write path", f)
			}
		}
	}
}

func TestOrderKeysAlwaysFindARoom(t *testing.T) {
	rng := rand.New(rand.NewSource(7))
	keys := []string{}
	for i := 0; i < 600; i++ {
		var k string
		pos := 0
		if len(keys) > 0 {
			pos = rng.Intn(len(keys) + 1)
		}
		lo, hi := "", ""
		if pos > 0 {
			lo = keys[pos-1]
		}
		if pos < len(keys) {
			hi = keys[pos]
		}
		k = bases.OrderBetweenForTest(lo, hi)
		if (lo != "" && k <= lo) || (hi != "" && k >= hi) || strings.HasSuffix(k, "0") {
			t.Fatalf("between %q and %q gave %q", lo, hi, k)
		}
		keys = append(keys[:pos], append([]string{k}, keys[pos:]...)...)
	}
	// Appends grow keys slowly.
	k := ""
	for i := 0; i < 5000; i++ {
		k = bases.OrderAfterForTest(k)
	}
	if len(k) > 6 {
		t.Errorf("5000 appends gave a key of %d characters", len(k))
	}
	series := bases.OrderSeriesForTest("Vk", 100_000)
	for i := 1; i < len(series); i++ {
		if series[i] <= series[i-1] {
			t.Fatalf("series is not increasing at %d", i)
		}
	}
	if series[0] <= "Vk" || len(series[99_999]) > 9 {
		t.Errorf("series starts at %q and ends at %q", series[0], series[99_999])
	}
}
