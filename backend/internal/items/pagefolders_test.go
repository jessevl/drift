// @file pagefolders_test.go
// @description Tests page folders: promote, demote, rename sync in both directions, and deleting the index page.
package items

import (
	"net/http"
	"strings"
	"testing"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"

	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/blobs"
	"drift/internal/types"
)

func renameVia(t *testing.T, w *world, id, name string) error {
	t.Helper()
	rec, err := w.app.FindRecordById("items", id)
	if err != nil {
		t.Fatal(err)
	}
	rec.Set("name", name)
	return w.app.Save(rec)
}

func TestPromote(t *testing.T) {
	w := newWorld(t)
	parent := w.add("", "Notes", types.TypeFolder)
	page := w.add(parent.Id, "Budget.dpage", types.TypePage)
	page.Set("doc", `{"b":{"type":"Paragraph","value":[{"children":[{"text":"hello"}]}],"meta":{"order":0}}}`)
	if err := w.app.Save(page); err != nil {
		t.Fatal(err)
	}
	w.addFile(parent.Id, "sibling.bin", 50)
	before := w.get(parent.Id)

	folder, index, err := Promote(w.app, w.user.Id, page.Id, ConflictSuffix)
	if err != nil {
		t.Fatal(err)
	}

	if folder.Name != "Budget" || !folder.isFolder() || folder.Parent != parent.Id || folder.Index != page.Id {
		t.Errorf("folder = %+v", folder)
	}
	if index.ID != page.Id {
		t.Errorf("the page must keep its id, got %s want %s", index.ID, page.Id)
	}
	if index.Parent != folder.ID || index.Name != "Budget.dpage" || index.Path != folder.childPath() {
		t.Errorf("index = %+v", index)
	}
	if folder.NativeCount != 1 || folder.Size != index.Size || folder.LazyCount != 0 {
		t.Errorf("folder counters = %+v", folder)
	}
	after := w.get(parent.Id)
	if after.Size != before.Size || after.NativeCount != before.NativeCount || after.LazyCount != before.LazyCount {
		t.Errorf("promoting must not change ancestors: before %+v after %+v", before, after)
	}
	assertCounters(t, w.app, w.ws.Id)

	t.Run("promoting again is refused", func(t *testing.T) {
		_, _, err := Promote(w.app, "", page.Id, ConflictSuffix)
		wantStatus(t, err, http.StatusBadRequest)
	})
	t.Run("only pages", func(t *testing.T) {
		_, _, err := Promote(w.app, "", w.addFile("", "f", 1).Id, ConflictSuffix)
		wantStatus(t, err, http.StatusBadRequest)
		_, _, err = Promote(w.app, "", "nope", ConflictSuffix)
		wantStatus(t, err, http.StatusNotFound)
	})
	t.Run("a taken folder name is suffixed and the index follows", func(t *testing.T) {
		w.add(parent.Id, "Plan", types.TypeFolder)
		plan := w.add(parent.Id, "Plan.dpage", types.TypePage)
		folder, index, err := Promote(w.app, "", plan.Id, ConflictSuffix)
		if err != nil {
			t.Fatal(err)
		}
		if folder.Name != "Plan (2)" || index.Name != "Plan (2).dpage" {
			t.Errorf("folder %q index %q", folder.Name, index.Name)
		}
		_, _, err = Promote(w.app, "", w.add(parent.Id, "Plan.dpage", types.TypePage).Id, ConflictError)
		wantStatus(t, err, http.StatusConflict)
	})
}

func TestDemote(t *testing.T) {
	w := newWorld(t)
	page := w.add("", "Budget.dpage", types.TypePage)
	folder, _, err := Promote(w.app, "", page.Id, ConflictSuffix)
	if err != nil {
		t.Fatal(err)
	}

	t.Run("a folder holding more than its index cannot be demoted", func(t *testing.T) {
		extra := w.add(folder.ID, "Sub.dpage", types.TypePage)
		_, err := Demote(w.app, folder.ID, ConflictSuffix)
		wantStatus(t, err, http.StatusConflict)
		if _, err := SoftDelete(w.app, extra.Id); err != nil { // trashed children do not count
			t.Fatal(err)
		}
	})
	t.Run("plain folders are refused", func(t *testing.T) {
		_, err := Demote(w.app, w.add("", "Plain", types.TypeFolder).Id, ConflictSuffix)
		wantStatus(t, err, http.StatusBadRequest)
	})
	t.Run("demote restores the page next to the folder", func(t *testing.T) {
		index, err := Demote(w.app, folder.ID, ConflictSuffix)
		if err != nil {
			t.Fatal(err)
		}
		if index.ID != page.Id || index.Parent != "" || index.Name != "Budget.dpage" || index.Path != "/" {
			t.Errorf("index = %+v", index)
		}
		if _, err := loadRow(w.app.DB(), folder.ID); apiStatus(err) != http.StatusNotFound {
			t.Errorf("the folder should be gone, got %v", err)
		}
		assertCounters(t, w.app, w.ws.Id)
	})
}

