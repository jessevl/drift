// @file transfer_test.go
// @description Tests of import (batches, undo, counters), export (CSV, TSV, JSON, views, formula-looking cells), row history and its retention, and "Create page" for a row.
package bases_test

import (
	"encoding/json"
	"fmt"
	"net/http"
	"runtime"
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/bases"
	"drift/internal/testutil"
	"drift/internal/types"
)

func (w *world) get(path, token string) (int, string) {
	w.t.Helper()
	rec := w.s.Do(testutil.Request{Method: "GET", URL: path, Token: token})
	return rec.Code, rec.Body.String()
}

func (w *world) postRaw(path, token, body string) (int, string) {
	w.t.Helper()
	rec := w.s.Do(testutil.Request{Method: "POST", URL: path, Token: token, Body: body})
	return rec.Code, rec.Body.String()
}

func ndjson(n int, from int) string {
	var sb strings.Builder
	for i := 0; i < n; i++ {
		fmt.Fprintf(&sb, `{"data":{"f_name":"Row %d","f_qty":%d,"f_stat":"o_todo"}}`+"\n", from+i, from+i)
	}
	return sb.String()
}

func TestImportBatchesAndUndo(t *testing.T) {
	w := newWorld(t)
	w.seed()
	code, body := w.postRaw("/api/bases/"+w.base.Id+"/import?batch=abcdefgh1", w.member, ndjson(1200, 0))
	if code != http.StatusOK {
		t.Fatalf("import: %d %s", code, body)
	}
	code, body = w.postRaw("/api/bases/"+w.base.Id+"/import?batch=abcdefgh1&final=1", w.member, ndjson(300, 1200))
	if code != http.StatusOK {
		t.Fatalf("final import: %d %s", code, body)
	}
	if count, _, _ := w.meta(); count != 5+1500 {
		t.Fatalf("row count after import = %d", count)
	}
	// Undo trashes exactly the imported rows and puts the counters back.
	_, before := w.rowBytes()
	code, body = w.postRaw("/api/bases/"+w.base.Id+"/import/undo?batch=abcdefgh1", w.member, "")
	if code != http.StatusOK || !strings.Contains(body, `"undone":1500`) {
		t.Fatalf("undo: %d %s", code, body)
	}
	count, _, _ := w.meta()
	if count != 5 {
		t.Fatalf("row count after undo = %d, want 5", count)
	}
	if _, after := w.rowBytes(); after >= before {
		t.Fatalf("bytes should drop: %d -> %d", before, after)
	}
	// A second undo finds nothing.
	_, body = w.postRaw("/api/bases/"+w.base.Id+"/import/undo?batch=abcdefgh1", w.member, "")
	if !strings.Contains(body, `"undone":0`) {
		t.Fatalf("second undo: %s", body)
	}
}

func (w *world) rowBytes() (int64, int64) {
	_, b, _ := w.meta()
	return 0, b
}

func TestImportRejectsBadBatchAndOutsiders(t *testing.T) {
	w := newWorld(t)
	if code, _ := w.postRaw("/api/bases/"+w.base.Id+"/import?batch=X", w.member, ndjson(1, 0)); code != http.StatusBadRequest {
		t.Fatalf("bad batch id: %d", code)
	}
	if code, _ := w.postRaw("/api/bases/"+w.base.Id+"/import?batch=abcdefgh1", w.other, ndjson(1, 0)); code < 400 {
		t.Fatalf("outsider imported: %d", code)
	}
	if code, _ := w.postRaw("/api/bases/"+w.base.Id+"/import?batch=abcdefgh1", w.member, "{not json"); code != http.StatusBadRequest {
		t.Fatalf("bad ndjson: %d", code)
	}
	if code, _ := w.postRaw("/api/bases/"+w.base.Id+"/import?batch=abcdefgh1", w.member, ndjson(bases.MaxImportRows+1, 0)); code != http.StatusBadRequest {
		t.Fatalf("too many rows per request: %d", code)
	}
}

