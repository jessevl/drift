// @file validation_test.go
// @description Tests the create/update rules of the tree: parents, names, extensions, immutable type, name conflicts, system items and derived fields.
package items

import (
	"net/http"
	"strings"
	"testing"

	"drift/internal/types"
)

func TestCreateValidation(t *testing.T) {
	w := newWorld(t)
	folder := w.add("", "Docs", types.TypeFolder)
	file := w.addFile("", "plain.txt", 5)
	trashed := w.add("", "Old", types.TypeFolder)
	if _, err := SoftDelete(w.app, trashed.Id); err != nil {
		t.Fatal(err)
	}
	other := testutilOtherWorkspaceFolder(t, w)

	tests := []struct {
		name         string
		parent, nm   string
		typ          string
		status       int
		wantName     string
		wantNamePath string
	}{
		{"root item", "", "a.txt", types.TypeFile, 0, "a.txt", "/"},
		{"item in a folder", folder.Id, "b.txt", types.TypeFile, 0, "b.txt", "/" + folder.Id + "/"},
		{"unknown parent", "nope", "c.txt", types.TypeFile, http.StatusNotFound, "", ""},
		{"parent in the trash", trashed.Id, "d.txt", types.TypeFile, http.StatusNotFound, "", ""},
		{"parent in another workspace", other, "e.txt", types.TypeFile, http.StatusNotFound, "", ""},
		{"parent is a file", file.Id, "f.txt", types.TypeFile, http.StatusBadRequest, "", ""},
		{"empty name", "", "   ", types.TypeFile, http.StatusBadRequest, "", ""},
		{"slash in name", "", "a/b", types.TypeFile, http.StatusBadRequest, "", ""},
		{"reserved name", "", "..", types.TypeFolder, http.StatusBadRequest, "", ""},
		{"control character", "", "a\x07b", types.TypeFile, http.StatusBadRequest, "", ""},
		{"name over 255 bytes", "", strings.Repeat("é", 128), types.TypeFile, http.StatusBadRequest, "", ""}, // 128 characters, 256 bytes
		{"whitespace is trimmed", "", "  trimmed.txt ", types.TypeFile, 0, "trimmed.txt", "/"},
		{"page gets its extension", "", "Budget", types.TypePage, 0, "Budget.dpage", "/"},
		{"extension case is canonical", "", "Plan.DPAGE", types.TypePage, 0, "Plan.dpage", "/"},
		{"tasks get their extension", "", "Todo", types.TypeTasks, 0, "Todo.dtasks", "/"},
		{"unknown type", "", "x", "sheet", http.StatusBadRequest, "", ""},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			rec, err := w.tryAdd(tc.parent, tc.nm, tc.typ)
			if tc.status != 0 {
				wantStatus(t, err, tc.status)
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			if rec.GetString("name") != tc.wantName || rec.GetString("path") != tc.wantNamePath {
				t.Errorf("name %q path %q, want %q %q", rec.GetString("name"), rec.GetString("path"), tc.wantName, tc.wantNamePath)
			}
		})
	}
}

// testutilOtherWorkspaceFolder creates a folder in a second workspace and returns its id.
func testutilOtherWorkspaceFolder(t *testing.T, w *world) string {
	t.Helper()
	other := newOtherWorkspace(t, w)
	r, err := w.app.FindFirstRecordByFilter("items", "workspace = {:ws} && system = 'pages'", map[string]any{"ws": other})
	if err != nil {
		t.Fatal(err)
	}
	return r.Id
}

func TestCreateSuffixesNameConflicts(t *testing.T) {
	w := newWorld(t)
	first := w.add("", "Budget.dpage", types.TypePage)
	second := w.add("", "budget.DPAGE", types.TypePage)
	third := w.add("", "Budget", types.TypePage)
	if first.GetString("name") != "Budget.dpage" || second.GetString("name") != "budget (2).dpage" || third.GetString("name") != "Budget (3).dpage" {
		t.Fatalf("names: %q %q %q", first.GetString("name"), second.GetString("name"), third.GetString("name"))
	}

	// The same name in another folder is not a conflict.
	folder := w.add("", "Sub", types.TypeFolder)
	if got := w.add(folder.Id, "Budget.dpage", types.TypePage).GetString("name"); got != "Budget.dpage" {
		t.Errorf("got %q", got)
	}
	// A folder named like a file with a dot suffixes without treating the dot as an extension.
	w.add("", "v1.2", types.TypeFolder)
	if got := w.add("", "v1.2", types.TypeFolder).GetString("name"); got != "v1.2 (2)" {
		t.Errorf("got %q", got)
	}
}