func TestPageFolderRenamesStayInSync(t *testing.T) {
	w := newWorld(t)
	page := w.add("", "Budget.dpage", types.TypePage)
	folder, _, err := Promote(w.app, "", page.Id, ConflictSuffix)
	if err != nil {
		t.Fatal(err)
	}

	t.Run("renaming the folder renames the index, and the index's updated moves for other devices' delta syncs", func(t *testing.T) {
		later := time.Now().Add(time.Hour)
		now = func() time.Time { return later }
		defer func() { now = time.Now }()
		if err := renameVia(t, w, folder.ID, "Finance"); err != nil {
			t.Fatal(err)
		}
		if got := w.get(page.Id).Name; got != "Finance.dpage" {
			t.Errorf("index = %q", got)
		}
		if got := updatedOf(t, w, page.Id); got != dbTime(later) {
			t.Errorf("index updated = %q, want %q", got, dbTime(later))
		}
	})
	t.Run("renaming the index renames the folder", func(t *testing.T) {
		if err := renameVia(t, w, page.Id, "Accounts.dpage"); err != nil {
			t.Fatal(err)
		}
		if got := w.get(folder.ID).Name; got != "Accounts" {
			t.Errorf("folder = %q", got)
		}
	})
	t.Run("a clash on the counterpart fails the whole rename", func(t *testing.T) {
		w.add("", "Taken", types.TypeFolder)
		err := renameVia(t, w, page.Id, "Taken.dpage")
		wantStatus(t, err, http.StatusConflict)
		if w.get(page.Id).Name != "Accounts.dpage" || w.get(folder.ID).Name != "Accounts" {
			t.Error("a half-applied rename was left behind")
		}

		w.add(folder.ID, "Zed.dpage", types.TypePage)
		err = renameVia(t, w, folder.ID, "Zed")
		wantStatus(t, err, http.StatusConflict)
		if w.get(folder.ID).Name != "Accounts" {
			t.Error("the folder was renamed although its index could not follow")
		}
	})
	t.Run("a page that is not the index renames freely", func(t *testing.T) {
		other := w.add(folder.ID, "Other.dpage", types.TypePage)
		if err := renameVia(t, w, other.Id, "Else.dpage"); err != nil {
			t.Fatal(err)
		}
		if w.get(folder.ID).Name != "Accounts" {
			t.Error("the folder followed a page that is not its index")
		}
	})
	t.Run("links to the index page keep working", func(t *testing.T) {
		if got := w.get(page.Id); !got.live() || got.Parent != folder.ID {
			t.Errorf("index page = %+v", got)
		}
	})
	assertCounters(t, w.app, w.ws.Id)
}

func TestDeletingTheIndexConvertsTheFolderBack(t *testing.T) {
	w := newWorld(t)
	page := w.add("", "Budget.dpage", types.TypePage)
	folder, _, _ := Promote(w.app, "", page.Id, ConflictSuffix)
	other := w.add(folder.ID, "Other.dpage", types.TypePage)

	if _, err := SoftDelete(w.app, page.Id); err != nil {
		t.Fatal(err)
	}
	if got := w.get(folder.ID); got.Index != "" || !got.live() {
		t.Errorf("folder after deleting its index = %+v", got)
	}
	// Restoring the page puts it back as an ordinary child.
	if _, err := Restore(w.app, page.Id); err != nil {
		t.Fatal(err)
	}
	if got := w.get(folder.ID); got.Index != "" {
		t.Errorf("restore must not make the page the index again: %+v", got)
	}
	_ = other
	assertCounters(t, w.app, w.ws.Id)
}

