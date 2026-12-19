//go:build bench

// @file perf30k_test.go
// @description Timings of the aggregate, median, pivot and filter paths on one seeded base of 30,000 rows, before and after their indexes exist.
// Run with `go test -tags bench -run TestBasesPerf30k ./internal/bases/` (about a minute: most of it is the seed).
package bases_test

import (
	"encoding/json"
	"fmt"
	"os"
	"sort"
	"testing"
	"time"

	"drift/internal/bases"
	"drift/internal/seed"
)

// timeIt runs fn once to warm the page cache, then five times, and returns the median duration.
func timeIt(t *testing.T, fn func() error) time.Duration {
	t.Helper()
	if err := fn(); err != nil {
		t.Fatal(err)
	}
	var ds []time.Duration
	for i := 0; i < 5; i++ {
		started := time.Now()
		if err := fn(); err != nil {
			t.Fatal(err)
		}
		ds = append(ds, time.Since(started))
	}
	sort.Slice(ds, func(i, j int) bool { return ds[i] < ds[j] })
	return ds[len(ds)/2]
}

func TestBasesPerf30k(t *testing.T) {
	rows := 30_000
	if v := os.Getenv("DRIFT_PERF_ROWS"); v != "" {
		fmt.Sscan(v, &rows)
	}
	w := newWorld(t)
	ids, err := seed.SeedBases(w.s.App, w.ws.Id, 1, rows, seed.DefaultSeed, nil)
	if err != nil {
		t.Fatal(err)
	}
	load := func() *bases.Base {
		b, err := bases.LoadBase(w.s.App.DB(), ids[0])
		if err != nil {
			t.Fatal(err)
		}
		return b
	}
	agg := func(req bases.AggregateRequest) func() error {
		return func() error {
			_, err := bases.AggregateUncachedForTest(w.s.App, load(), w.user.Id, req)
			return err
		}
	}
	page := func(req bases.QueryRequest) func() error {
		return func() error {
			_, err := bases.Query(w.s.App, load(), w.user.Id, req)
			return err
		}
	}
	kindStatus := []bases.GroupSpec{{Field: seed.BenchFieldKind}, {Field: seed.BenchFieldStatus}}
	pivot := func(req bases.PivotRequest) func() error {
		return func() error {
			_, err := bases.PivotUncachedForTest(w.s.App, load(), w.user.Id, req)
			return err
		}
	}
	pivotSum := bases.PivotRequest{Rows: []bases.PivotDim{{Field: seed.BenchFieldKind}}, Cols: []bases.PivotDim{{Field: seed.BenchFieldStatus}}, Measures: []bases.Measure{{Agg: "sum", Field: seed.BenchFieldQty}}, Totals: &bases.PivotTotals{Rows: true, Cols: true, Grand: true}}
	cases := []struct {
		name  string
		run   func() error
		index func() error // what makes the indexed state
	}{
		{"average, 2 dimensions", agg(bases.AggregateRequest{GroupBy: kindStatus, Measure: []bases.Measure{{Agg: "average", Field: seed.BenchFieldPrice}}}),
			func() error {
				return bases.EnsureChartIndexFor(w.s.App, ids[0], kindStatus, []bases.Measure{{Agg: "average", Field: seed.BenchFieldPrice}})
			}},
		{"sum and count by month and kind", agg(bases.AggregateRequest{GroupBy: []bases.GroupSpec{{Field: seed.BenchFieldDue, Bucket: "month"}, {Field: seed.BenchFieldKind}}, Measure: []bases.Measure{{Agg: "count"}, {Agg: "sum", Field: seed.BenchFieldQty}}}),
			func() error {
				return bases.EnsureChartIndexFor(w.s.App, ids[0], []bases.GroupSpec{{Field: seed.BenchFieldDue, Bucket: "month"}, {Field: seed.BenchFieldKind}}, []bases.Measure{{Agg: "sum", Field: seed.BenchFieldQty}})
			}},
		{"median, 1 dimension", agg(bases.AggregateRequest{GroupBy: []bases.GroupSpec{{Field: seed.BenchFieldKind}}, Measure: []bases.Measure{{Agg: "median", Field: seed.BenchFieldPrice}}}),
			func() error {
				return bases.EnsureChartIndexFor(w.s.App, ids[0], []bases.GroupSpec{{Field: seed.BenchFieldKind}}, []bases.Measure{{Agg: "median", Field: seed.BenchFieldPrice}})
			}},
		{"median, 2 dimensions", agg(bases.AggregateRequest{GroupBy: kindStatus, Measure: []bases.Measure{{Agg: "median", Field: seed.BenchFieldPrice}}}),
			func() error {
				return bases.EnsureChartIndexFor(w.s.App, ids[0], kindStatus, []bases.Measure{{Agg: "median", Field: seed.BenchFieldPrice}})
			}},
		{"median and average, 2 dimensions", agg(bases.AggregateRequest{GroupBy: kindStatus, Measure: []bases.Measure{{Agg: "median", Field: seed.BenchFieldPrice}, {Agg: "average", Field: seed.BenchFieldQty}}}),
			func() error {
				return bases.EnsureChartIndexFor(w.s.App, ids[0], kindStatus, []bases.Measure{{Agg: "median", Field: seed.BenchFieldPrice}, {Agg: "average", Field: seed.BenchFieldQty}})
			}},
		{"pivot, 2 dimensions, sum, every total", pivot(pivotSum),
			func() error {
				return bases.EnsureChartIndexFor(w.s.App, ids[0], kindStatus, pivotSum.Measures)
			}},
		{"page filtered by a date (this year), first 200", page(bases.QueryRequest{Filter: &bases.Filter{Field: seed.BenchFieldDue, Op: "between", Value: json.RawMessage(`["2026-03-01","2026-03-31"]`)}, Sorts: &[]bases.Sort{{Field: seed.BenchFieldDue, Dir: "asc"}}, Limit: 200}),
			func() error { return bases.EnsureHotIndex(w.s.App, ids[0], seed.BenchFieldDue) }},
		{"page where a text is one value (any case)", page(bases.QueryRequest{Filter: &bases.Filter{Field: seed.BenchFieldName, Op: "is", Value: json.RawMessage(`"ALPHA BRAVO 77"`)}}),
			func() error { return bases.EnsureHotIndex(w.s.App, ids[0], seed.BenchFieldName) }},
	}
	dropIndexes := func() {
		var names []string
		if err := w.s.App.DB().NewQuery("SELECT name FROM sqlite_master WHERE type = 'index' AND name LIKE 'idx_br_%'").Column(&names); err != nil {
			t.Fatal(err)
		}
		for _, n := range names {
			if _, err := w.s.App.DB().NewQuery("DROP INDEX " + n).Execute(); err != nil {
				t.Fatal(err)
			}
		}
		bases.ForgetIndexUsageForTest()
	}
	t.Logf("%d rows", rows)
	for _, c := range cases {
		dropIndexes()
		before := timeIt(t, c.run)
		if err := c.index(); err != nil {
			t.Fatalf("%s: %v", c.name, err)
		}
		after := timeIt(t, c.run)
		t.Logf("%-50s no index %8.2f ms   index %8.2f ms", c.name, float64(before.Microseconds())/1000, float64(after.Microseconds())/1000)
	}
}