func TestExportFormats(t *testing.T) {
	w := newWorld(t)
	w.seed()
	w.apply(bases.Op{Op: "create", ID: "aaaaaaaaaaaaaa6", Cells: map[string]bases.CellIn{"f_name": cell("=SUM(A1)", hlc(1, "aa")), "f_qty": cell(-4, hlc(1, "aa"))}})

	code, csv := w.get("/api/bases/"+w.base.Id+"/export?format=csv", w.member)
	if code != http.StatusOK {
		t.Fatalf("csv: %d %s", code, csv)
	}
	if !strings.HasPrefix(csv, "\ufeff") {
		t.Fatalf("csv has no byte order mark, so Excel would not read it as UTF-8")
	}
	lines := strings.Split(strings.TrimSpace(strings.TrimPrefix(csv, "\ufeff")), "\n")
	if len(lines) != 7 || !strings.HasPrefix(lines[0], "Name,Qty,Status,Tags,Done,Due,Link,Page,Files,No.") {
		t.Fatalf("csv shape: %d lines, header %q", len(lines), lines[0])
	}
	if !strings.Contains(csv, "Apple,5,To do,Alpha,false,2026-03-01") {
		t.Fatalf("display values missing:\n%s", csv)
	}
	if !strings.Contains(csv, "'=SUM(A1),-4") {
		t.Fatalf("formula-looking text should be guarded and negatives kept:\n%s", csv)
	}

	_, raw := w.get("/api/bases/"+w.base.Id+"/export?format=tsv&values=raw", w.member)
	if !strings.Contains(raw, "Apple\t5\to_todo\tt_a") {
		t.Fatalf("raw tsv:\n%s", raw)
	}

	code, js := w.get("/api/bases/"+w.base.Id+"/export?format=json", w.member)
	var objs []map[string]any
	if code != http.StatusOK || json.Unmarshal([]byte(js), &objs) != nil || len(objs) != 6 {
		t.Fatalf("json: %d %s", code, js)
	}
	if objs[0]["Name"] != "Apple" || objs[0]["Qty"] != float64(5) || objs[0]["Status"] != "To do" || objs[0]["Done"] != false {
		t.Fatalf("json row: %v", objs[0])
	}

	// A view exports its sort (Qty descending) and hides nothing here.
	_, sorted := w.get("/api/bases/"+w.base.Id+"/export?format=csv&view=v_grid", w.member)
	if !strings.HasPrefix(strings.Split(sorted, "\n")[1], "Elder,9") {
		t.Fatalf("view order:\n%s", sorted)
	}
	// The browser's download UI posts a form with the token in the body.
	form := w.s.Do(testutil.Request{Method: "POST", URL: "/api/bases/" + w.base.Id + "/export", ContentType: "application/x-www-form-urlencoded", Body: "format=csv&token=" + w.member})
	if form.Code != http.StatusOK || !strings.HasPrefix(form.Body.String(), "\ufeffName,Qty") || !strings.Contains(form.Header().Get("Content-Disposition"), "Budget.csv") {
		t.Fatalf("form export: %d %q %q", form.Code, form.Body.String(), form.Header().Get("Content-Disposition"))
	}
	if code, _ := w.get("/api/bases/"+w.base.Id+"/export?format=xlsx", w.member); code != http.StatusBadRequest {
		t.Fatalf("xlsx is built in the browser: %d", code)
	}
	if code, _ := w.get("/api/bases/"+w.base.Id+"/export?format=csv&view=nope", w.member); code != http.StatusBadRequest {
		t.Fatalf("unknown view: %d", code)
	}
	if code, _ := w.get("/api/bases/"+w.base.Id+"/export?format=csv", w.other); code < 400 {
		t.Fatalf("outsider exported: %d", code)
	}
}

func TestExportStreamsLargeBases(t *testing.T) {
	w := newWorld(t)
	for i := 0; i < 3; i++ {
		if code, body := w.postRaw("/api/bases/"+w.base.Id+"/import?batch=abcdefgh2&final=1", w.member, ndjson(4000, i*4000)); code != http.StatusOK {
			t.Fatalf("import: %d %s", code, body)
		}
	}
	_, csv := w.get("/api/bases/"+w.base.Id+"/export?format=csv", w.member)
	if n := strings.Count(csv, "\n"); n != 12001 {
		t.Fatalf("exported %d lines, want 12001", n)
	}
}

