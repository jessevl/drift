// @file copy_test.go
// @description Tests deep copies: folders, native documents, task rows, name suffixes, rejections (files, size, cycles) and counters.
package items

import (
	"net/http"
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/types"
)

func TestCopyFolderDeeply(t *testing.T) {
	w := newWorld(t)
	src := w.add("", "Project", types.TypeFolder)
	sub := w.add(src.Id, "Sub", types.TypeFolder)
	page := w.add(sub.Id, "Plan.dpage", types.TypePage)
	page.Set("doc", `{"b":{"type":"Paragraph","value":[{"children":[{"text":"the plan"}]}],"meta":{"order":0}}}`)
	if err := w.app.Save(page); err != nil {
		t.Fatal(err)
	}
	board := w.add(src.Id, "Map.dboard", types.TypeWhiteboard)
	list := w.add(sub.Id, "Todo.dtasks", types.TypeTasks)
	for _, title := range []string{"one", "two"} {
		task := core.NewRecord(mustCollection(t, w, "tasks"))
		task.Set("workspace", w.ws.Id)
		task.Set("list", list.Id)
		task.Set("title", title)
		if err := w.app.Save(task); err != nil {
			t.Fatal(err)
		}
	}
	dest := w.add("", "Archive", types.TypeFolder)
	_ = board

	created, err := Copy(w.app, w.user.Id, []string{src.Id}, dest.Id)
	if err != nil {
		t.Fatal(err)
	}
	if len(created) != 1 {
		t.Fatalf("created %v", created)
	}
	copy := w.get(created[0])
	if copy.Name != "Project" || copy.Parent != dest.Id || copy.Path != w.get(dest.Id).childPath() || copy.ID == src.Id {
		t.Errorf("copy = %+v", copy)
	}
	srcNow := w.get(src.Id)
	if copy.Size != srcNow.Size || copy.NativeCount != srcNow.NativeCount || copy.LazyCount != srcNow.LazyCount {
		t.Errorf("copy counters %+v differ from the source %+v", copy, srcNow)
	}

	// The subtree is duplicated with new ids and consistent paths; documents match.
	var rows []struct {
		ID     string `db:"id"`
		Name   string `db:"name"`
		Path   string `db:"path"`
		Parent string `db:"parent"`
		Doc    string `db:"doc"`
	}
	err = w.app.DB().NewQuery(`SELECT id, name, path, parent, COALESCE(doc, '') AS doc FROM items WHERE workspace = {:ws} AND path >= {:p} AND path < {:e} ORDER BY path, name`).
		Bind(dbx.Params{"ws": w.ws.Id, "p": copy.childPath(), "e": prefixEnd(copy.childPath())}).All(&rows)
	if err != nil {
		t.Fatal(err)
	}
	if len(rows) != 4 { // Sub, Map.dboard, Plan.dpage, Todo.dtasks
		t.Fatalf("%d descendants copied, want 4: %+v", len(rows), rows)
	}
	for _, r := range rows {
		if r.ID == sub.Id || r.ID == page.Id || r.ID == list.Id {
			t.Errorf("%s reuses a source id", r.Name)
		}
		if r.Path != copy.childPath() && r.Path[:len(copy.childPath())] != copy.childPath() {
			t.Errorf("%s has path %q outside the copy", r.Name, r.Path)
		}
	}
	var copiedText string
	if err := w.app.DB().NewQuery(`SELECT docText FROM items WHERE workspace = {:ws} AND name = 'Plan.dpage' AND id != {:src}`).
		Bind(dbx.Params{"ws": w.ws.Id, "src": page.Id}).Row(&copiedText); err != nil {
		t.Fatal(err)
	}
	if copiedText != "the plan" {
		t.Errorf("copied page docText = %q", copiedText)
	}

	// Task rows are duplicated and point at the copied list.
	var newList string
	_ = w.app.DB().NewQuery(`SELECT id FROM items WHERE workspace = {:ws} AND name = 'Todo.dtasks' AND id != {:src}`).Bind(dbx.Params{"ws": w.ws.Id, "src": list.Id}).Row(&newList)
	if n := count(t, w, "tasks", "list = {:l}", dbx.Params{"l": newList}); n != 2 {
		t.Errorf("copied list has %d tasks, want 2", n)
	}
	if n := count(t, w, "tasks", "list = {:l}", dbx.Params{"l": list.Id}); n != 2 {
		t.Errorf("the source list has %d tasks, want its 2", n)
	}

	// Copying changes the destination's counters by the copy's totals.
	if d := w.get(dest.Id); d.Size != copy.Size || d.NativeCount != copy.NativeCount {
		t.Errorf("Archive = %+v", d)
	}
	assertCounters(t, w.app, w.ws.Id)
}

