// @file calc_test.go
// @description Tests of computed cells over a Customers/Orders pair of bases: formulas, lookups, rollups, reverse relations, recompute after a source edit, a schema change and a deleted related row, cycles rejected on save, the job fallback for large fan-out, and fan-out that follows the changed fields.
package bases_test

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/bases"
)

func ordersDoc(customers string) string {
	return fmt.Sprintf(`{"version":1,"primaryField":"o_name","fieldOrder":["o_name","o_amount","o_cust","o_cname","o_tax","o_label","o_loop"],
"fields":{
 "o_name":{"id":"o_name","name":"Name","type":"text"},
 "o_amount":{"id":"o_amount","name":"Amount","type":"number"},
 "o_cust":{"id":"o_cust","name":"Customer","type":"relation","config":{"target":%q}},
 "o_cname":{"id":"o_cname","name":"Customer name","type":"lookup","config":{"relation":"o_cust","field":"c_name"}},
 "o_tax":{"id":"o_tax","name":"Tax","type":"formula","config":{"expression":"{o_amount} * 0.1"}},
 "o_label":{"id":"o_label","name":"Label","type":"formula","config":{"expression":"concat({Name}, \" - \", join({o_cname}))"}}
},"views":{},"viewOrder":[],"autoSeq":1}`, customers)
}

func customersDoc(orders string) string {
	return fmt.Sprintf(`{"version":1,"primaryField":"c_name","fieldOrder":["c_name","c_orders","c_total","c_count"],
"fields":{
 "c_name":{"id":"c_name","name":"Name","type":"text"},
 "c_orders":{"id":"c_orders","name":"Orders","type":"relation","config":{"target":%q,"reverseOf":"o_cust"}},
 "c_total":{"id":"c_total","name":"Total","type":"rollup","config":{"relation":"c_orders","field":"o_amount","agg":"sum"}},
 "c_count":{"id":"c_count","name":"Order count","type":"rollup","config":{"relation":"c_orders","agg":"count"}}
},"views":{},"viewOrder":[],"autoSeq":1}`, orders)
}

type pair struct {
	w         *world
	cust, ord *core.Record
}

func newPair(t *testing.T) *pair {
	w := newWorld(t)
	p := &pair{w: w, cust: w.newBase("Customers.dbase", `{"version":1}`), ord: w.newBase("Orders.dbase", `{"version":1}`)}
	p.setDoc(p.cust, customersDoc(p.ord.Id))
	p.setDoc(p.ord, ordersDoc(p.cust.Id))
	return p
}

func (p *pair) setDoc(rec *core.Record, doc string) error {
	rec.Set("doc", doc)
	return p.w.s.App.Save(rec)
}

func (p *pair) apply(rec *core.Record, ops ...bases.Op) *bases.BatchResult {
	p.w.t.Helper()
	b, err := bases.LoadBase(p.w.s.App.DB(), rec.Id)
	if err != nil {
		p.w.t.Fatal(err)
	}
	res, err := bases.ApplyBatch(p.w.s.App, b, p.w.user.Id, ops)
	if err != nil {
		p.w.t.Fatalf("batch: %v", err)
	}
	if len(res.Rejected) > 0 {
		p.w.t.Fatalf("rejected: %+v", res.Rejected)
	}
	return res
}

func (p *pair) row(rec *core.Record, id string) bases.Row {
	p.w.t.Helper()
	b, err := bases.LoadBase(p.w.s.App.DB(), rec.Id)
	if err != nil {
		p.w.t.Fatal(err)
	}
	rows, err := bases.ByIDs(p.w.s.App, b, []string{id}, true)
	if err != nil || len(rows) != 1 {
		p.w.t.Fatalf("row %s: %v %v", id, rows, err)
	}
	return rows[0]
}

func calcOf(r bases.Row, field string) string { return string(r.Calc[field]) }

const (
	c1 = "cust00000000001"
	c2 = "cust00000000002"
	o1 = "order0000000001"
	o2 = "order0000000002"
)