func TestUpdateRules(t *testing.T) {
	w := newWorld(t)
	folder := w.add("", "Docs", types.TypeFolder)
	page := w.add(folder.Id, "Budget.dpage", types.TypePage)
	other := w.add(folder.Id, "Other.dpage", types.TypePage)
	file := w.addFile("", "a.txt", 10)

	update := func(id string, change func(r interface{ Set(string, any) })) error {
		rec, err := w.app.FindRecordById("items", id)
		if err != nil {
			t.Fatal(err)
		}
		change(rec)
		return w.app.Save(rec)
	}

	t.Run("type cannot change", func(t *testing.T) {
		wantStatus(t, update(file.Id, func(r interface{ Set(string, any) }) { r.Set("type", "folder") }), http.StatusBadRequest)
	})
	t.Run("workspace cannot change", func(t *testing.T) {
		wantStatus(t, update(file.Id, func(r interface{ Set(string, any) }) { r.Set("workspace", newOtherWorkspace(t, w)) }), http.StatusBadRequest)
	})
	t.Run("parent changes only through move", func(t *testing.T) {
		wantStatus(t, update(file.Id, func(r interface{ Set(string, any) }) { r.Set("parent", folder.Id) }), http.StatusBadRequest)
	})
	t.Run("rename keeps the extension", func(t *testing.T) {
		if err := update(page.Id, func(r interface{ Set(string, any) }) { r.Set("name", "Renamed") }); err != nil {
			t.Fatal(err)
		}
		if got := w.get(page.Id).Name; got != "Renamed.dpage" {
			t.Errorf("got %q", got)
		}
	})
	t.Run("rename onto an existing name is a 409", func(t *testing.T) {
		err := update(page.Id, func(r interface{ Set(string, any) }) { r.Set("name", "other.dpage") })
		wantStatus(t, err, http.StatusConflict)
		if got := w.get(page.Id).Name; got != "Renamed.dpage" {
			t.Errorf("name changed to %q despite the conflict", got)
		}
	})
	t.Run("changing only the case of a name is fine", func(t *testing.T) {
		if err := update(other.Id, func(r interface{ Set(string, any) }) { r.Set("name", "OTHER.dpage") }); err != nil {
			t.Fatal(err)
		}
	})
	t.Run("invalid rename", func(t *testing.T) {
		wantStatus(t, update(page.Id, func(r interface{ Set(string, any) }) { r.Set("name", "a/b") }), http.StatusBadRequest)
	})
	t.Run("trashed items cannot be updated", func(t *testing.T) {
		gone := w.add("", "gone.txt", types.TypeFile)
		if _, err := SoftDelete(w.app, gone.Id); err != nil {
			t.Fatal(err)
		}
		wantStatus(t, update(gone.Id, func(r interface{ Set(string, any) }) { r.Set("name", "x.txt") }), http.StatusBadRequest)
	})
	t.Run("stale counters are not written back", func(t *testing.T) {
		stale, _ := w.app.FindRecordById("items", folder.Id)
		w.addFile(folder.Id, "late.bin", 1000) // changes the folder's size after `stale` was loaded
		stale.Set("icon", "star")
		if err := w.app.Save(stale); err != nil {
			t.Fatal(err)
		}
		assertCounters(t, w.app, w.ws.Id)
	})
}