func TestMovingTheIndexOutDetachesIt(t *testing.T) {
	w := newWorld(t)
	page := w.add("", "Budget.dpage", types.TypePage)
	folder, _, _ := Promote(w.app, "", page.Id, ConflictSuffix)
	if _, err := Move(w.app, "", []string{page.Id}, "", ConflictSuffix); err != nil {
		t.Fatal(err)
	}
	if got := w.get(folder.ID); got.Index != "" {
		t.Errorf("index = %q after the page left", got.Index)
	}
	assertCounters(t, w.app, w.ws.Id)
}

func TestMovedPageFolderIsRenamedWithItsIndexOnSuffix(t *testing.T) {
	w := newWorld(t)
	page := w.add("", "Budget.dpage", types.TypePage)
	folder, _, _ := Promote(w.app, "", page.Id, ConflictSuffix)
	dest := w.add("", "Dest", types.TypeFolder)
	w.add(dest.Id, "Budget", types.TypeFolder)

	if _, err := Move(w.app, "", []string{folder.ID}, dest.Id, ConflictSuffix); err != nil {
		t.Fatal(err)
	}
	if w.get(folder.ID).Name != "Budget (2)" || w.get(page.Id).Name != "Budget (2).dpage" {
		t.Errorf("folder %q index %q", w.get(folder.ID).Name, w.get(page.Id).Name)
	}
}

func updatedOf(t *testing.T, w *world, id string) string {
	t.Helper()
	var updated string
	if err := w.app.DB().NewQuery("SELECT updated FROM items WHERE id = {:id}").Bind(dbx.Params{"id": id}).Row(&updated); err != nil {
		t.Fatal(err)
	}
	return updated
}

func TestPageFoldersHoldOnlyPages(t *testing.T) {
	w := newWorld(t)
	page := w.add("", "Budget.dpage", types.TypePage)
	folder, _, err := Promote(w.app, w.user.Id, page.Id, ConflictSuffix)
	if err != nil {
		t.Fatal(err)
	}
	wantRefused := func(what string, err error) {
		t.Helper()
		if err == nil {
			t.Fatalf("%s: a non-page went into a page folder", what)
		}
		if !strings.Contains(err.Error(), "page folder") {
			t.Fatalf("%s: unexpected error %v", what, err)
		}
	}

	// Create: files (and so uploads), task lists, whiteboards and plain folders are refused; pages are not.
	for _, tc := range []struct{ name, typ string }{{"notes.bin", types.TypeFile}, {"List.tasks", types.TypeTasks}, {"Board.whiteboard", types.TypeWhiteboard}, {"Plain", types.TypeFolder}} {
		_, err := w.tryAdd(folder.ID, tc.name, tc.typ)
		wantRefused("create "+tc.typ, err)
	}
	if _, err := w.tryAdd(folder.ID, "Sub.dpage", types.TypePage); err != nil {
		t.Fatalf("a page in a page folder: %v", err)
	}
	// An upload makes its file through the same create hook.
	_, _, err = CreateFile(w.app, NewFile{Workspace: w.ws.Id, Parent: folder.ID, Name: "photo.jpg", Mime: "image/jpeg", Actor: w.user.Id, Blob: &blobs.Blob{Size: 1}})
	wantRefused("upload", err)

	// Move and copy.
	plain := w.add("", "Plain", types.TypeFolder)
	file := w.addFile("", "loose.bin", 10)
	board := w.add("", "Board.whiteboard", types.TypeWhiteboard)
	for _, item := range []*core.Record{plain, file, board} {
		_, err := Move(w.app, w.user.Id, []string{item.Id}, folder.ID, ConflictSuffix)
		wantRefused("move "+item.GetString("type"), err)
		_, err = Copy(w.app, w.user.Id, []string{item.Id}, folder.ID)
		wantRefused("copy "+item.GetString("type"), err)
	}
	// A page, and a page folder (a subpage with subpages of its own), may go in.
	loose := w.add("", "Loose.dpage", types.TypePage)
	if _, err := Move(w.app, w.user.Id, []string{loose.Id}, folder.ID, ConflictSuffix); err != nil {
		t.Fatalf("moving a page in: %v", err)
	}
	other := w.add("", "Other.dpage", types.TypePage)
	otherFolder, _, _ := Promote(w.app, w.user.Id, other.Id, ConflictSuffix)
	if _, err := Move(w.app, w.user.Id, []string{otherFolder.ID}, folder.ID, ConflictSuffix); err != nil {
		t.Fatalf("moving a page folder in: %v", err)
	}
	// Mixed selections are refused whole.
	if _, err := Copy(w.app, w.user.Id, []string{loose.Id, file.Id}, folder.ID); err == nil {
		t.Fatal("a selection with a file went into a page folder")
	}
	// Plain folders still take anything.
	if _, err := Move(w.app, w.user.Id, []string{file.Id}, plain.Id, ConflictSuffix); err != nil {
		t.Fatalf("moving a file into a plain folder: %v", err)
	}
}