func TestFormulaLookupRollupAndReverse(t *testing.T) {
	p := newPair(t)
	p.apply(p.cust, bases.Op{Op: "create", ID: c1, Cells: map[string]bases.CellIn{"c_name": cell("Acme", hlc(1, "a"))}})
	p.apply(p.ord,
		bases.Op{Op: "create", ID: o1, Cells: map[string]bases.CellIn{"o_name": cell("Pens", hlc(1, "a")), "o_amount": cell(100, hlc(1, "a")), "o_cust": cell([]string{c1}, hlc(1, "a"))}},
		bases.Op{Op: "create", ID: o2, Cells: map[string]bases.CellIn{"o_name": cell("Ink", hlc(1, "a")), "o_amount": cell(50, hlc(1, "a")), "o_cust": cell([]string{c1}, hlc(1, "a"))}},
	)
	r := p.row(p.ord, o1)
	if calcOf(r, "o_tax") != "10" || calcOf(r, "o_cname") != `["Acme"]` || calcOf(r, "o_label") != `"Pens - Acme"` {
		t.Errorf("order calc = %v", r.Calc)
	}
	c := p.row(p.cust, c1)
	if calcOf(c, "c_total") != "150" || calcOf(c, "c_count") != "2" || !strings.Contains(calcOf(c, "c_orders"), o1) {
		t.Errorf("customer calc = %v", c.Calc)
	}

	// Editing a source cell updates the formula, and the rollup of the customer that reads it through the reverse link.
	p.apply(p.ord, bases.Op{Op: "set", ID: o1, Cells: map[string]bases.CellIn{"o_amount": cell(250, hlc(2, "a"))}})
	if got := calcOf(p.row(p.ord, o1), "o_tax"); got != "25" {
		t.Errorf("tax after the edit = %s", got)
	}
	if got := calcOf(p.row(p.cust, c1), "c_total"); got != "300" {
		t.Errorf("total after the edit = %s", got)
	}

	// Renaming the customer updates the lookup and the label of its orders.
	p.apply(p.cust, bases.Op{Op: "set", ID: c1, Cells: map[string]bases.CellIn{"c_name": cell("Acme Co", hlc(3, "a"))}})
	if got := calcOf(p.row(p.ord, o1), "o_label"); got != `"Pens - Acme Co"` {
		t.Errorf("label after the rename = %s", got)
	}

	// Unlinking an order updates the customer's reverse field and total.
	p.apply(p.ord, bases.Op{Op: "set", ID: o2, Cells: map[string]bases.CellIn{"o_cust": cell([]string{}, hlc(4, "a"))}})
	c = p.row(p.cust, c1)
	if calcOf(c, "c_total") != "250" || strings.Contains(calcOf(c, "c_orders"), o2) {
		t.Errorf("customer after unlinking = %v", c.Calc)
	}
}

func TestDeletingARelatedRowCleansCellsAndLinks(t *testing.T) {
	p := newPair(t)
	p.apply(p.cust, bases.Op{Op: "create", ID: c1, Cells: map[string]bases.CellIn{"c_name": cell("Acme", hlc(1, "a"))}})
	p.apply(p.ord, bases.Op{Op: "create", ID: o1, Cells: map[string]bases.CellIn{"o_name": cell("Pens", hlc(1, "a")), "o_cust": cell([]string{c1}, hlc(1, "a"))}})
	_, bytesBefore, sizeBefore := metaOf(t, p, p.ord)

	p.apply(p.cust, bases.Op{Op: "delete", ID: c1, HLC: hlc(5, "a")})
	r := p.row(p.ord, o1)
	if _, ok := r.Data["o_cust"]; ok {
		t.Errorf("the deleted customer is still in the order: %s", r.Data["o_cust"])
	}
	var links int
	if err := p.w.s.App.DB().NewQuery("SELECT COUNT(*) FROM base_links WHERE target = {:t} AND kind = 'r'").Bind(map[string]any{"t": c1}).Row(&links); err != nil || links != 0 {
		t.Errorf("links to the deleted row: %d %v", links, err)
	}
	if calcOf(r, "o_cname") != "[]" {
		t.Errorf("the lookup still shows %s", calcOf(r, "o_cname"))
	}
	_, bytesAfter, sizeAfter := metaOf(t, p, p.ord)
	if bytesAfter >= bytesBefore || sizeAfter >= sizeBefore {
		t.Errorf("counters did not follow the shorter row: bytes %d -> %d, size %d -> %d", bytesBefore, bytesAfter, sizeBefore, sizeAfter)
	}
	// The counters stay exact: rowBytes is the sum of the live rows' data.
	var sum int64
	_ = p.w.s.App.DB().NewQuery("SELECT COALESCE(SUM(bytes),0) FROM base_rows WHERE base = {:b} AND deleted = ''").Bind(map[string]any{"b": p.ord.Id}).Row(&sum)
	if sum != bytesAfter {
		t.Errorf("rowBytes %d != recount %d", bytesAfter, sum)
	}
}

