// @file recount_test.go
// @description Tests the production recount against the incremental counters and the test oracle.
package items

import (
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/types"
)

func TestRecountAgreesWithIncrementalCountersAndRepairsDamage(t *testing.T) {
	w := newWorld(t)
	a := w.add("", "A", types.TypeFolder)
	b := w.add(a.Id, "B", types.TypeFolder)
	w.add(b.Id, "Page.dpage", types.TypePage)
	w.addFile(b.Id, "file.bin", 700)
	w.addFile(a.Id, "other.bin", 30)
	w.add("", "Empty", types.TypeFolder)

	if bad, err := CheckCounters(w.app, w.ws.Id); err != nil || len(bad) != 0 {
		t.Fatalf("incremental counters differ from the recount: %v %+v", err, bad)
	}
	if n, err := Recount(w.app, w.ws.Id); err != nil || n != 0 {
		t.Fatalf("recount changed %d folders (%v), want 0", n, err)
	}
	assertCounters(t, w.app, w.ws.Id)

	// Damage the counters; the recount finds and repairs exactly those folders.
	if _, err := w.app.DB().NewQuery("UPDATE items SET size = 5, nativeCount = 9, lazyCount = 9, childCount = 9 WHERE id IN ({:a}, {:b})").
		Bind(dbx.Params{"a": a.Id, "b": b.Id}).Execute(); err != nil {
		t.Fatal(err)
	}
	bad, err := CheckCounters(w.app, w.ws.Id)
	if err != nil || len(bad) != 2 {
		t.Fatalf("check found %d mismatches (%v), want 2", len(bad), err)
	}
	if n, err := Recount(w.app, w.ws.Id); err != nil || n != 2 {
		t.Fatalf("recount changed %d folders (%v), want 2", n, err)
	}
	assertCounters(t, w.app, w.ws.Id)
}