func TestRowHistory(t *testing.T) {
	w := newWorld(t)
	w.apply(bases.Op{Op: "create", ID: "aaaaaaaaaaaaaa1", Cells: map[string]bases.CellIn{"f_name": cell("one", hlc(10, "aa"))}})
	w.apply(bases.Op{Op: "set", ID: "aaaaaaaaaaaaaa1", Cells: map[string]bases.CellIn{"f_name": cell("two", hlc(20, "aa")), "f_qty": cell(3, hlc(20, "aa"))}})
	code, body := w.get("/api/bases/"+w.base.Id+"/rows/aaaaaaaaaaaaaa1/history", w.member)
	if code != http.StatusOK {
		t.Fatalf("history: %d %s", code, body)
	}
	var res struct {
		Events []bases.HistoryEvent `json:"events"`
	}
	if err := json.Unmarshal([]byte(body), &res); err != nil || len(res.Events) != 2 {
		t.Fatalf("events: %v %s", err, body)
	}
	byField := map[string]bases.HistoryEvent{}
	for _, e := range res.Events {
		byField[e.Field] = e
	}
	if string(byField["f_name"].Before) != `"one"` || string(byField["f_name"].After) != `"two"` || byField["f_name"].Actor != w.user.Id {
		t.Fatalf("name event: %+v", byField["f_name"])
	}
	if code, _ := w.get("/api/bases/"+w.base.Id+"/rows/aaaaaaaaaaaaaa1/history", w.other); code < 400 {
		t.Fatalf("outsider read history: %d", code)
	}

	// Retention: events older than the cutoff go, newer ones stay.
	if _, err := w.s.App.DB().NewQuery("UPDATE base_row_events SET created = '2020-01-01 00:00:00.000Z' WHERE field = 'f_qty'").Execute(); err != nil {
		t.Fatal(err)
	}
	n, err := bases.PurgeOldEvents(w.s.App, "2021-01-01 00:00:00.000Z")
	if err != nil || n != 1 {
		t.Fatalf("purge: %d %v", n, err)
	}
	events, _ := bases.History(w.s.App, w.base.Id, "aaaaaaaaaaaaaa1", 50)
	if len(events) != 1 {
		t.Fatalf("events left: %d", len(events))
	}
}

func TestCreatePageForRow(t *testing.T) {
	w := newWorld(t)
	w.apply(bases.Op{Op: "create", ID: "aaaaaaaaaaaaaa1", Cells: map[string]bases.CellIn{"f_name": cell("Launch plan", hlc(10, "aa"))}})
	code, body := w.postRaw("/api/bases/"+w.base.Id+"/rows/aaaaaaaaaaaaaa1/page", w.member, `{"field":"f_page"}`)
	if code != http.StatusOK {
		t.Fatalf("create page: %d %s", code, body)
	}
	var res struct {
		Page bases.CreatedPage `json:"page"`
	}
	if err := json.Unmarshal([]byte(body), &res); err != nil || res.Page.Name != "Launch plan.dpage" {
		t.Fatalf("page: %v %s", err, body)
	}
	var typ, parent, doc string
	if err := w.s.App.DB().NewQuery("SELECT type, parent, doc FROM items WHERE id = {:id}").Bind(dbx.Params{"id": res.Page.ID}).Row(&typ, &parent, &doc); err != nil {
		t.Fatal(err)
	}
	if typ != "page" || !strings.Contains(doc, `"linkedId":"`+w.base.Id+`"`) || !strings.Contains(doc, "Row: Budget / Launch plan") {
		t.Fatalf("page item: %s %q", typ, doc)
	}
	// The page links to the base, so the base shows in the page's links; linking the cell then makes the base link to the page.
	var n int
	_ = w.s.App.DB().NewQuery("SELECT COUNT(*) FROM item_links WHERE source = {:p} AND target = {:b}").Bind(dbx.Params{"p": res.Page.ID, "b": w.base.Id}).Row(&n)
	if n != 1 {
		t.Fatalf("page -> base link missing")
	}
	w.apply(bases.Op{Op: "set", ID: "aaaaaaaaaaaaaa1", Cells: map[string]bases.CellIn{"f_page": cell(res.Page.ID, hlc(30, "aa"))}})
	_ = w.s.App.DB().NewQuery("SELECT COUNT(*) FROM item_links WHERE source = {:b} AND target = {:p}").Bind(dbx.Params{"p": res.Page.ID, "b": w.base.Id}).Row(&n)
	if n != 1 {
		t.Fatalf("base -> page link missing (backlink of the page)")
	}

	// A second page for the same title gets the usual suffix; a non-page field is refused; an outsider is refused.
	_, body = w.postRaw("/api/bases/"+w.base.Id+"/rows/aaaaaaaaaaaaaa1/page", w.member, `{"field":"f_page"}`)
	if !strings.Contains(body, "Launch plan (2).dpage") {
		t.Fatalf("suffix: %s", body)
	}
	if code, _ := w.postRaw("/api/bases/"+w.base.Id+"/rows/aaaaaaaaaaaaaa1/page", w.member, `{"field":"f_name"}`); code != http.StatusBadRequest {
		t.Fatalf("non-page field: %d", code)
	}
	if code, _ := w.postRaw("/api/bases/"+w.base.Id+"/rows/aaaaaaaaaaaaaa1/page", w.other, `{"field":"f_page"}`); code < 400 {
		t.Fatalf("outsider created a page: %d", code)
	}
	if code, _ := w.postRaw("/api/bases/"+w.base.Id+"/rows/bbbbbbbbbbbbbb1/page", w.member, `{"field":"f_page"}`); code != http.StatusNotFound {
		t.Fatalf("missing row: %d", code)
	}
}