// A page folder Budget is listed as Budget.page, so the two names are one name.
func TestAPageFolderOccupiesItsPageFileName(t *testing.T) {
	w := newWorld(t)
	first := w.add("", "Budget.dpage", types.TypePage)
	folder, _, err := Promote(w.app, "", first.Id, ConflictSuffix)
	if err != nil {
		t.Fatal(err)
	}

	// Create: a new page called Budget.page next to the folder is suffixed.
	if got := w.add("", "Budget.dpage", types.TypePage); got.GetString("name") != "Budget (2).dpage" {
		t.Errorf("created sibling = %q", got.GetString("name"))
	}

	// The folder also holds Budget.dpages, the name it is listed under while it has subpages.
	if got := w.addFile("", "Budget.dpages", 1); got.GetString("name") != "Budget (2).dpages" {
		t.Errorf("file named like the folder's listed name = %q", got.GetString("name"))
	}

	// Rename: taking the name is refused, and a page folder cannot be renamed onto a page file.
	other := w.add("", "Other.dpage", types.TypePage)
	if err := renameVia(t, w, other.Id, "Budget.dpage"); err == nil {
		t.Error("renaming a page to Budget.page next to the page folder Budget must fail")
	}
	taken := w.add("", "Plans.dpage", types.TypePage)
	if err := renameVia(t, w, folder.ID, "Plans"); err == nil {
		t.Error("renaming the page folder to Plans must fail while Plans.page exists")
	}
	if w.get(folder.ID).Name != "Budget" || w.get(taken.Id).Name != "Plans.dpage" {
		t.Error("a refused rename must change nothing")
	}

	// Move: a page named Budget.page cannot sit next to the moved folder; the suffix mode renames the folder.
	dest := w.add("", "Dest", types.TypeFolder)
	stray := w.add(dest.Id, "Budget.dpage", types.TypePage)
	if _, err := Move(w.app, "", []string{folder.ID}, dest.Id, ConflictError); err == nil {
		t.Error("moving the page folder next to Budget.page must conflict")
	}
	if _, err := Move(w.app, "", []string{folder.ID}, dest.Id, ConflictSuffix); err != nil {
		t.Fatal(err)
	}
	if w.get(folder.ID).Name != "Budget (2)" || w.get(first.Id).Name != "Budget (2).dpage" || w.get(stray.Id).Name != "Budget.dpage" {
		t.Errorf("after move: folder %q index %q stray %q", w.get(folder.ID).Name, w.get(first.Id).Name, w.get(stray.Id).Name)
	}
}

func TestCopyAndPromoteKeepPageFileNamesApart(t *testing.T) {
	w := newWorld(t)
	page := w.add("", "Budget.dpage", types.TypePage)
	folder, _, err := Promote(w.app, "", page.Id, ConflictSuffix)
	if err != nil {
		t.Fatal(err)
	}

	// Copy: the copy of a page folder lands next to the original under a suffixed name.
	ids, err := Copy(w.app, "", []string{folder.ID}, "")
	if err != nil {
		t.Fatal(err)
	}
	if got := w.get(ids[0]).Name; got != "Budget (2)" {
		t.Errorf("copy of the page folder = %q", got)
	}

	// A page created as Budget (2).page meets the copied page folder Budget (2), so it is suffixed.
	second := w.add("", "Budget (2).dpage", types.TypePage)
	if second.GetString("name") != "Budget (3).dpage" {
		t.Fatalf("created page = %q", second.GetString("name"))
	}

	// Promote: the new folder takes the page's name, which no sibling holds.
	folder2, index2, err := Promote(w.app, "", second.Id, ConflictError)
	if err != nil {
		t.Fatal(err)
	}
	if folder2.Name != "Budget (3)" || index2.Name != "Budget (3).dpage" {
		t.Errorf("promoted into %q / %q", folder2.Name, index2.Name)
	}
}

