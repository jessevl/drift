// @file smart_test.go
// @description Tests the smart-folder item type through the item hooks (document validation, the rule sentence as excerpt, no smart folder inside a page folder) and the item_tags index (create, update, copy, move, trash, purge).
package items

import (
	"net/http"
	"sort"
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/smart"
	"drift/internal/types"
)

const soonDoc = `{"version":1,"show":["page"],"scope":{"kind":"workspace"},"root":{"op":"all","rules":[{"field":"modified","op":"in_next","value":{"n":14,"unit":"days"}}]},` +
	`"display":{"view":"list","groupBy":"none","sortBy":"modified","sortDir":"asc"},"placement":{"sidebar":true,"rail":false,"home":false,"today":false,"badge":"quiet"}}`

func (w *world) addSmart(parent, name, doc string) (*core.Record, error) {
	col, _ := w.app.FindCollectionByNameOrId("items")
	rec := core.NewRecord(col)
	rec.Set("workspace", w.ws.Id)
	rec.Set("parent", parent)
	rec.Set("name", name)
	rec.Set("type", types.TypeSmart)
	rec.Set("doc", doc)
	return rec, w.app.Save(rec)
}

func TestSmartFolderCreateAndUpdate(t *testing.T) {
	w := newWorld(t)
	rec, err := w.addSmart("", "Soon.dsmart", soonDoc)
	if err != nil {
		t.Fatal(err)
	}
	if got := rec.GetString("excerpt"); got != "Pages · modified in the next 14 days" {
		t.Errorf("excerpt = %q", got)
	}
	if rec.GetString("docText") != "" || rec.GetInt("size") != len(soonDoc) {
		t.Errorf("docText %q, size %d", rec.GetString("docText"), rec.GetInt("size"))
	}
	if r := w.get(rec.Id); r.NativeCount != 0 || r.Size != int64(len(soonDoc)) {
		t.Errorf("row = %+v", r)
	}
	assertCounters(t, w.app, w.ws.Id)

	t.Run("a document with task rules still saves, without them", func(t *testing.T) {
		old := strings.Replace(soonDoc, `{"field":"modified","op":"in_next","value":{"n":14,"unit":"days"}}`, `{"field":"assignee","op":"is","value":["me"]},{"field":"tag","op":"has_any","value":["home"]}`, 1)
		old = strings.Replace(old, `"show":["page"]`, `"show":["task","page"]`, 1)
		legacy, err := w.addSmart("", "Legacy.dsmart", old)
		if err != nil {
			t.Fatal(err)
		}
		if got := legacy.GetString("excerpt"); got != "Pages · tagged home" {
			t.Errorf("excerpt = %q", got)
		}
	})

	t.Run("a bad document is a 400 and nothing is saved", func(t *testing.T) {
		_, err := w.addSmart("", "Bad.dsmart", `{"version":1}`)
		wantStatus(t, err, http.StatusBadRequest)
		if n := count(t, w, "items", "workspace = {:ws} AND name = 'Bad.dsmart'", dbx.Params{"ws": w.ws.Id}); n != 0 {
			t.Errorf("%d rows saved", n)
		}
		_, err = w.addSmart("", "Empty.dsmart", "")
		wantStatus(t, err, http.StatusBadRequest)
	})

	t.Run("an update re-validates and rewrites the sentence", func(t *testing.T) {
		house := w.add("", "House", types.TypeFolder)
		doc := strings.Replace(soonDoc, `"scope":{"kind":"workspace"}`, `"scope":{"kind":"folder","folder":"`+house.Id+`","subtree":true}`, 1)
		rec.Set("doc", doc)
		if err := w.app.Save(rec); err != nil {
			t.Fatal(err)
		}
		if got := rec.GetString("excerpt"); got != "Pages · modified in the next 14 days · in House" {
			t.Errorf("excerpt = %q", got)
		}
		rec.Set("doc", `{"version":1,"show":["page"]}`)
		wantStatus(t, w.app.Save(rec), http.StatusBadRequest)
	})

	t.Run("a deleted folder is a missing folder in the sentence", func(t *testing.T) {
		gone := w.add("", "Gone", types.TypeFolder)
		doc := strings.Replace(soonDoc, `"scope":{"kind":"workspace"}`, `"scope":{"kind":"folder","folder":"`+gone.Id+`","subtree":true}`, 1)
		rec2, err := w.addSmart("", "Dangling.dsmart", doc)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := SoftDelete(w.app, gone.Id); err != nil {
			t.Fatal(err)
		}
		rec2.Set("doc", doc)
		rec2.Set("name", "Dangling.dsmart")
		if err := w.app.Save(rec2); err != nil {
			t.Fatal(err)
		}
		if got := rec2.GetString("excerpt"); !strings.HasSuffix(got, "in a missing folder") {
			t.Errorf("excerpt = %q", got)
		}
	})
}

