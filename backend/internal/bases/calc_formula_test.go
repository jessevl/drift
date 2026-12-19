// @file calc_formula_test.go
// @description Tests of the formula features of computed cells: result types and volatility stored on the fields by the document hook, a date result read back as a date, formulas that reach into related rows (dot access, sumIf), conditional rollups, rollups that convert values like the formula functions, and today() in the base's time zone.
package bases_test

import (
	"encoding/json"
	"strings"
	"testing"
	"time"

	"drift/internal/bases"
)

// fieldConfig reads a field's stored config from a base document.
func fieldConfig(t *testing.T, p *pair, baseID, field string) map[string]any {
	t.Helper()
	b, err := bases.LoadBase(p.w.s.App.DB(), baseID)
	if err != nil {
		t.Fatal(err)
	}
	var cfg map[string]any
	_ = json.Unmarshal(b.Doc.Fields[field].Config, &cfg)
	return cfg
}

func TestResultTypesAreStoredOnComputedFields(t *testing.T) {
	p := newPair(t)
	doc := strings.Replace(ordersDoc(p.cust.Id), `"o_label":`, `"o_due":{"id":"o_due","name":"Due","type":"formula","config":{"expression":"dateAdd(today(), 7, \"days\")"}},
 "o_late":{"id":"o_late","name":"Late","type":"formula","config":{"expression":"{Due} < today()"}},
 "o_label":`, 1)
	doc = strings.Replace(doc, `"o_loop"]`, `"o_loop","o_due","o_late"]`, 1)
	if err := p.setDoc(p.ord, doc); err != nil {
		t.Fatal(err)
	}
	want := map[string]string{"o_tax": "number", "o_label": "text", "o_cname": "list", "o_due": "date", "o_late": "boolean"}
	for field, rt := range want {
		if got := fieldConfig(t, p, p.ord.Id, field)["resultType"]; got != rt {
			t.Errorf("%s resultType = %v, want %s", field, got, rt)
		}
	}
	if fieldConfig(t, p, p.ord.Id, "o_due")["volatile"] != true || fieldConfig(t, p, p.ord.Id, "o_late")["volatile"] != true {
		t.Error("formulas that read today() (directly or through another formula) are volatile")
	}
	if _, ok := fieldConfig(t, p, p.ord.Id, "o_tax")["volatile"]; ok {
		t.Error("a formula without now() or today() is not volatile")
	}
	if got := fieldConfig(t, p, p.cust.Id, "c_total")["resultType"]; got != "number" {
		t.Errorf("a sum rollup is a number, got %v", got)
	}
}

func TestDateResultsReadBackAsDates(t *testing.T) {
	p := newPair(t)
	doc := strings.Replace(ordersDoc(p.cust.Id), `"o_label":`, `"o_when":{"id":"o_when","name":"When","type":"formula","config":{"expression":"date(2026, 3, 1)"}},
 "o_start":{"id":"o_start","name":"Start","type":"formula","config":{"expression":"dateStart({When})"}},
 "o_label":`, 1)
	if err := p.setDoc(p.ord, doc); err != nil {
		t.Fatal(err)
	}
	p.apply(p.ord, bases.Op{Op: "create", ID: o1, Cells: map[string]bases.CellIn{"o_name": cell("Pens", hlc(1, "a"))}})
	if got := calcOf(p.row(p.ord, o1), "o_start"); got != `"2026-03-01"` {
		t.Errorf("dateStart of a stored date result = %s", got)
	}
}

func TestFormulasReachIntoRelatedRows(t *testing.T) {
	p := newPair(t)
	doc := strings.Replace(customersDoc(p.ord.Id), `"c_count":`, `"c_big":{"id":"c_big","name":"Big","type":"formula","config":{"expression":"{Orders}.filter(o => o.Amount > 60).sum(o => o.Amount)"}},
 "c_sumif":{"id":"c_sumif","name":"SumIf","type":"formula","config":{"expression":"sumIf({Orders}, o => o.Name != \"Ink\", o => o.Tax)"}},
 "c_where":{"id":"c_where","name":"Where","type":"rollup","config":{"relation":"c_orders","field":"o_amount","agg":"sum","where":"{Amount} >= 100"}},
 "c_cwhere":{"id":"c_cwhere","name":"Count where","type":"rollup","config":{"relation":"c_orders","agg":"count","where":"{Name} = \"Ink\""}},
 "c_count":`, 1)
	if err := p.setDoc(p.cust, doc); err != nil {
		t.Fatal(err)
	}
	p.apply(p.cust, bases.Op{Op: "create", ID: c1, Cells: map[string]bases.CellIn{"c_name": cell("Acme", hlc(1, "a"))}})
	p.apply(p.ord,
		bases.Op{Op: "create", ID: o1, Cells: map[string]bases.CellIn{"o_name": cell("Pens", hlc(1, "a")), "o_amount": cell(100, hlc(1, "a")), "o_cust": cell([]string{c1}, hlc(1, "a"))}},
		bases.Op{Op: "create", ID: o2, Cells: map[string]bases.CellIn{"o_name": cell("Ink", hlc(1, "a")), "o_amount": cell(50, hlc(1, "a")), "o_cust": cell([]string{c1}, hlc(1, "a"))}},
	)
	c := p.row(p.cust, c1)
	for field, want := range map[string]string{"c_big": "100", "c_sumif": "10", "c_where": "100", "c_cwhere": "1"} {
		if got := calcOf(c, field); got != want {
			t.Errorf("%s = %s, want %s", field, got, want)
		}
	}
	// Editing a related row recomputes the formulas that reach into it.
	p.apply(p.ord, bases.Op{Op: "set", ID: o2, Cells: map[string]bases.CellIn{"o_amount": cell(70, hlc(2, "a"))}})
	if got := calcOf(p.row(p.cust, c1), "c_big"); got != "170" {
		t.Errorf("after the edit c_big = %s", got)
	}
}

