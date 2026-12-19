// @file points_test.go
// @description Tests of the scatter points request of /aggregate: rows with both numbers, group and size columns, the cap, bad fields and the id-cut sample of a big base.
package bases_test

import (
	"fmt"
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/bases"
)

func TestAggregatePoints(t *testing.T) {
	w := newWorld(t)
	w.seed()
	res, err := bases.Aggregate(w.s.App, w.base0(), w.user.Id, bases.AggregateRequest{Points: &bases.PointsSpec{X: "f_qty", Y: "f_qty", Group: "f_stat", Size: "f_qty"}})
	if err != nil {
		t.Fatal(err)
	}
	if len(res.Points) != 4 || res.Truncated { // Cherry has no quantity
		t.Fatalf("points = %v truncated=%v", res.Points, res.Truncated)
	}
	sum := 0.0
	for _, p := range res.Points {
		sum += p[0].(float64)
		if p[3].(float64) != p[0].(float64) {
			t.Errorf("size %v != x %v", p[3], p[0])
		}
	}
	if sum != 20 {
		t.Errorf("sum of x = %v", sum)
	}

	res, _ = bases.Aggregate(w.s.App, w.base0(), w.user.Id, bases.AggregateRequest{Limit: 2, Points: &bases.PointsSpec{X: "f_qty", Y: "f_qty"}})
	if len(res.Points) != 2 || !res.Truncated {
		t.Errorf("capped points = %d truncated=%v", len(res.Points), res.Truncated)
	}
	if _, err := bases.Aggregate(w.s.App, w.base0(), w.user.Id, bases.AggregateRequest{Points: &bases.PointsSpec{X: "f_name", Y: "f_qty"}}); err == nil {
		t.Error("a text field on the x axis was accepted")
	}
}

// In a big base the sample reads only the rows below an id cut, and still answers the first rows by id; when the cut
// keeps too few rows (a narrow filter), the statement runs again without it.
func TestAggregatePointsSampleIsTheFirstRowsByID(t *testing.T) {
	w := newWorld(t)
	var ops []bases.Op
	for i := 0; i < 160; i++ {
		ops = append(ops, bases.Op{Op: "create", Cells: map[string]bases.CellIn{"f_qty": cell(i, hlc(1, "aa")), "f_done": cell(i%40 == 0, hlc(1, "aa"))}})
	}
	w.apply(ops...)
	if cut, ok := bases.SampleCutForTest(160, 10); !ok || cut >= "9" {
		t.Fatalf("cut = %q %v", cut, ok)
	}
	if _, ok := bases.SampleCutForTest(25, 10); ok {
		t.Error("a small base is cut")
	}
	for _, filter := range []*bases.Filter{nil, {Field: "f_done", Op: "checked"}} {
		res, err := bases.AggregateUncachedForTest(w.s.App, w.base0(), w.user.Id, bases.AggregateRequest{Limit: 10, Filter: filter, Points: &bases.PointsSpec{X: "f_qty", Y: "f_qty"}})
		if err != nil {
			t.Fatal(err)
		}
		cond := ""
		if filter != nil {
			cond = " AND json_extract(data, '$.\"f_done\"') = 1"
		}
		var want []float64
		if err := w.s.App.DB().NewQuery("SELECT json_extract(data, '$.\"f_qty\"') FROM base_rows WHERE base = {:b} AND deleted = ''" + cond + " ORDER BY id LIMIT 10").Bind(dbx.Params{"b": w.base.Id}).Column(&want); err != nil {
			t.Fatal(err)
		}
		got := make([]float64, len(res.Points))
		for i, p := range res.Points {
			got[i] = p[0].(float64)
		}
		if fmt.Sprint(got) != fmt.Sprint(want) {
			t.Errorf("filter %v: sample %v, first rows by id %v", filter, got, want)
		}
	}
}
