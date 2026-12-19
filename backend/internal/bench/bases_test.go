//go:build bench

// @file bases_test.go
// @description Benchmarks and query-plan tests for bases on the seeded workspace (3 bases of 100,000 rows each, added by `seed-drive --bases 3 --base-rows 100000` or on first use here): the budgets for bases.
// Run with `make bench`. Excluded from `make check` by the `bench` build tag.
package bench

import (
	"encoding/json"
	"fmt"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/bases"
	"drift/internal/seed"
	"drift/internal/testutil"
)

// Budgets from "Performance at 100k Rows".
const (
	budgetBaseFirstPage    = 50 * time.Millisecond
	budgetBaseNextPage     = 50 * time.Millisecond
	budgetBaseHotSorted    = 120 * time.Millisecond
	budgetBaseScanSorted   = 500 * time.Millisecond
	budgetBaseGroups       = 300 * time.Millisecond
	budgetBaseChart        = 500 * time.Millisecond
	budgetBaseBatchWrite   = 800 * time.Millisecond
	budgetBaseImportPerRow = 60 * time.Second / 100_000
)

var (
	basesOnce sync.Once
	basesIDs  []string
	basesErr  error
)

// basesSetup makes sure the benchmark workspace has three seeded bases and returns their ids.
func basesSetup(tb testing.TB) (*env, []string) {
	tb.Helper()
	e := setup(tb)
	basesOnce.Do(func() {
		rows := 100_000
		if v := os.Getenv("DRIFT_BENCH_BASE_ROWS"); v != "" {
			fmt.Sscan(v, &rows)
		}
		err := e.app.DB().NewQuery("SELECT id FROM items WHERE workspace = {:ws} AND type = 'base' AND deleted = '' ORDER BY name").Bind(dbx.Params{"ws": e.workspace}).Column(&basesIDs)
		if err != nil {
			basesErr = err
			return
		}
		if len(basesIDs) >= 3 {
			return
		}
		started := time.Now()
		fmt.Fprintf(os.Stderr, "seeding 3 bases of %d rows ...\n", rows)
		basesIDs, basesErr = seed.SeedBases(e.app, e.workspace, 3, rows, seed.DefaultSeed, nil)
		if basesErr == nil {
			per := time.Since(started) / time.Duration(3*rows)
			mu.Lock()
			results["import into a base, per row (budget: 100k rows in 60 s)"] = result{per: per, budget: budgetBaseImportPerRow}
			mu.Unlock()
		}
	})
	if basesErr != nil {
		tb.Fatalf("bases setup: %v", basesErr)
	}
	return e, basesIDs
}

func loadBench(tb testing.TB, e *env, id string) *bases.Base {
	b, err := bases.LoadBase(e.app.DB(), id)
	if err != nil {
		tb.Fatal(err)
	}
	return b
}

func benchFilter(field, op string, v any) *bases.Filter {
	raw, _ := json.Marshal(v)
	return &bases.Filter{Field: field, Op: op, Value: raw}
}

func BenchmarkBasesFirstAndNextPage(b *testing.B) {
	e, ids := basesSetup(b)
	base := loadBench(b, e, ids[0])
	b.Run("first 200 rows in default order", func(b *testing.B) {
		for i := 0; i < b.N; i++ {
			if res, err := bases.Query(e.app, base, "", bases.QueryRequest{Limit: 200}); err != nil || len(res.Rows) != 200 {
				b.Fatalf("page: %v", err)
			}
		}
		record("base: first 200 rows, default order", b, budgetBaseFirstPage)
	})
	b.Run("next page by keyset cursor", func(b *testing.B) {
		// A cursor deep in the base: the cost must not depend on where it is.
		var cursor []json.RawMessage
		for n := 0; n < 300; n++ {
			res, err := bases.Query(e.app, base, "", bases.QueryRequest{Limit: 200, After: cursor})
			if err != nil || res.Next == nil {
				b.Fatalf("walk: %v", err)
			}
			cursor = res.Next
		}
		b.ResetTimer()
		for i := 0; i < b.N; i++ {
			if res, err := bases.Query(e.app, base, "", bases.QueryRequest{Limit: 200, After: cursor}); err != nil || len(res.Rows) != 200 {
				b.Fatalf("page: %v", err)
			}
		}
		record("base: next page by cursor (row 60,000)", b, budgetBaseNextPage)
	})
}

