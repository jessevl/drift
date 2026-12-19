// @file rank_test.go
// @description Tests the ordering of name matches: exact, word start, length, recency, and the limit.
package search

import "testing"

func TestRankNamesOrdersExactWordStartShorterNewer(t *testing.T) {
	rows := []ItemResult{
		{ID: "a", Name: "Reinvoice backlog.dpage", Updated: "2026-01-03"},
		{ID: "b", Name: "Old invoice scans", Updated: "2026-01-01"},
		{ID: "c", Name: "Invoice.dpage", Updated: "2026-01-01"},
		{ID: "d", Name: "Invoices", Updated: "2026-01-01"},
		{ID: "e", Name: "Invoices", Updated: "2026-01-05"},
	}
	got := rankNames(rows, "INVOICE", 10)
	want := []string{"c", "e", "d", "b", "a"}
	for i, id := range want {
		if got[i].ID != id {
			t.Fatalf("order = %v, want %v", ids(got), want)
		}
	}
	if got := rankNames(rows, "invoice", 2); len(got) != 2 || got[0].ID != "c" {
		t.Errorf("limit: %v", ids(got))
	}
}

func TestRankNamesKeepsRepeatedFolderNamesBehindFiles(t *testing.T) {
	rows := []ItemResult{
		{ID: "f1", Name: "Invoices", Type: "folder", Updated: "2026-01-05"},
		{ID: "f2", Name: "Invoices", Type: "folder", Updated: "2026-01-04"},
		{ID: "f3", Name: "Invoices", Type: "folder", Updated: "2026-01-03"},
		{ID: "p1", Name: "Invoice March.pdf", Type: "file", Updated: "2026-01-01"},
		{ID: "p2", Name: "Invoice April.pdf", Type: "file", Updated: "2026-01-02"},
	}
	got := rankNames(rows, "invoice", 10)
	want := []string{"f1", "p2", "p1", "f2", "f3"}
	for i, id := range want {
		if got[i].ID != id {
			t.Fatalf("order = %v, want %v", ids(got), want)
		}
	}
}

func TestStartsAWord(t *testing.T) {
	for _, c := range []struct {
		name, q string
		want    bool
	}{
		{"invoice", "inv", true}, {"old invoice", "inv", true}, {"2026-invoice", "inv", true}, {"reinvoice", "inv", false},
		{"reinvoice invoice", "inv", true}, {"anything", "", false},
	} {
		if got := startsAWord(c.name, c.q); got != c.want {
			t.Errorf("startsAWord(%q, %q) = %v", c.name, c.q, got)
		}
	}
}

func ids(rows []ItemResult) []string {
	out := make([]string, len(rows))
	for i, r := range rows {
		out[i] = r.ID
	}
	return out
}