func TestRestoringARelatedRowBringsBackTheCellsAndLinks(t *testing.T) {
	p := newPair(t)
	p.apply(p.cust, bases.Op{Op: "create", ID: c1, Cells: map[string]bases.CellIn{"c_name": cell("Acme", hlc(1, "a"))}})
	p.apply(p.ord, bases.Op{Op: "create", ID: o1, Cells: map[string]bases.CellIn{"o_name": cell("Pens", hlc(1, "a")), "o_cust": cell([]string{c1}, hlc(1, "a"))}})
	_, bytesBefore, sizeBefore := metaOf(t, p, p.ord)
	cellBefore := string(p.row(p.ord, o1).Data["o_cust"])

	p.apply(p.cust, bases.Op{Op: "delete", ID: c1, HLC: hlc(5, "a")})
	if _, ok := p.row(p.ord, o1).Data["o_cust"]; ok {
		t.Fatal("the deleted customer is still in the order")
	}
	p.apply(p.cust, bases.Op{Op: "restore", ID: c1, HLC: hlc(6, "a")})

	r := p.row(p.ord, o1)
	if string(r.Data["o_cust"]) != cellBefore {
		t.Errorf("the order's customer cell = %s, want %s", r.Data["o_cust"], cellBefore)
	}
	if calcOf(r, "o_cname") == "[]" {
		t.Errorf("the lookup is still empty after the restore: %v", r.Calc)
	}
	var live, tombs int
	db := p.w.s.App.DB()
	_ = db.NewQuery("SELECT COUNT(*) FROM base_links WHERE target = {:t} AND kind = 'r'").Bind(map[string]any{"t": c1}).Row(&live)
	_ = db.NewQuery("SELECT COUNT(*) FROM base_links WHERE target = {:t} AND kind = 'x'").Bind(map[string]any{"t": c1}).Row(&tombs)
	if live != 1 || tombs != 0 {
		t.Errorf("links to the restored row: %d live, %d tombstones", live, tombs)
	}
	_, bytesAfter, sizeAfter := metaOf(t, p, p.ord)
	if bytesAfter != bytesBefore || sizeAfter != sizeBefore {
		t.Errorf("counters after the round trip: bytes %d -> %d, size %d -> %d", bytesBefore, bytesAfter, sizeBefore, sizeAfter)
	}
	var sum int64
	_ = db.NewQuery("SELECT COALESCE(SUM(bytes),0) FROM base_rows WHERE base = {:b} AND deleted = ''").Bind(map[string]any{"b": p.ord.Id}).Row(&sum)
	if sum != bytesAfter {
		t.Errorf("rowBytes %d != recount %d", bytesAfter, sum)
	}

	// A cell the user edited while the row was trashed keeps its other targets and the restored one comes back too.
	p.apply(p.cust, bases.Op{Op: "create", ID: c2, Cells: map[string]bases.CellIn{"c_name": cell("Bolt", hlc(7, "a"))}})
	p.apply(p.cust, bases.Op{Op: "delete", ID: c1, HLC: hlc(8, "a")})
	p.apply(p.ord, bases.Op{Op: "set", ID: o1, Cells: map[string]bases.CellIn{"o_cust": cell([]string{c2}, hlc(9_000_000_000_000, "a"))}})
	p.apply(p.cust, bases.Op{Op: "restore", ID: c1, HLC: hlc(10, "a")})
	var ids []string
	_ = json.Unmarshal(p.row(p.ord, o1).Data["o_cust"], &ids)
	if len(ids) != 2 || ids[0] != c2 || ids[1] != c1 {
		t.Errorf("the merged customer cell = %v", ids)
	}

	// Purging a trashed row for good drops the tombstones that pointed at it.
	p.apply(p.cust, bases.Op{Op: "delete", ID: c1, HLC: hlc(9_000_000_000_001, "a")})
	var tombs2 int
	_ = db.NewQuery("SELECT COUNT(*) FROM base_links WHERE target = {:t} AND kind = 'x'").Bind(map[string]any{"t": c1}).Row(&tombs2)
	if tombs2 != 1 {
		t.Fatalf("tombstones after the delete: %d", tombs2)
	}
	if _, err := bases.PurgeTrashedRows(p.w.s.App, "9999"); err != nil {
		t.Fatal(err)
	}
	_ = db.NewQuery("SELECT COUNT(*) FROM base_links WHERE target = {:t} AND kind = 'x'").Bind(map[string]any{"t": c1}).Row(&tombs2)
	if tombs2 != 0 {
		t.Errorf("tombstones after the purge: %d", tombs2)
	}
}

