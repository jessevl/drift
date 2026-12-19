// @file hotindex_group_test.go
// @description Tests that a grouped query queues the hot index of its group field on the first use, while a sort or filter still waits for the third.
package bases_test

import (
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/bases"
	"drift/internal/jobs"
)

func pendingIndexJobs(t *testing.T, w *world) []string {
	t.Helper()
	var targets []string
	if err := w.s.App.DB().NewQuery("SELECT target FROM jobs WHERE type = {:t} ORDER BY target").Bind(dbx.Params{"t": bases.HotIndexJob}).Column(&targets); err != nil {
		t.Fatal(err)
	}
	return targets
}

func TestGroupedQueryQueuesTheHotIndexOnFirstUse(t *testing.T) {
	w := newWorld(t)
	w.seed()
	jobs.New(w.s.App, 1)
	big := w.base0()
	big.RowCount = 10_000 // the size from which indexes are considered
	group := bases.AggregateRequest{GroupBy: []bases.GroupSpec{{Field: "f_stat"}}}
	if _, err := bases.Aggregate(w.s.App, big, w.user.Id, group); err != nil {
		t.Fatal(err)
	}
	want := w.base.Id + ":f_stat"
	if got := pendingIndexJobs(t, w); len(got) != 1 || got[0] != want {
		t.Fatalf("after one grouped query the queued jobs are %v, want [%s]", got, want)
	}
	// The same group again queues nothing more; a first sort on another field still waits for its third use.
	if _, err := bases.Aggregate(w.s.App, big, w.user.Id, group); err != nil {
		t.Fatal(err)
	}
	sorted := bases.QueryRequest{Sorts: &[]bases.Sort{{Field: "f_qty", Dir: "desc"}}}
	if _, err := bases.Query(w.s.App, big, w.user.Id, sorted); err != nil {
		t.Fatal(err)
	}
	if got := pendingIndexJobs(t, w); len(got) != 1 {
		t.Fatalf("queued jobs = %v", got)
	}
}
