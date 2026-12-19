//go:build bench

// @file sweep_bench_test.go
// @description Benchmarks and query-plan tests of rare, heavy cases: the Photos scrubber jump, the recompute of a 100k-row base that reads another base through a relation, and the plan of the purge of a trash root.
// Run with `make bench`. Excluded from `make check` by the `bench` build tag.
package bench

import (
	"encoding/json"
	"fmt"
	"io"
	"strings"
	"testing"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/bases"
	"drift/internal/items"
	"drift/internal/types"
)

const (
	budgetScrubberJump = 150 * time.Millisecond
	budgetBaseSearch   = 300 * time.Millisecond // the same budget as the group headers
	budgetRecalc       = 60 * time.Second       // a job, not a request: the same figure as an import of 100k rows
	relationOrders     = 100_000
	relationCustomers  = 1_000
)

// BenchmarkMediaScrubberJump is what dragging the Photos scrubber to a month asks the server: the first page at or
// before the end of that month (`at=`), in the newest, a middle and the oldest month of the 300k photos.
func BenchmarkMediaScrubberJump(b *testing.B) {
	e := setup(b)
	for _, at := range []string{"2026-05", "2025-06", "2024-07"} {
		name := "photos scrubber jump to " + at + " (first page from the server)"
		b.Run(name, func(b *testing.B) {
			for i := 0; i < b.N; i++ {
				page, err := items.ListMediaQuery(e.app, items.MediaQuery{Workspace: e.workspace, Kind: "photo", At: at, Limit: "120"})
				if err != nil || len(page.Items) != 120 {
					b.Fatalf("page: %v", err)
				}
			}
			record(name, b, budgetScrubberJump)
		})
	}
}

const relationOrdersDoc = `{"version":1,"primaryField":"o_name","fieldOrder":["o_name","o_amount","o_cust","o_cname","o_tax"],
"fields":{
 "o_name":{"id":"o_name","name":"Name","type":"text"},
 "o_amount":{"id":"o_amount","name":"Amount","type":"number"},
 "o_cust":{"id":"o_cust","name":"Customer","type":"relation","config":{"target":%q}},
 "o_cname":{"id":"o_cname","name":"Customer name","type":"lookup","config":{"relation":"o_cust","field":"c_name"}},
 "o_tax":{"id":"o_tax","name":"Tax","type":"formula","config":{"expression":"{o_amount} * 0.1"}}
},"views":{},"viewOrder":[],"autoSeq":1}`

const relationCustomersDoc = `{"version":1,"primaryField":"c_name","fieldOrder":["c_name","c_orders","c_total","c_count"],
"fields":{
 "c_name":{"id":"c_name","name":"Name","type":"text"},
 "c_orders":{"id":"c_orders","name":"Orders","type":"relation","config":{"target":%q,"reverseOf":"o_cust"}},
 "c_total":{"id":"c_total","name":"Total","type":"rollup","config":{"relation":"c_orders","field":"o_amount","agg":"sum"}},
 "c_count":{"id":"c_count","name":"Order count","type":"rollup","config":{"relation":"c_orders","agg":"count"}}
},"views":{},"viewOrder":[],"autoSeq":1}`

// relationSetup makes (once, the bases stay in the benchmark database) a base of 1,000 customers and a base of 100,000
// orders that each point at one customer, with a lookup and a formula on the orders and rollups on the customers.
func relationSetup(tb testing.TB) (*env, string, string) {
	tb.Helper()
	e := setup(tb)
	find := func(name string) string {
		var id string
		err := e.app.DB().NewQuery("SELECT id FROM items WHERE workspace = {:ws} AND type = 'base' AND name = {:n} AND deleted = ''").
			Bind(dbx.Params{"ws": e.workspace, "n": name}).Row(&id)
		if err != nil {
			return ""
		}
		return id
	}
	if o, c := find("Bench orders.dbase"), find("Bench customers.dbase"); o != "" && c != "" {
		return e, c, o
	}
	var folder, owner string
	if err := e.app.DB().NewQuery("SELECT id, createdBy FROM items WHERE workspace = {:ws} AND system = 'bases' AND deleted = ''").Bind(dbx.Params{"ws": e.workspace}).Row(&folder, &owner); err != nil {
		tb.Fatal(err)
	}
	col, err := e.app.FindCollectionByNameOrId("items")
	if err != nil {
		tb.Fatal(err)
	}
	make1 := func(name string) string {
		rec := core.NewRecord(col)
		rec.Set("workspace", e.workspace)
		rec.Set("parent", folder)
		rec.Set("name", name)
		rec.Set("type", types.TypeBase)
		rec.Set("doc", `{"version":1}`)
		rec.Set("createdBy", owner)
		rec.Set("updatedBy", owner)
		if err := e.app.Save(rec); err != nil {
			tb.Fatal(err)
		}
		return rec.Id
	}
	cust, ord := make1("Bench customers.dbase"), make1("Bench orders.dbase")
	setDoc := func(id, doc string) {
		if _, err := e.app.DB().NewQuery("UPDATE items SET doc = {:d} WHERE id = {:id}").Bind(dbx.Params{"d": doc, "id": id}).Execute(); err != nil {
			tb.Fatal(err)
		}
	}
	setDoc(cust, fmt.Sprintf(relationCustomersDoc, ord))
	setDoc(ord, fmt.Sprintf(relationOrdersDoc, cust))
	enc := func(v any) json.RawMessage { raw, _ := json.Marshal(v); return raw }
	fill := func(id string, n int, row func(i int) *bases.ImportRow) {
		b, err := bases.LoadBase(e.app.DB(), id)
		if err != nil {
			tb.Fatal(err)
		}
		i := 0
		_, err = bases.ImportRows(e.app, b, owner, func() (*bases.ImportRow, error) {
			if i >= n {
				return nil, io.EOF
			}
			i++
			return row(i), nil
		}, nil)
		if err != nil {
			tb.Fatal(err)
		}
	}
	custID := func(i int) string { return fmt.Sprintf("bcust%010d", i) }
	fill(cust, relationCustomers, func(i int) *bases.ImportRow {
		return &bases.ImportRow{ID: custID(i), Data: map[string]json.RawMessage{"c_name": enc(fmt.Sprintf("Customer %d", i))}}
	})
	fill(ord, relationOrders, func(i int) *bases.ImportRow {
		return &bases.ImportRow{ID: fmt.Sprintf("border%010d", i), Data: map[string]json.RawMessage{
			"o_name": enc(fmt.Sprintf("Order %d", i)), "o_amount": enc(i % 500), "o_cust": enc([]string{custID(1 + i%relationCustomers)}),
		}}
	})
	return e, cust, ord
}

