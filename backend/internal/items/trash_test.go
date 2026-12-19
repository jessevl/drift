// @file trash_test.go
// @description Tests soft delete, restore (original parent, root fallback, name conflicts), purge, emptying, the expiry job with a fake clock, tasks, and workspace deletion.
package items

import (
	"net/http"
	"testing"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/types"
)

func count(t *testing.T, w *world, table, where string, params dbx.Params) int {
	t.Helper()
	var n int
	if err := w.app.DB().NewQuery("SELECT COUNT(*) FROM " + table + " WHERE " + where).Bind(params).Row(&n); err != nil {
		t.Fatal(err)
	}
	return n
}

func TestSoftDeleteAndRestore(t *testing.T) {
	w := newWorld(t)
	docs := w.add("", "Docs", types.TypeFolder)
	sub := w.add(docs.Id, "Sub", types.TypeFolder)
	page := w.add(sub.Id, "Note.dpage", types.TypePage)
	file := w.addFile(sub.Id, "a.bin", 500)
	assertCounters(t, w.app, w.ws.Id)

	deleted, err := SoftDelete(w.app, sub.Id)
	if err != nil {
		t.Fatal(err)
	}
	if deleted.Deleted == "" || deleted.DeletedRoot != sub.Id {
		t.Errorf("root = %+v", deleted)
	}
	for _, id := range []string{page.Id, file.Id} {
		if r := w.get(id); r.Deleted == "" || r.DeletedRoot != sub.Id {
			t.Errorf("descendant %s = %+v", id, r)
		}
	}
	if d := w.get(docs.Id); d.Size != 0 || d.NativeCount != 0 || d.LazyCount != 0 {
		t.Errorf("Docs after the delete = %+v, want empty", d)
	}
	assertCounters(t, w.app, w.ws.Id)

	t.Run("deleting twice or deleting a descendant of a trashed folder", func(t *testing.T) {
		_, err := SoftDelete(w.app, sub.Id)
		wantStatus(t, err, http.StatusNotFound)
		_, err = SoftDelete(w.app, page.Id)
		wantStatus(t, err, http.StatusNotFound)
	})
	t.Run("restoring a descendant is refused, the root restores everything", func(t *testing.T) {
		_, err := Restore(w.app, page.Id)
		wantStatus(t, err, http.StatusBadRequest)
		if _, err := Restore(w.app, sub.Id); err != nil {
			t.Fatal(err)
		}
		if r := w.get(page.Id); !r.live() || r.Path != "/"+docs.Id+"/"+sub.Id+"/" {
			t.Errorf("page after restore = %+v", r)
		}
		if d := w.get(docs.Id); d.Size < 500 || d.NativeCount != 1 {
			t.Errorf("Docs after restore = %+v", d)
		}
		assertCounters(t, w.app, w.ws.Id)
	})
	t.Run("restoring a live item", func(t *testing.T) {
		_, err := Restore(w.app, sub.Id)
		wantStatus(t, err, http.StatusNotFound)
	})
}

func TestRestoreFallsBackToTheRootWhenTheParentIsGone(t *testing.T) {
	w := newWorld(t)
	parent := w.add("", "Parent", types.TypeFolder)
	child := w.add(parent.Id, "Child", types.TypeFolder)
	deep := w.add(child.Id, "deep.dpage", types.TypePage)

	if _, err := SoftDelete(w.app, child.Id); err != nil {
		t.Fatal(err)
	}
	if _, err := SoftDelete(w.app, parent.Id); err != nil { // the original parent goes to the trash too
		t.Fatal(err)
	}
	w.add("", "Child", types.TypeFolder) // and the name is taken at the root

	restored, err := Restore(w.app, child.Id)
	if err != nil {
		t.Fatal(err)
	}
	if restored.Parent != "" || restored.Path != "/" || restored.Name != "Child (2)" {
		t.Errorf("restored = %+v", restored)
	}
	if d := w.get(deep.Id); !d.live() || d.Path != "/"+child.Id+"/" {
		t.Errorf("descendant path = %q, want it rewritten under the new location", d.Path)
	}
	assertCounters(t, w.app, w.ws.Id)

	// The parent still in the trash restores independently.
	if _, err := Restore(w.app, parent.Id); err != nil {
		t.Fatal(err)
	}
	assertCounters(t, w.app, w.ws.Id)
}

func TestRestoreToTheOriginalParentWithANameConflict(t *testing.T) {
	w := newWorld(t)
	folder := w.add("", "Docs", types.TypeFolder)
	page := w.add(folder.Id, "Plan.dpage", types.TypePage)
	if _, err := SoftDelete(w.app, page.Id); err != nil {
		t.Fatal(err)
	}
	w.add(folder.Id, "Plan.dpage", types.TypePage)
	restored, err := Restore(w.app, page.Id)
	if err != nil {
		t.Fatal(err)
	}
	if restored.Parent != folder.Id || restored.Name != "Plan (2).dpage" {
		t.Errorf("restored = %+v", restored)
	}
	assertCounters(t, w.app, w.ws.Id)
}

