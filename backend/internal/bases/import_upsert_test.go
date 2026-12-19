// @file import_upsert_test.go
// @description Tests of the import endpoint's update mode (matching on a key, dry runs, duplicates, read-only and unknown fields, kept text), the record of imports ("Recent imports"), and an undo that restores what an update replaced.
package bases_test

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/bases"
	"drift/internal/testutil"
)

func testRequest(method, url, token, body string) testutil.Request {
	return testutil.Request{Method: method, URL: url, Token: token, Body: body}
}

type importReply struct {
	Rows       int64    `json:"rows"`
	Updated    int64    `json:"updated"`
	Unchanged  int64    `json:"unchanged"`
	Duplicates int64    `json:"duplicates"`
	Dropped    int64    `json:"dropped"`
	Errors     []string `json:"errors"`
	IDs        []string `json:"ids"`
}

func (w *world) sendImport(query, token, body string) (int, importReply) {
	w.t.Helper()
	code, raw := w.postRaw("/api/bases/"+w.base.Id+"/import?"+query, token, body)
	var out importReply
	if code == http.StatusOK {
		if err := json.Unmarshal([]byte(raw), &out); err != nil {
			w.t.Fatalf("reply %s: %v", raw, err)
		}
	}
	return code, out
}

func (w *world) qty(id string) string {
	return string(w.row(id).Data["f_qty"])
}

const upsertRows = `{"data":{"f_name":"Apple","f_qty":7}}
{"data":{"f_name":"banana","f_qty":3}}
{"data":{"f_name":"Zed","f_qty":1}}
{"data":{"f_name":"Zed","f_qty":2}}
`

func TestImportUpdatesRowsThatMatchTheKey(t *testing.T) {
	w := newWorld(t)
	w.seed()
	// A dry run counts and writes nothing.
	code, dry := w.sendImport("batch=upsertaaa1&mode=upsert&key=f_name&dryRun=1&final=1", w.member, upsertRows)
	if code != http.StatusOK || dry.Rows != 1 || dry.Updated != 1 || dry.Unchanged != 1 || dry.Duplicates != 1 {
		t.Fatalf("dry run: %d %+v", code, dry)
	}
	// A field the import is about to add counts as a change in the dry run.
	if code, dry := w.sendImport("batch=upsertaaa1&mode=upsert&key=f_name&dryRun=1", w.member, `{"data":{"f_name":"banana","f_qty":3,"f_later":"x"}}`+"\n"); code != http.StatusOK || dry.Updated != 1 {
		t.Fatalf("dry run with a new field: %d %+v", code, dry)
	}
	if count, _, _ := w.meta(); count != 5 || w.qty("aaaaaaaaaaaaaa1") != "5" {
		t.Fatalf("a dry run wrote: count %d, Apple %s", count, w.qty("aaaaaaaaaaaaaa1"))
	}

	code, rep := w.sendImport("batch=upsertaaa1&mode=upsert&key=f_name&final=1&ids=1", w.member, upsertRows)
	if code != http.StatusOK || rep.Rows != 1 || rep.Updated != 1 || rep.Unchanged != 1 || rep.Duplicates != 1 || len(rep.IDs) != 3 {
		t.Fatalf("upsert: %d %+v", code, rep)
	}
	if w.qty("aaaaaaaaaaaaaa1") != "7" || rep.IDs[0] != "aaaaaaaaaaaaaa1" {
		t.Fatalf("Apple not updated: %s, ids %v", w.qty("aaaaaaaaaaaaaa1"), rep.IDs)
	}
	if count, _, _ := w.meta(); count != 6 {
		t.Fatalf("row count = %d, want 6", count)
	}
	// The last Zed of the file wins.
	if got := string(w.row(rep.IDs[2]).Data["f_qty"]); got != "2" {
		t.Fatalf("Zed qty = %s, want 2", got)
	}
	// The update is in the row's history, like any edit.
	if events, _ := bases.History(w.s.App, w.base.Id, "aaaaaaaaaaaaaa1", 10); len(events) == 0 {
		t.Fatal("the update left no history")
	}

	// Undo trashes the added row and puts Apple's quantity back.
	code, body := w.postRaw("/api/bases/"+w.base.Id+"/import/undo?batch=upsertaaa1", w.member, "")
	if code != http.StatusOK || !strings.Contains(body, `"undone":1`) || !strings.Contains(body, `"restored":1`) {
		t.Fatalf("undo: %d %s", code, body)
	}
	if w.qty("aaaaaaaaaaaaaa1") != "5" {
		t.Fatalf("Apple not restored: %s", w.qty("aaaaaaaaaaaaaa1"))
	}
	if count, _, _ := w.meta(); count != 5 {
		t.Fatalf("row count after undo = %d", count)
	}
}

func TestUndoKeepsALaterEditOfAnUpdatedCell(t *testing.T) {
	w := newWorld(t)
	w.seed()
	if code, rep := w.sendImport("batch=upsertbbb1&mode=upsert&key=f_name&final=1", w.member, `{"data":{"f_name":"Apple","f_qty":7}}`+"\n"); code != http.StatusOK || rep.Updated != 1 {
		t.Fatalf("upsert: %d %+v", code, rep)
	}
	w.apply(bases.Op{Op: "set", ID: "aaaaaaaaaaaaaa1", Cells: map[string]bases.CellIn{"f_qty": cell(8, hlc(99_999_999_999_999, "zz"))}})
	if code, body := w.postRaw("/api/bases/"+w.base.Id+"/import/undo?batch=upsertbbb1", w.member, ""); code != http.StatusOK || !strings.Contains(body, `"restored":0`) {
		t.Fatalf("undo: %d %s", code, body)
	}
	if w.qty("aaaaaaaaaaaaaa1") != "8" {
		t.Fatalf("the later edit was undone: %s", w.qty("aaaaaaaaaaaaaa1"))
	}
}

