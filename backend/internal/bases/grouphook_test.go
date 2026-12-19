// @file grouphook_test.go
// @description Tests that saving a view with a new group field queues the hot index of that field.
package bases_test

import (
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/jobs"
)

func TestSavingAViewWithAGroupFieldQueuesTheHotIndex(t *testing.T) {
	w := newWorld(t)
	jobs.New(w.s.App, 1)
	if _, err := w.s.App.DB().NewQuery("UPDATE items SET meta = json_set(COALESCE(meta, '{}'), '$.rowCount', 10000) WHERE id = {:id}").Bind(dbx.Params{"id": w.base.Id}).Execute(); err != nil {
		t.Fatal(err)
	}
	rec, err := w.s.App.FindRecordById("items", w.base.Id)
	if err != nil {
		t.Fatal(err)
	}
	// A save that changes nothing about the groups queues nothing.
	rec.Set("name", "Budget 2.dbase")
	if err := w.s.App.Save(rec); err != nil {
		t.Fatal(err)
	}
	if got := pendingIndexJobs(t, w); len(got) != 0 {
		t.Fatalf("queued jobs = %v", got)
	}
	rec.Set("doc", strings.Replace(testDoc, `"groups":[]`, `"groups":[{"field":"f_stat","dir":"asc"}]`, 1))
	if err := w.s.App.Save(rec); err != nil {
		t.Fatal(err)
	}
	want := w.base.Id + ":f_stat"
	if got := pendingIndexJobs(t, w); len(got) != 1 || got[0] != want {
		t.Fatalf("after grouping a view the queued jobs are %v, want [%s]", got, want)
	}
}
