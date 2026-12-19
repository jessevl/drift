// @file rowsearch_test.go
// @description Tests of the row search box: substrings of three or more characters are served by the trigram index (base_rows_fts), shorter ones by the scan, and the index follows edits, deletes and quotes in the text.
package bases_test

import (
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/bases"
	"drift/internal/testutil"
)

func TestRowSearchFollowsTheRows(t *testing.T) {
	w := newWorld(t)
	w.seed()
	search := func(text string) string { return names(w.query(bases.QueryRequest{Search: text}).Rows) }

	if got := search("rry"); got != "Cherry" {
		t.Errorf("a substring in the middle of a word: %q", got)
	}
	if got := search("an"); got != "banana" {
		t.Errorf("two characters use the scan: %q", got)
	}
	if got := search("z"); got != "" {
		t.Errorf("one character uses the scan: %q", got)
	}
	if got := search("a"); !strings.Contains(got, "banana") {
		t.Errorf("one character uses the scan: %q", got)
	}
	if got := search(`ban"ana`); got != "" {
		t.Errorf("a quote in the text is text, not syntax: %q", got)
	}

	// An edit moves the row between searches; a delete removes it.
	w.apply(bases.Op{Op: "set", ID: "aaaaaaaaaaaaaa3", Cells: map[string]bases.CellIn{"f_name": cell("Kumquat", hlc(5, "aa"))}})
	if got := search("rry"); got != "" {
		t.Errorf("the old text is still found: %q", got)
	}
	if got := search("kumq"); got != "Kumquat" {
		t.Errorf("the new text is not found: %q", got)
	}
	w.apply(bases.Op{Op: "delete", ID: "aaaaaaaaaaaaaa3"})
	if got := search("kumq"); got != "" {
		t.Errorf("a deleted row is found: %q", got)
	}
}

func TestRowSearchUsesTheTrigramIndex(t *testing.T) {
	w := newWorld(t)
	w.seed()
	plan := testutil.ExplainPlan(t, w.s.App, "SELECT r.id FROM base_rows r WHERE r.base = {:b} AND r.deleted = '' AND r.rowid IN (SELECT rowid FROM base_rows_fts WHERE base_rows_fts MATCH {:q})",
		dbx.Params{"b": w.base.Id, "q": `"erry"`})
	if !strings.Contains(plan, "base_rows_fts") || !strings.Contains(plan, "VIRTUAL TABLE INDEX") {
		t.Errorf("the search does not read the trigram index:\n%s", plan)
	}
}

// The search matches the base id as an FTS column, so rows of other bases never leave the index, and the result is the
// same as with a scan.
func TestRowSearchIsScopedToTheBase(t *testing.T) {
	w := newWorld(t)
	w.seed()
	main := w.base
	w.base = w.newBase("Other.dbase", testDoc)
	for _, name := range []string{"Cherry", "Strawberry"} { // the same text in another base
		w.apply(bases.Op{Op: "create", Cells: map[string]bases.CellIn{"f_name": cell(name, hlc(1, "aa"))}})
	}
	w.base = main
	if got := names(w.query(bases.QueryRequest{Search: "rry"}).Rows); got != "Cherry" {
		t.Errorf("search = %q", got)
	}
	sql, params := bases.PageSQLForTest(w.s.App, w.base0(), bases.QueryRequest{Search: "rry"})
	if !strings.Contains(sql, "base_rows_fts MATCH") {
		t.Fatalf("no FTS match in %s", sql)
	}
	var match string
	for _, v := range params {
		if s, ok := v.(string); ok && strings.HasPrefix(s, "base : ") {
			match = s
		}
	}
	var n int
	if err := w.s.App.DB().NewQuery("SELECT COUNT(*) FROM base_rows_fts WHERE base_rows_fts MATCH {:q}").Bind(dbx.Params{"q": match}).Row(&n); err != nil || n != 1 {
		t.Errorf("the FTS match %q finds %d rows (%v), want this base's one", match, n, err)
	}
}

// Appending a row reads the last order key with one seek of idx_base_rows_order.
func TestLastOrderIsASeek(t *testing.T) {
	w := newWorld(t)
	plan := testutil.ExplainPlan(t, w.s.App, bases.LastOrderSQLForTest, dbx.Params{"b": w.base.Id})
	if !strings.Contains(plan, "idx_base_rows_order") || strings.Contains(plan, "SCAN") {
		t.Errorf("the last order key is not a seek:\n%s", plan)
	}
}