func TestImportRefusesUnknownAndReadOnlyCellsAndKeepsText(t *testing.T) {
	w := newWorld(t)
	doc := strings.Replace(testDoc, `"f_qty":{"id":"f_qty","name":"Qty","type":"number"}`, `"f_qty":{"id":"f_qty","name":"Qty","type":"number","readOnly":true}`, 1)
	w.base = w.newBase("Locked.dbase", doc)
	code, rep := w.sendImport("batch=strictaaa1&final=1&ids=1", w.member, `{"data":{"f_name":"A","f_qty":3,"f_nope":"x","~f_due":"next week","~f_gone":"x"}}`+"\n")
	if code != http.StatusOK || rep.Rows != 1 || rep.Dropped != 3 {
		t.Fatalf("import: %d %+v", code, rep)
	}
	joined := strings.Join(rep.Errors, "|")
	if !strings.Contains(joined, "unknown field f_nope") || !strings.Contains(joined, bases.ErrReadOnlyField) {
		t.Fatalf("errors = %v", rep.Errors)
	}
	row := w.row(rep.IDs[0])
	if string(row.Data["~f_due"]) != `"next week"` || row.Data["f_qty"] != nil || row.Data["f_nope"] != nil {
		t.Fatalf("row data = %v", row.Data)
	}
	// An update clears the kept text when the value fits, and refuses the read-only cell again.
	code, rep = w.sendImport("batch=strictaaa2&mode=upsert&key=f_name&final=1", w.member, `{"data":{"f_name":"A","f_due":"2026-03-01","f_qty":9}}`+"\n")
	if code != http.StatusOK || rep.Updated != 1 || rep.Dropped != 1 {
		t.Fatalf("upsert: %d %+v", code, rep)
	}
	row = w.row(row.ID)
	if _, kept := row.Data["~f_due"]; kept || string(row.Data["f_due"]) != `"2026-03-01"` || row.Data["f_qty"] != nil {
		t.Fatalf("row data after update = %v", row.Data)
	}
}

func TestImportKeyAndAccess(t *testing.T) {
	w := newWorld(t)
	for _, q := range []string{"mode=upsert&key=f_tags", "mode=upsert&key=f_nope", "mode=upsert", "mode=replace"} {
		if code, _ := w.sendImport("batch=keysaaaa1&"+q, w.member, ndjson(1, 0)); code != http.StatusBadRequest {
			t.Errorf("%s: %d, want 400", q, code)
		}
	}
	if code, _ := w.sendImport("batch=keysaaaa1&mode=upsert&key=f_name", w.other, ndjson(1, 0)); code != http.StatusForbidden {
		t.Errorf("outsider upsert: %d", code)
	}
	if code, _ := w.get("/api/bases/"+w.base.Id+"/imports", w.other); code != http.StatusForbidden {
		t.Errorf("outsider listing: %d", code)
	}
	rec := w.s.Do(testRequest("PUT", "/api/bases/"+w.base.Id+"/imports/keysaaaa1", w.other, `{"name":"x"}`))
	if rec.Code != http.StatusForbidden {
		t.Errorf("outsider describe: %d", rec.Code)
	}
}

func TestRecentImportsListAndUndoHandsBackTheSchemaChanges(t *testing.T) {
	w := newWorld(t)
	w.seed()
	rec := w.s.Do(testRequest("PUT", "/api/bases/"+w.base.Id+"/imports/recentaa1", w.member, `{"name":"clients.xlsx","added":{"fields":["f_new"]},"createdBase":true}`))
	if rec.Code != http.StatusNoContent {
		t.Fatalf("describe: %d %s", rec.Code, rec.Body.String())
	}
	if code, _ := w.sendImport("batch=recentaa1&final=1", w.member, ndjson(3, 0)); code != http.StatusOK {
		t.Fatalf("import: %d", code)
	}
	// An import from before the record: rows tagged with a batch and nothing else.
	if _, err := w.s.App.DB().NewQuery("UPDATE base_rows SET batch = 'legacyaa1' WHERE id = 'aaaaaaaaaaaaaa5'").Execute(); err != nil {
		t.Fatal(err)
	}
	code, body := w.get("/api/bases/"+w.base.Id+"/imports", w.member)
	var list struct {
		Imports []bases.ImportRecord `json:"imports"`
	}
	if code != http.StatusOK || json.Unmarshal([]byte(body), &list) != nil || len(list.Imports) != 2 {
		t.Fatalf("list: %d %s", code, body)
	}
	byBatch := map[string]bases.ImportRecord{}
	for _, r := range list.Imports {
		byBatch[r.Batch] = r
	}
	if r := byBatch["recentaa1"]; r.Name != "clients.xlsx" || r.Rows != 3 || !r.CreatedBase || r.Actor != w.user.Id {
		t.Fatalf("record = %+v", r)
	}
	if r := byBatch["legacyaa1"]; r.Rows != 1 {
		t.Fatalf("legacy record = %+v", r)
	}
	code, body = w.postRaw("/api/bases/"+w.base.Id+"/import/undo?batch=recentaa1", w.member, "")
	if code != http.StatusOK || !strings.Contains(body, `"added":{"fields":["f_new"]}`) || !strings.Contains(body, `"createdBase":true`) {
		t.Fatalf("undo: %d %s", code, body)
	}
	var undone string
	if err := w.s.App.DB().NewQuery("SELECT undone FROM base_imports WHERE base = {:b} AND batch = 'recentaa1'").Bind(dbx.Params{"b": w.base.Id}).Row(&undone); err != nil || undone == "" {
		t.Fatalf("not marked undone: %q %v", undone, err)
	}
}