func BenchmarkBasesFilteredSorted(b *testing.B) {
	e, ids := basesSetup(b)
	base := loadBench(b, e, ids[1])
	sortScan := []bases.Sort{{Field: seed.BenchFieldPrice, Dir: "desc"}}
	req := bases.QueryRequest{Filter: benchFilter(seed.BenchFieldKind, "is", "k_c"), Sorts: &sortScan, Limit: 200}
	b.Run("no hot index (scan of the base)", func(b *testing.B) {
		for i := 0; i < b.N; i++ {
			if res, err := bases.Query(e.app, base, "", req); err != nil || len(res.Rows) != 200 {
				b.Fatalf("page: %v", err)
			}
		}
		record("base: filtered, sorted page, no hot index", b, budgetBaseScanSorted)
	})
	b.Run("with a hot index", func(b *testing.B) {
		if err := bases.EnsureHotIndex(e.app, base.ID, seed.BenchFieldQty); err != nil {
			b.Fatal(err)
		}
		sortHot := []bases.Sort{{Field: seed.BenchFieldQty, Dir: "desc"}}
		hot := bases.QueryRequest{Filter: benchFilter(seed.BenchFieldKind, "is", "k_c"), Sorts: &sortHot, Limit: 200}
		b.ResetTimer()
		for i := 0; i < b.N; i++ {
			if res, err := bases.Query(e.app, base, "", hot); err != nil || len(res.Rows) != 200 {
				b.Fatalf("page: %v", err)
			}
		}
		record("base: filtered, sorted page, hot index", b, budgetBaseHotSorted)
	})
}

func BenchmarkBasesAggregates(b *testing.B) {
	e, ids := basesSetup(b)
	base := loadBench(b, e, ids[2])
	// Saving a view with a group field queues the hot index (bases/grouphook.go), so the first grouped request of the
	// product flow already reads the index; the unindexed scan is only the fallback before the job has run.
	b.Run("group headers", func(b *testing.B) {
		if err := bases.EnsureHotIndex(e.app, base.ID, seed.BenchFieldStatus); err != nil {
			b.Fatal(err)
		}
		req := bases.AggregateRequest{GroupBy: []bases.GroupSpec{{Field: seed.BenchFieldStatus}}, Measure: []bases.Measure{{Agg: "sum", Field: seed.BenchFieldQty}}}
		b.ResetTimer()
		for i := 0; i < b.N; i++ {
			if res, err := bases.Aggregate(e.app, base, "", req); err != nil || len(res.Groups) != 3 {
				b.Fatalf("groups: %v", err)
			}
		}
		record("base: group headers and counts, 1 group field, first request after the view is saved (hot index queued)", b, budgetBaseGroups)
	})
	b.Run("group headers, counts only, hot index", func(b *testing.B) {
		req := bases.AggregateRequest{GroupBy: []bases.GroupSpec{{Field: seed.BenchFieldStatus}}}
		for i := 0; i < b.N; i++ {
			if res, err := bases.Aggregate(e.app, base, "", req); err != nil || len(res.Groups) != 3 {
				b.Fatalf("groups: %v", err)
			}
		}
		record("base: group headers and counts, hot index", b, budgetBaseGroups)
	})
	b.Run("chart, 2 dimensions", func(b *testing.B) {
		req := bases.AggregateRequest{GroupBy: []bases.GroupSpec{{Field: seed.BenchFieldDue, Bucket: "month"}, {Field: seed.BenchFieldKind}}, Measure: []bases.Measure{{Agg: "average", Field: seed.BenchFieldPrice}}}
		for i := 0; i < b.N; i++ {
			if res, err := bases.Aggregate(e.app, base, "", req); err != nil || len(res.Groups) < 100 {
				b.Fatalf("chart: %v", err)
			}
		}
		record("base: chart aggregate, 2 dimensions", b, budgetBaseChart)
	})
	b.Run("chart, median, 1 dimension", func(b *testing.B) {
		req := bases.AggregateRequest{GroupBy: []bases.GroupSpec{{Field: seed.BenchFieldKind}}, Measure: []bases.Measure{{Agg: "median", Field: seed.BenchFieldPrice}}}
		for i := 0; i < b.N; i++ {
			if res, err := bases.Aggregate(e.app, base, "", req); err != nil || len(res.Groups) < 2 {
				b.Fatalf("median chart: %v", err)
			}
		}
		record("base: chart aggregate, median, 1 dimension, first use (no chart index)", b, 0)
	})
	b.Run("chart, median, 2 dimensions", func(b *testing.B) {
		req := bases.AggregateRequest{GroupBy: []bases.GroupSpec{{Field: seed.BenchFieldDue, Bucket: "month"}, {Field: seed.BenchFieldKind}}, Measure: []bases.Measure{{Agg: "median", Field: seed.BenchFieldPrice}}}
		for i := 0; i < b.N; i++ {
			if res, err := bases.Aggregate(e.app, base, "", req); err != nil || len(res.Groups) < 100 {
				b.Fatalf("median chart: %v", err)
			}
		}
		record("base: chart aggregate, median, 2 dimensions, first use (no chart index)", b, 0)
	})
	// The chart index the job creates after the third use of a median chart; the budget is for the repeated chart.
	for _, c := range []struct {
		name   string
		groups []bases.GroupSpec
	}{
		{"1 dimension", []bases.GroupSpec{{Field: seed.BenchFieldKind}}},
		{"2 dimensions", []bases.GroupSpec{{Field: seed.BenchFieldDue, Bucket: "month"}, {Field: seed.BenchFieldKind}}},
	} {
		b.Run("chart, median, "+c.name+", chart index", func(b *testing.B) {
			if err := bases.EnsureChartIndex(e.app, base.ID, c.groups, seed.BenchFieldPrice); err != nil {
				b.Fatal(err)
			}
			req := bases.AggregateRequest{GroupBy: c.groups, Measure: []bases.Measure{{Agg: "median", Field: seed.BenchFieldPrice}}}
			b.ResetTimer()
			for i := 0; i < b.N; i++ {
				if res, err := bases.Aggregate(e.app, base, "", req); err != nil || len(res.Groups) < 2 {
					b.Fatalf("median chart: %v", err)
				}
			}
			record("base: chart aggregate, median, "+c.name, b, budgetBaseChart)
		})
	}
	b.Run("chart, scatter sample", func(b *testing.B) {
		req := bases.AggregateRequest{Points: &bases.PointsSpec{X: seed.BenchFieldQty, Y: seed.BenchFieldPrice, Group: seed.BenchFieldStatus}}
		for i := 0; i < b.N; i++ {
			if res, err := bases.Aggregate(e.app, base, "", req); err != nil || len(res.Points) != bases.MaxPoints {
				b.Fatalf("scatter sample: %v", err)
			}
		}
		record("base: chart scatter sample, 2,000 rows", b, budgetBaseChart)
	})
	b.Run("count", func(b *testing.B) {
		req := bases.QueryRequest{Filter: benchFilter(seed.BenchFieldDone, "checked", nil)}
		for i := 0; i < b.N; i++ {
			if _, err := bases.Count(e.app, base, "", bases.QueryRequest{Filter: req.Filter, Search: fmt.Sprint(i % 7)}); err != nil {
				b.Fatal(err)
			}
		}
		record("base: filtered count (uncached)", b, 0)
	})
}

