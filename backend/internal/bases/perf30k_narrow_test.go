//go:build bench

// @file perf30k_narrow_test.go
// @description What moving the cell clocks (`hlc`) and the search text out of `base_rows` would gain on 30,000 seeded rows: scans without an index and page walks are timed as stored, then again after both columns are emptied, which makes the rows as narrow as the move would (both states vacuumed).
// Run with `go test -tags bench -run TestNarrowRows30k ./internal/bases/` (about ten seconds).
package bases_test

import (
	"encoding/json"
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/bases"
	"drift/internal/seed"
)

func TestNarrowRows30k(t *testing.T) {
	w := newWorld(t)
	ids, err := seed.SeedBases(w.s.App, w.ws.Id, 1, 30_000, seed.DefaultSeed, nil)
	if err != nil {
		t.Fatal(err)
	}
	b, err := bases.LoadBase(w.s.App.DB(), ids[0])
	if err != nil {
		t.Fatal(err)
	}
	db := w.s.App.DB()
	var width struct{ Data, HLC, Search float64 }
	if err := db.NewQuery("SELECT avg(length(data)), avg(length(hlc)), avg(length(search)) FROM base_rows WHERE base = {:b}").
		Bind(dbx.Params{"b": b.ID}).Row(&width.Data, &width.HLC, &width.Search); err != nil {
		t.Fatal(err)
	}
	t.Logf("bytes per row: data %.0f, hlc %.0f, search %.0f", width.Data, width.HLC, width.Search)

	page := func(req bases.QueryRequest) func() error {
		return func() error {
			_, err := bases.Query(w.s.App, b, w.user.Id, req)
			return err
		}
	}
	walk := func(withHLC bool) func() error {
		return func() error {
			var after []json.RawMessage
			for {
				res, err := bases.Query(w.s.App, b, w.user.Id, bases.QueryRequest{Limit: 500, After: after, HLC: withHLC})
				if err != nil || len(res.Next) == 0 {
					return err
				}
				after = res.Next
			}
		}
	}
	cases := []struct {
		name string
		run  func() error
	}{
		{"average, 2 dimensions, no chart index", func() error {
			_, err := bases.AggregateUncachedForTest(w.s.App, b, w.user.Id, bases.AggregateRequest{
				GroupBy: []bases.GroupSpec{{Field: seed.BenchFieldKind}, {Field: seed.BenchFieldStatus}},
				Measure: []bases.Measure{{Agg: "average", Field: seed.BenchFieldPrice}}})
			return err
		}},
		{"count of live rows (table scan)", func() error {
			var n int
			return db.NewQuery("SELECT COUNT(*) FROM base_rows NOT INDEXED WHERE base = {:b} AND deleted = ''").Bind(dbx.Params{"b": b.ID}).Row(&n)
		}},
		{"first page of 200, full rows", page(bases.QueryRequest{Limit: 200})},
		{"page of 200 sorted by long text, no index", page(bases.QueryRequest{Sorts: &[]bases.Sort{{Field: seed.BenchFieldNotes, Dir: "asc"}}, Limit: 200})},
		{"every row, pages of 500, without clocks", walk(false)},
		{"every row, pages of 500, with clocks", walk(true)},
	}
	// Both states are timed vacuumed, so the difference is the width of the rows and not the layout the import left.
	if _, err := db.NewQuery("VACUUM").Execute(); err != nil {
		t.Fatal(err)
	}
	before := make([]float64, len(cases))
	for i, c := range cases {
		before[i] = float64(timeIt(t, c.run).Microseconds()) / 1000
	}
	for _, q := range []string{
		"DROP TRIGGER base_rows_fts_ai", "DROP TRIGGER base_rows_fts_ad", "DROP TRIGGER base_rows_fts_au", "DROP TABLE base_rows_fts",
		"UPDATE base_rows SET hlc = NULL, search = ''", "VACUUM",
	} {
		if _, err := db.NewQuery(q).Execute(); err != nil {
			t.Fatalf("%s: %v", q, err)
		}
	}
	for i, c := range cases {
		after := float64(timeIt(t, c.run).Microseconds()) / 1000
		t.Logf("%-45s as stored %8.2f ms   narrow %8.2f ms   %.2fx", c.name, before[i], after, before[i]/after)
	}
}