func TestCopySuffixesTheName(t *testing.T) {
	w := newWorld(t)
	page := w.add("", "Budget.dpage", types.TypePage)
	folder := w.add("", "Docs", types.TypeFolder)

	ids, err := Copy(w.app, "", []string{page.Id, folder.Id}, "")
	if err != nil {
		t.Fatal(err)
	}
	if w.get(ids[0]).Name != "Budget (2).dpage" || w.get(ids[1]).Name != "Docs (2)" {
		t.Errorf("names: %q %q", w.get(ids[0]).Name, w.get(ids[1]).Name)
	}
	ids, _ = Copy(w.app, "", []string{page.Id}, "root")
	if w.get(ids[0]).Name != "Budget (3).dpage" {
		t.Errorf("second copy = %q", w.get(ids[0]).Name)
	}
	assertCounters(t, w.app, w.ws.Id)
}

func TestCopyPageFolderKeepsItsIndex(t *testing.T) {
	w := newWorld(t)
	page := w.add("", "Budget.dpage", types.TypePage)
	folder, _, _ := Promote(w.app, "", page.Id, ConflictSuffix)
	dest := w.add("", "Dest", types.TypeFolder)

	ids, err := Copy(w.app, "", []string{folder.ID}, dest.Id)
	if err != nil {
		t.Fatal(err)
	}
	copied := w.get(ids[0])
	if copied.Index == "" || copied.Index == page.Id {
		t.Fatalf("the copy's index = %q, want the id of the copied page", copied.Index)
	}
	idx := w.get(copied.Index)
	if idx.Parent != copied.ID || idx.Name != "Budget.dpage" {
		t.Errorf("copied index = %+v", idx)
	}
}

func TestCopyRejections(t *testing.T) {
	w := newWorld(t)
	folder := w.add("", "F", types.TypeFolder)
	inner := w.add(folder.Id, "Inner", types.TypeFolder)
	file := w.addFile(folder.Id, "a.bin", 4)
	page := w.add("", "p.dpage", types.TypePage)

	t.Run("a folder cannot be copied into itself", func(t *testing.T) {
		_, err := Copy(w.app, "", []string{folder.Id}, inner.Id)
		wantStatus(t, err, http.StatusBadRequest)
	})
	t.Run("bad targets", func(t *testing.T) {
		_, err := Copy(w.app, "", []string{page.Id}, "nope")
		wantStatus(t, err, http.StatusNotFound)
		_, err = Copy(w.app, "", []string{page.Id}, file.Id)
		wantStatus(t, err, http.StatusBadRequest)
	})
	t.Run("more than 1,000 items", func(t *testing.T) {
		big := w.add("", "Big", types.TypeFolder)
		tx := w.app.NonconcurrentDB().(*dbx.DB)
		for i := 0; i < MaxSyncCopyItems+1; i++ {
			_, err := tx.NewQuery(`INSERT INTO items (id, workspace, type, parent, name, path, created, updated)
				VALUES ({:id}, {:ws}, 'page', {:p}, {:n}, {:path}, '', '')`).
				Bind(dbx.Params{"id": newID(), "ws": w.ws.Id, "p": big.Id, "n": "p" + itoa(i) + ".dpage", "path": "/" + big.Id + "/"}).Execute()
			if err != nil {
				t.Fatal(err)
			}
		}
		_, err := Copy(w.app, "", []string{big.Id}, "")
		wantStatus(t, err, http.StatusRequestEntityTooLarge)
	})
}
