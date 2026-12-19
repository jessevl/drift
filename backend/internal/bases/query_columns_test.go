// @file query_columns_test.go
// @description A page query returns the cell clocks only when asked (`hlc: true`), so a page without them reads neither the clocks nor the search text.
package bases_test

import (
	"testing"

	"drift/internal/bases"
)

func TestQueryReturnsClocksOnlyWhenAsked(t *testing.T) {
	w := newWorld(t)
	w.seed()
	plain := w.query(bases.QueryRequest{Limit: 10})
	if len(plain.Rows) != 5 {
		t.Fatalf("page has %d rows", len(plain.Rows))
	}
	for _, r := range plain.Rows {
		if r.HLC != nil {
			t.Fatalf("row %s carries clocks nobody asked for: %v", r.ID, r.HLC)
		}
		if len(r.Data) == 0 {
			t.Fatalf("row %s lost its data", r.ID)
		}
	}
	synced := w.query(bases.QueryRequest{Limit: 10, HLC: true})
	for _, r := range synced.Rows {
		if r.HLC["f_name"] != hlc(1, "aa") {
			t.Fatalf("row %s: clocks %v", r.ID, r.HLC)
		}
	}
	// A sort without an index (the path that carries every selected column through a temporary b-tree) pages the same.
	sorted := w.query(bases.QueryRequest{Sorts: &[]bases.Sort{{Field: "f_name", Dir: "desc"}}, Limit: 2})
	if names(sorted.Rows) != "Elder,date" || len(sorted.Next) == 0 {
		t.Fatalf("sorted page: %s next %v", names(sorted.Rows), sorted.Next)
	}
}