func TestCreatePageUsesTheFieldsFolderAndTemplate(t *testing.T) {
	w := newWorld(t)
	col, err := w.s.App.FindCollectionByNameOrId("items")
	if err != nil {
		t.Fatal(err)
	}
	mk := func(name, typ, doc string) string {
		rec := core.NewRecord(col)
		rec.Set("workspace", w.ws.Id)
		rec.Set("name", name)
		rec.Set("type", typ)
		rec.Set("createdBy", w.user.Id)
		if doc != "" {
			rec.Set("doc", doc)
		}
		if err := w.s.App.Save(rec); err != nil {
			t.Fatal(err)
		}
		return rec.Id
	}
	folder := mk("Briefs", types.TypeFolder, "")
	template := mk("Template.dpage", types.TypePage, `{"t1":{"id":"t1","type":"Paragraph","value":[{"id":"t1-e","type":"paragraph","children":[{"text":"Agenda"}],"props":{"nodeType":"block"}}],"meta":{"order":0,"depth":0}}}`)
	doc := strings.Replace(testDoc, `"f_page":{"id":"f_page","name":"Page","type":"page"}`, `"f_page":{"id":"f_page","name":"Page","type":"page","config":{"folder":"`+folder+`","template":"`+template+`"}}`, 1)
	if _, err := w.s.App.DB().NewQuery("UPDATE items SET doc = {:d} WHERE id = {:id}").Bind(dbx.Params{"d": doc, "id": w.base.Id}).Execute(); err != nil {
		t.Fatal(err)
	}
	w.apply(bases.Op{Op: "create", ID: "aaaaaaaaaaaaaa1", Cells: map[string]bases.CellIn{"f_name": cell("Kickoff", hlc(10, "aa"))}})
	code, body := w.postRaw("/api/bases/"+w.base.Id+"/rows/aaaaaaaaaaaaaa1/page", w.member, `{"field":"f_page"}`)
	if code != http.StatusOK {
		t.Fatalf("create page: %d %s", code, body)
	}
	var res struct {
		Page bases.CreatedPage `json:"page"`
	}
	_ = json.Unmarshal([]byte(body), &res)
	var parent, pdoc string
	if err := w.s.App.DB().NewQuery("SELECT parent, doc FROM items WHERE id = {:id}").Bind(dbx.Params{"id": res.Page.ID}).Row(&parent, &pdoc); err != nil {
		t.Fatal(err)
	}
	if parent != folder {
		t.Fatalf("the page should go in the configured folder, got %q", parent)
	}
	var blocks map[string]struct {
		Meta struct {
			Order float64 `json:"order"`
		} `json:"meta"`
	}
	if err := json.Unmarshal([]byte(pdoc), &blocks); err != nil || len(blocks) != 2 {
		t.Fatalf("the page should hold the back link and the template's block: %v %s", err, pdoc)
	}
	if blocks["t1"].Meta.Order != 1 || !strings.Contains(pdoc, "Agenda") {
		t.Fatalf("the template's block should follow the link: %s", pdoc)
	}
}

// peakWriter counts bytes and samples the heap as the export streams, to show that rows are not collected first.
type peakWriter struct {
	n    int64
	next int64
	peak uint64
}

func (p *peakWriter) Write(b []byte) (int, error) {
	p.n += int64(len(b))
	if p.n >= p.next {
		p.next = p.n + 1<<20
		var m runtime.MemStats
		runtime.ReadMemStats(&m)
		if m.HeapAlloc > p.peak {
			p.peak = m.HeapAlloc
		}
	}
	return len(b), nil
}

func TestExportOf100kRowsStreams(t *testing.T) {
	if testing.Short() {
		t.Skip("100k rows")
	}
	w := newWorld(t)
	w.importRows(100_000)
	for _, format := range []string{bases.FormatCSV, bases.FormatJSON} {
		runtime.GC()
		var before runtime.MemStats
		runtime.ReadMemStats(&before)
		pw := &peakWriter{}
		if err := bases.ExportRows(w.s.App, w.base0(), w.user.Id, bases.ExportOptions{Format: format}, pw); err != nil {
			t.Fatal(err)
		}
		if pw.n < 8<<20 {
			t.Fatalf("%s export wrote only %d bytes", format, pw.n)
		}
		// The file is megabytes; holding every row would take several times that. A streaming export stays near one page of rows.
		growth := int64(pw.peak) - int64(before.HeapAlloc)
		if growth > 40<<20 {
			t.Fatalf("%s export of %d bytes grew the heap by %d MB: rows are being collected", format, pw.n, growth>>20)
		}
		t.Logf("%s: %d MB written, heap grew %d MB", format, pw.n>>20, growth>>20)
	}
}