func metaOf(t *testing.T, p *pair, rec *core.Record) (count, bytes, size int64) {
	t.Helper()
	err := p.w.s.App.DB().NewQuery("SELECT COALESCE(json_extract(meta,'$.rowCount'),0), COALESCE(json_extract(meta,'$.rowBytes'),0), size FROM items WHERE id = {:id}").
		Bind(map[string]any{"id": rec.Id}).Row(&count, &bytes, &size)
	if err != nil {
		t.Fatal(err)
	}
	return
}

func TestSchemaChangeRecomputesAndCyclesAreRejected(t *testing.T) {
	p := newPair(t)
	p.apply(p.ord, bases.Op{Op: "create", ID: o1, Cells: map[string]bases.CellIn{"o_name": cell("Pens", hlc(1, "a")), "o_amount": cell(100, hlc(1, "a"))}})

	// Change the formula: every row is recomputed.
	doc := strings.Replace(ordersDoc(p.cust.Id), `{o_amount} * 0.1`, `{o_amount} * 2`, 1)
	if err := p.setDoc(p.ord, doc); err != nil {
		t.Fatal(err)
	}
	if got := calcOf(p.row(p.ord, o1), "o_tax"); got != "200" {
		t.Errorf("tax after the formula changed = %s", got)
	}

	// A formula that reads itself through another is rejected on save.
	loop := strings.Replace(ordersDoc(p.cust.Id), `"o_label":{"id":"o_label","name":"Label","type":"formula","config":{"expression":"concat({Name}, \" - \", join({o_cname}))"}}`,
		`"o_label":{"id":"o_label","name":"Label","type":"formula","config":{"expression":"{Tax} & 1"}},"o_tax2":{"id":"o_tax2","name":"Tax","type":"formula","config":{"expression":"{Label}"}}`, 1)
	loop = strings.Replace(loop, `"expression":"{o_amount} * 0.1"`, `"expression":"{Label}"`, 1)
	if err := p.setDoc(p.ord, loop); err == nil {
		t.Errorf("a circular schema was accepted")
	}
	var stored string
	_ = p.w.s.App.DB().NewQuery("SELECT doc FROM items WHERE id = {:id}").Bind(map[string]any{"id": p.ord.Id}).Row(&stored)
	if strings.Contains(stored, "o_tax2") {
		t.Errorf("the rejected schema was saved")
	}
	if c := bases.FindCycle(mustDoc(t, loop)); c == "" {
		t.Errorf("FindCycle missed the cycle")
	}
}

func mustDoc(t *testing.T, raw string) *bases.Doc {
	d, err := bases.ParseDoc(raw)
	if err != nil {
		t.Fatal(err)
	}
	return d
}

func TestLargeFanOutLeavesTheRestToAJob(t *testing.T) {
	p := newPair(t)
	p.apply(p.cust, bases.Op{Op: "create", ID: c1, Cells: map[string]bases.CellIn{"c_name": cell("Acme", hlc(1, "a"))}})
	// 600 orders of one customer: renaming it has more dependents than the inline limit.
	for start := 0; start < 600; start += 300 {
		ops := make([]bases.Op, 0, 300)
		for i := start; i < start+300; i++ {
			ops = append(ops, bases.Op{Op: "create", ID: fmt.Sprintf("ord%012d", i), Cells: map[string]bases.CellIn{"o_name": cell("o", hlc(1, "a")), "o_cust": cell([]string{c1}, hlc(1, "a"))}})
		}
		p.apply(p.ord, ops...)
	}
	p.apply(p.cust, bases.Op{Op: "set", ID: c1, Cells: map[string]bases.CellIn{"c_name": cell("Renamed", hlc(2, "a"))}})
	// Without a job manager the queue is empty; the job table shows the recompute was requested, and running it converges.
	var queued int
	_ = p.w.s.App.DB().NewQuery("SELECT COUNT(*) FROM jobs WHERE type = 'basecalc' AND target = {:t}").Bind(map[string]any{"t": p.ord.Id}).Row(&queued)
	if queued != 1 {
		t.Fatalf("queued recompute jobs = %d, want 1", queued)
	}
	if err := bases.RecalcAll(p.w.s.App, p.ord.Id); err != nil {
		t.Fatal(err)
	}
	raw, _ := json.Marshal(p.row(p.ord, "ord000000000599").Calc["o_cname"])
	if string(raw) != `["Renamed"]` {
		t.Errorf("lookup after the job = %s", raw)
	}
}