// BenchmarkRelationRecompute times RecalcAll (what the `basecalc` job runs) over 100,000 orders whose lookup and
// formula read a customer, and over the 1,000 customers whose rollups read 100 orders each.
func BenchmarkRelationRecompute(b *testing.B) {
	e, cust, ord := relationSetup(b)
	for name, id := range map[string]string{"orders (100k rows, lookup and formula)": ord, "customers (1k rows, rollups over 100k orders)": cust} {
		label := "base relation recompute, " + name
		b.Run(label, func(b *testing.B) {
			for i := 0; i < b.N; i++ {
				if err := bases.RecalcAll(e.app, id); err != nil {
					b.Fatal(err)
				}
			}
			record(label, b, budgetRecalc)
		})
	}
}

// TestPurgeRootPlanOnSeededData: the statements that purge one trash root must seek by primary key and by path range,
// never scan the 1M items (no index starts with deletedRoot).
func TestPurgeRootPlanOnSeededData(t *testing.T) {
	e := setup(t)
	root := e.archive
	var path string
	if err := e.app.DB().NewQuery("SELECT path FROM items WHERE id = {:id}").Bind(dbx.Params{"id": root}).Row(&path); err != nil {
		t.Fatal(err)
	}
	prefix := path + root + "/"
	cond := "workspace = '" + e.workspace + "' AND deleted != '' AND deletedRoot = '" + root + "' AND (id = '" + root + "' OR (path >= '" + prefix + "' AND path < '" + prefix + "' || char(0x10FFFF)))"
	for _, q := range []string{
		"SELECT id FROM items WHERE " + cond,
		"SELECT item FROM item_assets WHERE item IN (SELECT id FROM items WHERE " + cond + ")",
		"DELETE FROM items WHERE " + cond,
	} {
		p := plan(t, e, q)
		if scansWithoutIndex(p) || !strings.Contains(p, "idx_items_path") {
			t.Errorf("the purge of a root does not seek by path range:\n%s\n%s", q, p)
		}
	}
	// The trash listing and the roots lookup answer from an index.
	var dropped int
	if err := e.app.DB().NewQuery("SELECT COUNT(*) FROM sqlite_master WHERE name = 'idx_items_trash'").Row(&dropped); err != nil || dropped != 0 {
		t.Errorf("idx_items_trash still exists (%d): %v", dropped, err)
	}
	q := "SELECT id FROM items WHERE workspace = '" + e.workspace + "' AND deleted != '' AND deletedRoot = id ORDER BY deleted DESC, id DESC LIMIT 200"
	if p := plan(t, e, q); !strings.Contains(p, "idx_items_trash_roots") || strings.Contains(p, "USE TEMP B-TREE") {
		t.Errorf("the trash listing lost idx_items_trash_roots:\n%s", p)
	}
}

// BenchmarkBaseRowSearch compares the row search box before (an instr scan of every row's search text) and after (the
// trigram index, migration 034a) on a base of 100,000 rows: a word in about 5 % of the rows, a phrase of two words and
// a text nothing contains.
func BenchmarkBaseRowSearch(b *testing.B) {
	e, ids := basesSetup(b)
	base := loadBench(b, e, ids[2])
	for _, q := range []string{"foxtrot", "golf hotel", "zzqxk"} {
		b.Run("scan before: "+q, func(b *testing.B) {
			for i := 0; i < b.N; i++ {
				var n int
				if err := e.app.DB().NewQuery("SELECT COUNT(*) FROM base_rows WHERE base = {:b} AND deleted = '' AND instr(search, {:q}) > 0").
					Bind(dbx.Params{"b": base.ID, "q": q}).Row(&n); err != nil {
					b.Fatal(err)
				}
			}
			record("base row search, instr scan (before): "+q, b, 0)
		})
		b.Run("index: "+q, func(b *testing.B) {
			for i := 0; i < b.N; i++ {
				if _, err := bases.Count(e.app, base, "", bases.QueryRequest{Search: q}); err != nil {
					b.Fatal(err)
				}
			}
			record("base row search count, trigram index: "+q, b, budgetBaseSearch)
		})
		b.Run("first page: "+q, func(b *testing.B) {
			for i := 0; i < b.N; i++ {
				if _, err := bases.Query(e.app, base, "", bases.QueryRequest{Search: q, Limit: 200}); err != nil {
					b.Fatal(err)
				}
			}
			record("base row search first page, trigram index: "+q, b, budgetBaseSearch)
		})
	}
}