func TestSystemItems(t *testing.T) {
	w := newWorld(t)
	for _, sys := range []string{SystemPages, SystemTasks, SystemWhiteboards, SystemJournal, SystemInbox} {
		w.systemID(sys) // fails the test when missing
	}

	pages, tasks, journal, inbox := w.systemID(SystemPages), w.systemID(SystemTasks), w.systemID(SystemJournal), w.systemID(SystemInbox)
	if w.get(journal).Parent != pages || w.get(inbox).Parent != tasks {
		t.Error("Journal belongs in Pages and Inbox in Tasks")
	}
	if got := w.get(inbox); got.Name != "Inbox.dtasks" || got.Type != types.TypeTasks {
		t.Errorf("inbox = %+v", got)
	}
	assertCounters(t, w.app, w.ws.Id)

	for _, id := range []string{pages, tasks, w.systemID(SystemWhiteboards), journal, inbox} {
		rec, _ := w.app.FindRecordById("items", id)
		rec.Set("name", "Renamed")
		wantStatus(t, w.app.Save(rec), http.StatusForbidden)

		_, err := SoftDelete(w.app, id)
		wantStatus(t, err, http.StatusForbidden)

		target := w.add("", "Target", types.TypeFolder)
		_, err = Move(w.app, "", []string{id}, target.Id, ConflictError)
		wantStatus(t, err, http.StatusForbidden)
	}
	// Children of system folders are ordinary.
	child := w.add(pages, "Notes.dpage", types.TypePage)
	if _, err := SoftDelete(w.app, child.Id); err != nil {
		t.Fatal(err)
	}
}

func TestNewWorkspacesGetSystemContent(t *testing.T) {
	w := newWorld(t)
	other := newOtherWorkspace(t, w)
	var n int
	if err := w.app.DB().NewQuery("SELECT COUNT(*) FROM items WHERE workspace = {:ws} AND system != ''").Bind(map[string]any{"ws": other}).Row(&n); err != nil {
		t.Fatal(err)
	}
	if n != 6 {
		t.Fatalf("a new workspace has %d system items, want 6", n)
	}
	// The personal workspace created at signup has them too.
	user, _ := w.app.FindRecordById("users", w.user.Id)
	if err := w.app.DB().NewQuery("SELECT COUNT(*) FROM items WHERE workspace = {:ws} AND system != ''").Bind(map[string]any{"ws": user.GetString("defaultWorkspace")}).Row(&n); err != nil || n != 6 {
		t.Fatalf("personal workspace: %d system items (%v)", n, err)
	}
}

func TestDerivedFieldsAndSize(t *testing.T) {
	w := newWorld(t)
	page := w.add("", "Notes.dpage", types.TypePage)
	page.Set("doc", `{"b1":{"id":"b1","type":"HeadingOne","value":[{"type":"heading-one","children":[{"text":"Quarterly plan"}]}],"meta":{"order":0,"depth":0}},"b2":{"type":"Paragraph","value":[{"children":[{"text":"Ship the thing"}]}],"meta":{"order":1,"depth":0}}}`)
	if err := w.app.Save(page); err != nil {
		t.Fatal(err)
	}
	page, _ = w.app.FindRecordById("items", page.Id)
	if page.GetString("docText") != "Quarterly plan Ship the thing" || page.GetString("excerpt") != "Quarterly plan Ship the thing" {
		t.Errorf("docText %q excerpt %q", page.GetString("docText"), page.GetString("excerpt"))
	}
	if !strings.Contains(page.GetString("previewStructured"), "heading-one") {
		t.Errorf("previewStructured = %s", page.GetString("previewStructured"))
	}
	if int64(page.GetInt("size")) != int64(len(page.GetString("doc"))) || page.GetInt("size") == 0 {
		t.Errorf("size %d, doc length %d", page.GetInt("size"), len(page.GetString("doc")))
	}

	board := w.add("", "Map.dboard", types.TypeWhiteboard)
	board.Set("doc", `{"elements":{"t1":{"id":"t1","type":"text","text":"Launch day"},"r":{"id":"r","type":"rectangle"}},"appState":{},"files":{}}`)
	if err := w.app.Save(board); err != nil {
		t.Fatal(err)
	}
	board, _ = w.app.FindRecordById("items", board.Id)
	if board.GetString("docText") != "Launch day" {
		t.Errorf("whiteboard docText %q", board.GetString("docText"))
	}

	list := w.add("", "Todo.dtasks", types.TypeTasks)
	list.Set("doc", `{"sections":[{"id":"s","name":"Backlog"}],"viewSettings":{}}`)
	if err := w.app.Save(list); err != nil {
		t.Fatal(err)
	}
	list, _ = w.app.FindRecordById("items", list.Id)
	if list.GetString("docText") != "Backlog" {
		t.Errorf("tasks docText %q", list.GetString("docText"))
	}

	// Editing a document changes the sizes of its ancestors by the difference; files keep their server-set size.
	assertCounters(t, w.app, w.ws.Id)
}
