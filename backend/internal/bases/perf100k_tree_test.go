//go:build bench

// @file perf100k_tree_test.go
// @description Timings of tree windows and list-grouped windows on one seeded base of 100,000 rows: a first page, a cursor page, offset jumps, collapsed subtrees, counts, a move of a subtree, a recursive-CTE order for comparison, and a window grouped by a multi-select.
// Run with `go test -tags bench -run TestBasesTreePerf100k ./internal/bases/` (a few minutes: most of it is the seed). Budgets: a page under 120 ms, an offset jump under 300 ms.
package bases_test

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"testing"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/bases"
	"drift/internal/seed"
)

func TestBasesTreePerf100k(t *testing.T) {
	rows := 100_000
	if v := os.Getenv("DRIFT_PERF_ROWS"); v != "" {
		fmt.Sscan(v, &rows)
	}
	w := newWorld(t)
	ids, err := seed.SeedBases(w.s.App, w.ws.Id, 1, rows, seed.DefaultSeed, nil)
	if err != nil {
		t.Fatal(err)
	}
	baseID := ids[0]
	t.Logf("seeded %d rows", rows)
	load := func() *bases.Base {
		b, err := bases.LoadBase(w.s.App.DB(), baseID)
		if err != nil {
			t.Fatal(err)
		}
		return b
	}

	// A tree in blocks of ten rows in their order: row 0 is top level, rows 1-2 its children, 3-4 under row 1, 5-9 under row 3.
	var order []string
	if err := w.s.App.DB().NewQuery("SELECT id FROM base_rows WHERE base = {:b} AND deleted = '' ORDER BY `order`, id").Bind(dbx.Params{"b": baseID}).Column(&order); err != nil {
		t.Fatal(err)
	}
	parentOf := func(n int) int {
		switch r := n % 10; {
		case r == 0:
			return -1
		case r <= 2:
			return n - r
		case r <= 4:
			return n - r + 1
		default:
			return n - r + 3
		}
	}
	err = w.s.App.RunInTransaction(func(tx core.App) error {
		for n, id := range order {
			if p := parentOf(n); p >= 0 {
				if _, err := tx.DB().NewQuery("UPDATE base_rows SET parentRow = {:p} WHERE id = {:id}").Bind(dbx.Params{"p": order[p], "id": id}).Execute(); err != nil {
					return err
				}
			}
		}
		return bases.RebuildTreeKeysForTest(tx, baseID)
	})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := w.s.App.DB().NewQuery("ANALYZE").Execute(); err != nil {
		t.Fatal(err)
	}
	t.Log("tree built")

	page := func(req bases.QueryRequest) func() error {
		return func() error {
			bases.ForgetCountsForTest()
			res, err := bases.Query(w.s.App, load(), w.user.Id, req)
			if err == nil && res.Tree == nil && req.Tree {
				err = fmt.Errorf("not a tree page")
			}
			return err
		}
	}
	count := func(req bases.QueryRequest) func() error {
		return func() error {
			bases.ForgetCountsForTest()
			_, err := bases.Count(w.s.App, load(), w.user.Id, req)
			return err
		}
	}
	collapsed := make([]string, 0, 20)
	for n := 0; len(collapsed) < 20; n += rows / 20 {
		collapsed = append(collapsed, order[n-n%10])
	}
	mid, err := bases.Query(w.s.App, load(), w.user.Id, bases.QueryRequest{Tree: true, Offset: rows / 2, Limit: 1})
	if err != nil || len(mid.Next) == 0 {
		t.Fatalf("middle cursor: %v", err)
	}
	month := &bases.Filter{Field: seed.BenchFieldDue, Op: "between", Value: json.RawMessage(`["2026-03-01","2026-03-31"]`)}
	tags := []bases.WindowGroupBy{{Field: seed.BenchFieldTags}}
	moveTo := 0
	cases := []struct {
		name string
		run  func() error
	}{
		{"tree, first page of 200", page(bases.QueryRequest{Tree: true, Limit: 200})},
		{"tree, page of 200 by cursor at the middle", page(bases.QueryRequest{Tree: true, Limit: 200, After: mid.Next})},
		{"tree, jump to offset 50,000", page(bases.QueryRequest{Tree: true, Limit: 200, Offset: rows / 2})},
		{"tree, jump to offset 99,000", page(bases.QueryRequest{Tree: true, Limit: 200, Offset: rows - 1000})},
		{"tree, 20 collapsed, jump to offset 99,000", page(bases.QueryRequest{Tree: true, Limit: 200, Offset: rows - 1000, Collapsed: collapsed})},
		{"tree, filtered by a month, first page", page(bases.QueryRequest{Tree: true, Limit: 200, Filter: month})},
		{"tree, count with 20 collapsed", count(bases.QueryRequest{Tree: true, Collapsed: collapsed})},
		{"move a row with 9 sub-rows", func() error {
			moveTo++
			_, err := bases.ApplyBatch(w.s.App, load(), w.user.Id, []bases.Op{{Op: "move", ID: order[0], Order: fmt.Sprintf("Z%d", moveTo), HLC: fmt.Sprintf("%015d:%06d:bench", time.Now().UnixMilli()+int64(moveTo), 0)}})
			return err
		}},
		{"grouped by a multi-select, first page with counts", page(bases.QueryRequest{GroupBy: tags, GroupCounts: true, Limit: 200})},
		{"grouped by a multi-select, first page without counts", page(bases.QueryRequest{GroupBy: tags, Limit: 200})},
		{"grouped by a multi-select, jump to offset 99,000", page(bases.QueryRequest{GroupBy: tags, Limit: 200, Offset: rows - 1000})},
		{"grouped by a status (for comparison), jump to offset 99,000", page(bases.QueryRequest{GroupBy: []bases.WindowGroupBy{{Field: seed.BenchFieldStatus}}, Limit: 200, Offset: rows - 1000})},
	}
	t.Logf("%d rows", rows)
	for _, c := range cases {
		d := timeIt(t, c.run)
		t.Logf("%-55s %8.2f ms", c.name, float64(d.Microseconds())/1000)
	}

	// The alternative to a stored key: the depth-first order computed by a recursive CTE on every page. One run,
	// cut off after 20 s.
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	started := time.Now()
	var got []string
	err = w.s.App.DB().NewQuery(`WITH RECURSIVE t(id, k) AS (
		SELECT id, "order" || '.' || id FROM base_rows WHERE base = {:b} AND parentRow = '' AND deleted = ''
		UNION ALL SELECT c.id, t.k || '/' || c."order" || '.' || c.id FROM t JOIN base_rows c INDEXED BY idx_base_rows_parent ON c.base = {:b} AND c.parentRow = t.id AND c.parentRow != '' AND c.deleted = '')
		SELECT id FROM t ORDER BY k LIMIT 200 OFFSET {:o}`).WithContext(ctx).Bind(dbx.Params{"b": baseID, "o": rows - 1000}).Column(&got)
	t.Logf("%-55s %8.2f ms (%v)", "recursive CTE order, jump to offset 99,000 (not used)", float64(time.Since(started).Microseconds())/1000, err)
}