func TestSmartFolderIsRefusedInAPageFolder(t *testing.T) {
	w := newWorld(t)
	index := w.add("", "Book.dpage", types.TypePage)
	folder, _, err := Promote(w.app, w.user.Id, index.Id, ConflictError)
	if err != nil {
		t.Fatal(err)
	}
	_, err = w.addSmart(folder.ID, "Nope.dsmart", smart.EmptyDoc)
	wantStatus(t, err, http.StatusBadRequest)

	loose, err := w.addSmart("", "Loose.dsmart", smart.EmptyDoc)
	if err != nil {
		t.Fatal(err)
	}
	_, err = Move(w.app, w.user.Id, []string{loose.Id}, folder.ID, ConflictError)
	wantStatus(t, err, http.StatusBadRequest)
}

func TestSmartFolderCannotHoldChildren(t *testing.T) {
	w := newWorld(t)
	rec, err := w.addSmart("", "Q.dsmart", smart.EmptyDoc)
	if err != nil {
		t.Fatal(err)
	}
	_, err = w.tryAdd(rec.Id, "child.dpage", types.TypePage)
	wantStatus(t, err, http.StatusBadRequest)
}

func tagsOfItem(t *testing.T, w *world, id string) []string {
	t.Helper()
	var tags []string
	if err := w.app.DB().NewQuery("SELECT tag FROM item_tags WHERE item = {:id}").Bind(dbx.Params{"id": id}).Column(&tags); err != nil {
		t.Fatal(err)
	}
	sort.Strings(tags)
	return tags
}

func addTagged(t *testing.T, w *world, parent, name, tags string) *core.Record {
	t.Helper()
	col, _ := w.app.FindCollectionByNameOrId("items")
	rec := core.NewRecord(col)
	rec.Set("workspace", w.ws.Id)
	rec.Set("parent", parent)
	rec.Set("name", name)
	rec.Set("type", types.TypePage)
	rec.Set("tags", tags)
	if err := w.app.Save(rec); err != nil {
		t.Fatal(err)
	}
	return rec
}

func TestItemTagsStayInSync(t *testing.T) {
	w := newWorld(t)
	rec := addTagged(t, w, "", "Tax.dpage", `["tax","2026","tax"," ",7]`)
	if got := tagsOfItem(t, w, rec.Id); strings.Join(got, ",") != "2026,tax" {
		t.Errorf("on create: %v", got)
	}

	rec.Set("tags", `["tax","home"]`)
	if err := w.app.Save(rec); err != nil {
		t.Fatal(err)
	}
	if got := tagsOfItem(t, w, rec.Id); strings.Join(got, ",") != "home,tax" {
		t.Errorf("on update: %v", got)
	}

	// Saving without touching tags leaves the rows alone.
	rec.Set("icon", "Rocket")
	if err := w.app.Save(rec); err != nil {
		t.Fatal(err)
	}
	if got := tagsOfItem(t, w, rec.Id); strings.Join(got, ",") != "home,tax" {
		t.Errorf("after an unrelated update: %v", got)
	}

	folder := w.add("", "Docs", types.TypeFolder)
	if _, err := Move(w.app, w.user.Id, []string{rec.Id}, folder.Id, ConflictError); err != nil {
		t.Fatal(err)
	}
	if got := tagsOfItem(t, w, rec.Id); strings.Join(got, ",") != "home,tax" {
		t.Errorf("after a move: %v", got)
	}
	var err error
	if rec, err = w.app.FindRecordById("items", rec.Id); err != nil {
		t.Fatal(err)
	}

	copies, err := Copy(w.app, w.user.Id, []string{rec.Id}, "")
	if err != nil {
		t.Fatal(err)
	}
	if got := tagsOfItem(t, w, copies[0]); strings.Join(got, ",") != "home,tax" {
		t.Errorf("on the copy: %v", got)
	}
	if got := tagsOfItem(t, w, rec.Id); strings.Join(got, ",") != "home,tax" {
		t.Errorf("the original after a copy: %v", got)
	}

	rec.Set("tags", `[]`)
	if err := w.app.Save(rec); err != nil {
		t.Fatal(err)
	}
	if got := tagsOfItem(t, w, rec.Id); len(got) != 0 {
		t.Errorf("after clearing: %v", got)
	}

	// Trash keeps the rows (readers filter on deleted); the purge removes them.
	if _, err := SoftDelete(w.app, copies[0]); err != nil {
		t.Fatal(err)
	}
	if got := tagsOfItem(t, w, copies[0]); len(got) != 2 {
		t.Errorf("trashed copy: %v", got)
	}
	if err := PurgeRoot(w.app, copies[0]); err != nil {
		t.Fatal(err)
	}
	if got := tagsOfItem(t, w, copies[0]); len(got) != 0 {
		t.Errorf("purged copy: %v", got)
	}
}