func TestRollupsConvertLikeFormulas(t *testing.T) {
	p := newPair(t)
	doc := strings.Replace(ordersDoc(p.cust.Id), `"o_label":`, `"o_when":{"id":"o_when","name":"When","type":"text"},
 "o_label":`, 1)
	if err := p.setDoc(p.ord, doc); err != nil {
		t.Fatal(err)
	}
	cdoc := strings.Replace(customersDoc(p.ord.Id), `"c_count":`, `"c_names":{"id":"c_names","name":"Names","type":"rollup","config":{"relation":"c_orders","field":"o_name","agg":"sum"}},
 "c_first":{"id":"c_first","name":"First","type":"rollup","config":{"relation":"c_orders","field":"o_when","agg":"earliest"}},
 "c_count":`, 1)
	if err := p.setDoc(p.cust, cdoc); err != nil {
		t.Fatal(err)
	}
	p.apply(p.cust, bases.Op{Op: "create", ID: c1, Cells: map[string]bases.CellIn{"c_name": cell("Acme", hlc(1, "a"))}})
	p.apply(p.ord,
		bases.Op{Op: "create", ID: o1, Cells: map[string]bases.CellIn{"o_name": cell("12", hlc(1, "a")), "o_when": cell("not a date", hlc(1, "a")), "o_cust": cell([]string{c1}, hlc(1, "a"))}},
		bases.Op{Op: "create", ID: o2, Cells: map[string]bases.CellIn{"o_name": cell("30", hlc(1, "a")), "o_when": cell("2026-05-01", hlc(1, "a")), "o_cust": cell([]string{c1}, hlc(1, "a"))}},
	)
	c := p.row(p.cust, c1)
	if got := calcOf(c, "c_names"); got != "42" {
		t.Errorf("a sum rollup reads numeric text as sum() does: %s", got)
	}
	if got := calcOf(c, "c_first"); got != `"2026-05-01"` {
		t.Errorf("earliest skips text that is not a date: %s", got)
	}
}

func TestTodayFollowsTheBaseTimeZone(t *testing.T) {
	p := newPair(t)
	restore := bases.SetClockForTest(func() time.Time { return time.Date(2026, 10, 19, 23, 30, 0, 0, time.UTC) })
	defer restore()
	doc := strings.Replace(ordersDoc(p.cust.Id), `"version":1,`, `"version":1,"timeZone":"Asia/Tokyo",`, 1)
	doc = strings.Replace(doc, `{o_amount} * 0.1`, `today()`, 1)
	if err := p.setDoc(p.ord, doc); err != nil {
		t.Fatal(err)
	}
	p.apply(p.ord, bases.Op{Op: "create", ID: o1, Cells: map[string]bases.CellIn{"o_name": cell("Pens", hlc(1, "a"))}})
	if got := calcOf(p.row(p.ord, o1), "o_tax"); got != `"2026-10-20"` {
		t.Errorf("today() in Tokyo = %s", got)
	}
}

func TestVolatileFormulasAreRecomputedAfterMidnightInTheBaseZone(t *testing.T) {
	p := newPair(t)
	doc := strings.Replace(ordersDoc(p.cust.Id), `"version":1,`, `"version":1,"timeZone":"Asia/Tokyo",`, 1)
	doc = strings.Replace(doc, `{o_amount} * 0.1`, `today()`, 1)
	if err := p.setDoc(p.ord, doc); err != nil {
		t.Fatal(err)
	}
	queued := func() int {
		var n int
		_ = p.w.s.App.DB().NewQuery("SELECT COUNT(*) FROM jobs WHERE type = 'basecalc' AND target = {:t}").Bind(map[string]any{"t": p.ord.Id}).Row(&n)
		return n
	}
	before := queued()
	// 15:30 UTC is half past midnight in Tokyo; the customers base has no volatile formula.
	n, err := bases.EnqueueVolatile(p.w.s.App, time.Date(2026, 10, 19, 15, 30, 0, 0, time.UTC))
	if err != nil || n != 1 || queued() != before+1 {
		t.Fatalf("after midnight in Tokyo: queued %d (%v), jobs %d -> %d", n, err, before, queued())
	}
	if n, _ := bases.EnqueueVolatile(p.w.s.App, time.Date(2026, 10, 19, 3, 30, 0, 0, time.UTC)); n != 0 {
		t.Errorf("at noon in Tokyo nothing is queued, got %d", n)
	}
}

func TestReverseLinksOfAChunkUseTheTargetIndex(t *testing.T) {
	p := newPair(t)
	var plan []struct {
		Detail string `db:"detail"`
	}
	err := p.w.s.App.DB().NewQuery("EXPLAIN QUERY PLAN " + bases.ReverseLinksSQLForTest()).
		Bind(map[string]any{"b": p.ord.Id, "f": "o_cust", "t0": c1, "t1": c2}).All(&plan)
	if err != nil {
		t.Fatal(err)
	}
	text := ""
	for _, r := range plan {
		text += r.Detail + "\n"
	}
	if !strings.Contains(text, "idx_base_links_target") && !strings.Contains(text, "PRIMARY KEY") {
		t.Errorf("the reverse links of a chunk are read without an index:\n%s", text)
	}
	if strings.Contains(text, "SCAN l") || strings.Contains(text, "SCAN base_links") {
		t.Errorf("the reverse links of a chunk scan the link table:\n%s", text)
	}
}