// Dropping pages onto a plain page is a promote with a client-chosen folder id followed by a move into that folder.
func TestPromoteThenMovePagesIntoIt(t *testing.T) {
	w := newWorld(t)
	target := w.add("", "Budget.dpage", types.TypePage)
	other := w.add("", "Notes", types.TypeFolder)
	clash := w.add(other.Id, "Budget.dpage", types.TypePage)
	plain := w.add(other.Id, "Ideas.dpage", types.TypePage)
	file := w.addFile(other.Id, "a.bin", 10)

	const folderID = "abcdefghij12345"
	folder, _, err := PromoteAs(w.app, w.user.Id, target.Id, folderID, ConflictSuffix)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := Move(w.app, w.user.Id, []string{clash.Id, plain.Id}, folder.ID, ConflictSuffix); err != nil {
		t.Fatal(err)
	}
	if got := w.get(clash.Id); got.Parent != folderID || got.Name != "Budget (2).dpage" {
		t.Errorf("clashing page = %+v", got)
	}
	if got := w.get(plain.Id); got.Parent != folderID || got.Name != "Ideas.dpage" {
		t.Errorf("page = %+v", got)
	}
	if got := w.get(folderID); got.NativeCount != 3 || got.Index != target.Id {
		t.Errorf("folder = %+v", got)
	}
	if _, err := Move(w.app, w.user.Id, []string{file.Id}, folderID, ConflictSuffix); err == nil {
		t.Error("a file must not go into a page folder")
	}
	if _, err := Move(w.app, w.user.Id, []string{folderID}, folderID, ConflictSuffix); err == nil {
		t.Error("a page folder must not go into itself")
	}
}

func TestNestPromotesAndMovesInOneTransaction(t *testing.T) {
	w := newWorld(t)
	target := w.add("", "Budget.dpage", types.TypePage)
	other := w.add("", "Notes", types.TypeFolder)
	clash := w.add(other.Id, "Budget.dpage", types.TypePage)
	plain := w.add(other.Id, "Ideas.dpage", types.TypePage)

	folder, index, moved, err := Nest(w.app, w.user.Id, target.Id, []string{clash.Id, plain.Id}, "abcdefghij12345", ConflictSuffix)
	if err != nil {
		t.Fatal(err)
	}
	if folder.ID != "abcdefghij12345" || index.ID != target.Id || len(moved) != 2 {
		t.Fatalf("folder %+v index %+v moved %v", folder, index, moved)
	}
	if got := w.get(clash.Id); got.Parent != folder.ID || got.Name != "Budget (2).dpage" {
		t.Errorf("clashing page = %+v", got)
	}
	if got := w.get(folder.ID); got.NativeCount != 3 {
		t.Errorf("folder = %+v", got)
	}

	// A page folder already: no second promote, the pages go into the existing folder.
	third := w.add("", "Third.dpage", types.TypePage)
	f2, _, _, err := Nest(w.app, w.user.Id, target.Id, []string{third.Id}, "zzzzzzzzzz12345", ConflictSuffix)
	if err != nil || f2.ID != folder.ID {
		t.Fatalf("second nest: %v %+v", err, f2)
	}
}

func TestNestRollsBackThePromoteWhenTheMoveFails(t *testing.T) {
	w := newWorld(t)
	target := w.add("", "Budget.dpage", types.TypePage)
	file := w.addFile("", "a.bin", 10)
	before := w.get(target.Id)

	// A file cannot go into a page folder: the move fails after the promote, which must be undone.
	if _, _, _, err := Nest(w.app, w.user.Id, target.Id, []string{file.Id}, "abcdefghij12345", ConflictSuffix); err == nil {
		t.Fatal("nesting a file must fail")
	}
	if _, _, _, err := Nest(w.app, w.user.Id, target.Id, []string{target.Id}, "", ConflictSuffix); err == nil {
		t.Error("a page onto itself must fail")
	}
	if _, err := w.app.FindRecordById("items", "abcdefghij12345"); err == nil {
		t.Error("the promoted folder must not exist after a rollback")
	}
	after := w.get(target.Id)
	if after.Parent != before.Parent || after.Name != before.Name || after.Path != before.Path {
		t.Errorf("page changed: before %+v after %+v", before, after)
	}
}