func TestPurgeAndEmptyTrash(t *testing.T) {
	w := newWorld(t)
	folder := w.add("", "F", types.TypeFolder)
	list := w.add(folder.Id, "L.dtasks", types.TypeTasks)
	task := core.NewRecord(mustCollection(t, w, "tasks"))
	task.Set("workspace", w.ws.Id)
	task.Set("list", list.Id)
	task.Set("title", "do it")
	if err := w.app.Save(task); err != nil {
		t.Fatal(err)
	}
	other := w.add("", "Keep.dpage", types.TypePage)
	gone1 := w.add("", "g1.dpage", types.TypePage)
	gone2 := w.add("", "g2.dpage", types.TypePage)

	t.Run("tasks follow their list into the trash and back", func(t *testing.T) {
		if _, err := SoftDelete(w.app, folder.Id); err != nil {
			t.Fatal(err)
		}
		// The task row stays, but its list is trashed: views must join on a live list.
		if n := count(t, w, "tasks t JOIN items i ON i.id = t.list", "i.deleted = ''", nil); n != 0 {
			t.Errorf("%d tasks are visible while their list is in the trash", n)
		}
		if _, err := Restore(w.app, folder.Id); err != nil {
			t.Fatal(err)
		}
		if n := count(t, w, "tasks t JOIN items i ON i.id = t.list", "i.deleted = ''", nil); n != 1 {
			t.Errorf("%d tasks visible after restore", n)
		}
	})

	t.Run("purging a live item is refused", func(t *testing.T) {
		wantStatus(t, PurgeRoot(w.app, other.Id), http.StatusNotFound)
	})
	t.Run("purge removes the subtree and its dependents", func(t *testing.T) {
		if _, err := SoftDelete(w.app, folder.Id); err != nil {
			t.Fatal(err)
		}
		if err := PurgeRoot(w.app, folder.Id); err != nil {
			t.Fatal(err)
		}
		if count(t, w, "items", "id IN ({:a},{:b})", dbx.Params{"a": folder.Id, "b": list.Id}) != 0 {
			t.Error("items survived the purge")
		}
		if count(t, w, "tasks", "id = {:id}", dbx.Params{"id": task.Id}) != 0 {
			t.Error("the task of a purged list survived")
		}
		if count(t, w, "items", "id = {:id}", dbx.Params{"id": other.Id}) != 1 {
			t.Error("the purge removed an unrelated item")
		}
	})
	t.Run("emptying the trash", func(t *testing.T) {
		for _, id := range []string{gone1.Id, gone2.Id} {
			if _, err := SoftDelete(w.app, id); err != nil {
				t.Fatal(err)
			}
		}
		n, err := EmptyTrash(w.app, w.ws.Id)
		if err != nil || n != 2 {
			t.Fatalf("purged %d, err %v", n, err)
		}
		if count(t, w, "items", "workspace = {:ws} AND deleted != ''", dbx.Params{"ws": w.ws.Id}) != 0 {
			t.Error("trash is not empty")
		}
	})
	assertCounters(t, w.app, w.ws.Id)
}

// An item trashed earlier inside a folder that is trashed later keeps its own root: purging the outer root leaves it.
func TestPurgeOfAnOuterRootKeepsAnEarlierTrashedItem(t *testing.T) {
	w := newWorld(t)
	outer := w.add("", "Outer", types.TypeFolder)
	inner := w.add(outer.Id, "Inner", types.TypeFolder)
	early := w.add(inner.Id, "Early.dpage", types.TypePage)
	late := w.add(outer.Id, "Late.dpage", types.TypePage)
	if _, err := SoftDelete(w.app, early.Id); err != nil {
		t.Fatal(err)
	}
	if _, err := SoftDelete(w.app, outer.Id); err != nil {
		t.Fatal(err)
	}
	if err := PurgeRoot(w.app, outer.Id); err != nil {
		t.Fatal(err)
	}
	if n := count(t, w, "items", "id IN ({:a},{:b},{:c})", dbx.Params{"a": outer.Id, "b": inner.Id, "c": late.Id}); n != 0 {
		t.Errorf("%d items of the outer subtree survived", n)
	}
	if n := count(t, w, "items", "id = {:id}", dbx.Params{"id": early.Id}); n != 1 {
		t.Error("the earlier trashed item was purged with the outer root")
	}
}

func mustCollection(t *testing.T, w *world, name string) *core.Collection {
	t.Helper()
	c, err := w.app.FindCollectionByNameOrId(name)
	if err != nil {
		t.Fatal(err)
	}
	return c
}