// Fan-out follows the fields: an edit no lookup reads reaches no dependent, and rows of a base with nothing to compute
// do not count towards the inline limit.
func TestFanOutFollowsTheChangedFields(t *testing.T) {
	p := newPair(t)
	if err := p.setDoc(p.cust, strings.Replace(customersDoc(p.ord.Id), `"c_name":{"id":"c_name","name":"Name","type":"text"},`, `"c_name":{"id":"c_name","name":"Name","type":"text"},"c_tier":{"id":"c_tier","name":"Tier","type":"text"},`, 1)); err != nil {
		t.Fatal(err)
	}
	notes := p.w.newBase("Notes.dbase", fmt.Sprintf(`{"version":1,"primaryField":"n_name","fields":{"n_name":{"id":"n_name","name":"Name","type":"text"},"n_cust":{"id":"n_cust","name":"Customer","type":"relation","config":{"target":%q}}},"views":{},"viewOrder":[],"autoSeq":1}`, p.cust.Id))
	p.apply(p.cust, bases.Op{Op: "create", ID: c1, Cells: map[string]bases.CellIn{"c_name": cell("Acme", hlc(1, "a"))}})
	link := func(rec *core.Record, prefix, field string, n int) {
		ops := make([]bases.Op, 0, n)
		for i := 0; i < n; i++ {
			ops = append(ops, bases.Op{Op: "create", ID: fmt.Sprintf("%s%012d", prefix, i), Cells: map[string]bases.CellIn{field: cell([]string{c1}, hlc(1, "a"))}})
		}
		p.apply(rec, ops...)
	}
	link(p.ord, "ord", "o_cust", 300)
	link(notes, "not", "n_cust", 400) // 700 linked rows, 400 of them in a base with no computed field
	jobsFor := func() int {
		var n int
		_ = p.w.s.App.DB().NewQuery("SELECT COUNT(*) FROM jobs WHERE type = 'basecalc'").Row(&n)
		return n
	}

	p.apply(p.cust, bases.Op{Op: "set", ID: c1, Cells: map[string]bases.CellIn{"c_name": cell("Renamed", hlc(2, "a"))}})
	if n := jobsFor(); n != 0 {
		t.Errorf("recompute jobs = %d: the plain base counted towards the inline limit", n)
	}
	raw, _ := json.Marshal(p.row(p.ord, "ord000000000299").Calc["o_cname"])
	if string(raw) != `["Renamed"]` {
		t.Errorf("lookup after an inline recompute = %s", raw)
	}

	// With 600 orders, an edit of the tier, which no order reads, still stays inline (no job for each linked base); an edit of the name, which they read, does not.
	link(p.ord, "orb", "o_cust", 300)
	if _, err := p.w.s.App.DB().NewQuery("DELETE FROM jobs").Execute(); err != nil {
		t.Fatal(err)
	}
	p.apply(p.cust, bases.Op{Op: "set", ID: c1, Cells: map[string]bases.CellIn{"c_tier": cell("gold", hlc(3, "a"))}})
	if n := jobsFor(); n != 0 {
		t.Errorf("an unread field sent the orders to a recompute job (%d)", n)
	}
	p.apply(p.cust, bases.Op{Op: "set", ID: c1, Cells: map[string]bases.CellIn{"c_name": cell("Again", hlc(4, "a"))}})
	if n := jobsFor(); n != 1 {
		t.Errorf("a read field over 500 dependents queued %d jobs, want 1", n)
	}
}
