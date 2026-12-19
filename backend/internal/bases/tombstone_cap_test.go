// @file tombstone_cap_test.go
// @description Tests that the tombstones of cleaned relation cells are capped per base between purges (the oldest go first) and that the cap's count reads a range of the key.
package bases_test

import (
	"fmt"
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/bases"
)

func TestTombstonesAreCappedPerBase(t *testing.T) {
	p := newPair(t)
	db := p.w.s.App.DB()
	// A base that already holds more tombstones than the cap (their targets are long gone, so they are the oldest).
	err := p.w.s.App.RunInTransaction(func(tx core.App) error {
		for i := 0; i < bases.MaxTombstones+50; i++ {
			if _, err := tx.DB().NewQuery("INSERT INTO base_links (base, field, source, target, kind) VALUES ({:b}, '~o_cust', {:s}, {:t}, 'x')").
				Bind(dbx.Params{"b": p.ord.Id, "s": fmt.Sprintf("src%012d", i), "t": fmt.Sprintf("gone%011d", i)}).Execute(); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}

	p.apply(p.cust, bases.Op{Op: "create", ID: c1, Cells: map[string]bases.CellIn{"c_name": cell("Acme", hlc(1, "a"))}})
	p.apply(p.ord, bases.Op{Op: "create", ID: o1, Cells: map[string]bases.CellIn{"o_name": cell("Pens", hlc(1, "a")), "o_cust": cell([]string{c1}, hlc(1, "a"))}})
	p.apply(p.cust, bases.Op{Op: "delete", ID: c1, HLC: hlc(5, "a")})

	var n, fresh int
	if err := db.NewQuery("SELECT COUNT(*) FROM base_links WHERE base = {:b} AND kind = 'x'").Bind(dbx.Params{"b": p.ord.Id}).Row(&n); err != nil {
		t.Fatal(err)
	}
	if n != bases.MaxTombstones {
		t.Errorf("tombstones after the cap = %d, want %d", n, bases.MaxTombstones)
	}
	if err := db.NewQuery("SELECT COUNT(*) FROM base_links WHERE base = {:b} AND kind = 'x' AND target = {:t}").Bind(dbx.Params{"b": p.ord.Id, "t": c1}).Row(&fresh); err != nil || fresh != 1 {
		t.Errorf("the newest tombstone was dropped: %d %v", fresh, err)
	}
}

func TestTombstoneCountUsesTheKey(t *testing.T) {
	p := newPair(t)
	var plan []struct {
		Detail string `db:"detail"`
	}
	err := p.w.s.App.DB().NewQuery("EXPLAIN QUERY PLAN SELECT COUNT(*) FROM base_links WHERE base = {:b} AND field >= '~' AND kind = 'x'").Bind(dbx.Params{"b": p.ord.Id}).All(&plan)
	if err != nil {
		t.Fatal(err)
	}
	text := ""
	for _, r := range plan {
		text += r.Detail + "\n"
	}
	if !strings.Contains(text, "SEARCH") || strings.Contains(text, "SCAN") {
		t.Errorf("plan = %s", text)
	}
}