func TestPurgeJobUsesTheRetentionPeriod(t *testing.T) {
	w := newWorld(t)
	old := w.add("", "old.dpage", types.TypePage)
	recent := w.add("", "recent.dpage", types.TypePage)
	nested := w.add(w.add("", "Dir", types.TypeFolder).Id, "n.dpage", types.TypePage)

	clock := time.Date(2026, 6, 1, 12, 0, 0, 0, time.UTC)
	defer func(orig func() time.Time) { now = orig }(now)

	now = func() time.Time { return clock.Add(-40 * 24 * time.Hour) }
	for _, id := range []string{old.Id, nested.Id} {
		if _, err := SoftDelete(w.app, id); err != nil {
			t.Fatal(err)
		}
	}
	now = func() time.Time { return clock.Add(-10 * 24 * time.Hour) }
	if _, err := SoftDelete(w.app, recent.Id); err != nil {
		t.Fatal(err)
	}

	now = func() time.Time { return clock }
	purged, err := PurgeExpired(w.app, dbTime(now().Add(-TrashRetention*time.Second)))
	if err != nil {
		t.Fatal(err)
	}
	if purged != 2 {
		t.Errorf("purged %d roots, want 2", purged)
	}
	for id, want := range map[string]int{old.Id: 0, nested.Id: 0, recent.Id: 1} {
		if got := count(t, w, "items", "id = {:id}", dbx.Params{"id": id}); got != want {
			t.Errorf("item %s: %d rows, want %d", id, got, want)
		}
	}

	// A day later the recent one has not expired either; 31 days later it has.
	now = func() time.Time { return clock.Add(24 * time.Hour) }
	if n, _ := PurgeExpired(w.app, dbTime(now().Add(-TrashRetention*time.Second))); n != 0 {
		t.Errorf("purged %d too early", n)
	}
	now = func() time.Time { return clock.Add(21 * 24 * time.Hour) }
	if n, _ := PurgeExpired(w.app, dbTime(now().Add(-TrashRetention*time.Second))); n != 1 {
		t.Errorf("purged %d at expiry, want 1", n)
	}
}

func TestPurgeJobIsScheduled(t *testing.T) {
	w := newWorld(t)
	found := false
	for _, job := range w.app.Cron().Jobs() {
		found = found || job.Id() == "drift_trash_purge"
	}
	if !found {
		t.Fatal("the daily purge job is not registered with the cron scheduler")
	}
}

func TestDeletingAWorkspaceRemovesItsItems(t *testing.T) {
	w := newWorld(t)
	docs := w.add("", "Docs", types.TypeFolder)
	list := w.add(docs.Id, "L.dtasks", types.TypeTasks)
	task := core.NewRecord(mustCollection(t, w, "tasks"))
	task.Set("workspace", w.ws.Id)
	task.Set("list", list.Id)
	task.Set("title", "t")
	if err := w.app.Save(task); err != nil {
		t.Fatal(err)
	}
	survivor := newOtherWorkspace(t, w)
	if _, err := SoftDelete(w.app, w.add("", "trashed.dpage", types.TypePage).Id); err != nil {
		t.Fatal(err)
	}

	if err := w.app.Delete(w.ws); err != nil {
		t.Fatal(err)
	}
	if n := count(t, w, "items", "workspace = {:ws}", dbx.Params{"ws": w.ws.Id}); n != 0 {
		t.Errorf("%d items left (including trash)", n)
	}
	if n := count(t, w, "tasks", "workspace = {:ws}", dbx.Params{"ws": w.ws.Id}); n != 0 {
		t.Errorf("%d tasks left", n)
	}
	if n := count(t, w, "items", "workspace = {:ws}", dbx.Params{"ws": survivor}); n != 6 {
		t.Errorf("another workspace has %d items, want its 6 system items", n)
	}
}

func TestTaskRules(t *testing.T) {
	w := newWorld(t)
	list := w.add("", "L.dtasks", types.TypeTasks)
	other := w.add("", "M.dtasks", types.TypeTasks)
	page := w.add("", "P.dpage", types.TypePage)
	newTask := func(list string) error {
		task := core.NewRecord(mustCollection(t, w, "tasks"))
		task.Set("workspace", w.ws.Id)
		task.Set("list", list)
		task.Set("title", "x")
		return w.app.Save(task)
	}
	if err := newTask(list.Id); err != nil {
		t.Fatal(err)
	}
	wantStatus(t, newTask(page.Id), http.StatusBadRequest)
	wantStatus(t, newTask("nope"), http.StatusBadRequest)
	if _, err := SoftDelete(w.app, other.Id); err != nil {
		t.Fatal(err)
	}
	wantStatus(t, newTask(other.Id), http.StatusBadRequest)

	// A list of another workspace is not acceptable either.
	otherWS := newOtherWorkspace(t, w)
	var foreign string
	_ = w.app.DB().NewQuery("SELECT id FROM items WHERE workspace = {:ws} AND type = 'tasks'").Bind(dbx.Params{"ws": otherWS}).Row(&foreign)
	wantStatus(t, newTask(foreign), http.StatusBadRequest)

	// Moving a task to another list is an update of `list`.
	moved := core.NewRecord(mustCollection(t, w, "tasks"))
	moved.Set("workspace", w.ws.Id)
	moved.Set("list", list.Id)
	moved.Set("title", "m")
	if err := w.app.Save(moved); err != nil {
		t.Fatal(err)
	}
	target := w.add("", "N.dtasks", types.TypeTasks)
	moved.Set("list", target.Id)
	if err := w.app.Save(moved); err != nil {
		t.Fatal(err)
	}
	moved.Set("list", page.Id)
	wantStatus(t, w.app.Save(moved), http.StatusBadRequest)
}