func BenchmarkBasesBatchWrite(b *testing.B) {
	e, ids := basesSetup(b)
	base := loadBench(b, e, ids[0])
	first, err := bases.Query(e.app, base, "", bases.QueryRequest{Limit: 500, HLC: false})
	if err != nil || len(first.Rows) < 500 {
		b.Fatalf("rows: %v", err)
	}
	b.ResetTimer()
	for n := 0; n < b.N; n++ {
		ops := make([]bases.Op, 0, 1000)
		for i := 0; i < 1000; i++ {
			clock := fmt.Sprintf("%015d:%06d:bench", time.Now().UnixMilli()+int64(n)+1_000_000, i)
			ops = append(ops, bases.Op{Op: "set", ID: first.Rows[i%500].ID, Cells: map[string]bases.CellIn{
				seed.BenchFieldQty: {V: json.RawMessage(fmt.Sprint(i)), HLC: clock},
			}})
		}
		if _, err := bases.ApplyBatch(e.app, base, "", ops); err != nil {
			b.Fatal(err)
		}
	}
	record("base: batch of 1,000 cell updates", b, budgetBaseBatchWrite)
}

// The plans of the budgeted queries, on the seeded data: the default order walks idx_base_rows_order, a filtered page
// still searches by base, a hot field walks its expression index, and the counters match a recount.
func TestBasesPlansOnSeededData(t *testing.T) {
	e, ids := basesSetup(t)
	base := loadBench(t, e, ids[0])
	plan := func(req bases.QueryRequest) string {
		sql, params := bases.PageSQL(e.app, base, req)
		return testutil.ExplainPlan(t, e.app, sql, params)
	}
	if p := plan(bases.QueryRequest{}); !strings.Contains(p, "idx_base_rows_order") || strings.Contains(p, "TEMP B-TREE") {
		t.Errorf("first page:\n%s", p)
	}
	res, err := bases.Query(e.app, base, "", bases.QueryRequest{Limit: 200})
	if err != nil {
		t.Fatal(err)
	}
	if p := plan(bases.QueryRequest{After: res.Next}); !strings.Contains(p, "idx_base_rows_order") {
		t.Errorf("keyset page:\n%s", p)
	}
	if err := bases.EnsureHotIndex(e.app, base.ID, seed.BenchFieldQty); err != nil {
		t.Fatal(err)
	}
	sorts := []bases.Sort{{Field: seed.BenchFieldQty, Dir: "asc"}}
	if p := plan(bases.QueryRequest{Sorts: &sorts, Filter: benchFilter(seed.BenchFieldKind, "is", "k_a")}); !strings.Contains(p, "idx_br_"+base.ID+"_"+seed.BenchFieldQty) {
		t.Errorf("hot sorted page:\n%s", p)
	}

	var count, rowBytes, wantCount, wantBytes int64
	if err := e.app.DB().NewQuery("SELECT json_extract(meta,'$.rowCount'), json_extract(meta,'$.rowBytes') FROM items WHERE id = {:id}").Bind(dbx.Params{"id": base.ID}).Row(&count, &rowBytes); err != nil {
		t.Fatal(err)
	}
	if err := e.app.DB().NewQuery("SELECT COUNT(*), SUM(bytes) FROM base_rows WHERE base = {:id} AND deleted = ''").Bind(dbx.Params{"id": base.ID}).Row(&wantCount, &wantBytes); err != nil {
		t.Fatal(err)
	}
	if count != wantCount || rowBytes != wantBytes {
		t.Errorf("counters %d/%d rows, %d/%d bytes", count, wantCount, rowBytes, wantBytes)
	}
}
