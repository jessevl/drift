// @file unicode_names_test.go
// @description Tests that names are unique per folder with Unicode case folding and normalization: ß, the Turkish dotted İ, Greek sigma, composed against decomposed é.
package items

import (
	"testing"

	"drift/internal/types"
)

func TestNamesAreUniqueUnderUnicodeFolding(t *testing.T) {
	w := newWorld(t)
	for _, c := range []struct{ first, second, want string }{
		{"Straße.txt", "STRASSE.txt", "STRASSE (2).txt"},
		{"İstanbul.txt", "i̇stanbul.txt", "i̇stanbul (2).txt"},
		{"ΟΔΟΣ.txt", "οδος.txt", "οδος (2).txt"},
		{"café.txt", "café.txt", "café (2).txt"},
	} {
		w.addFile("", c.first, 1)
		if got := w.addFile("", c.second, 1).GetString("name"); got != c.want {
			t.Errorf("%q next to %q became %q, want %q", c.second, c.first, got, c.want)
		}
	}
}

func TestNamesThatOnlyLookAlikeStayDistinct(t *testing.T) {
	w := newWorld(t)
	w.addFile("", "istanbul.txt", 1)
	if got := w.addFile("", "İstanbul.txt", 1).GetString("name"); got != "İstanbul.txt" {
		t.Errorf("a dotted İ is not a plain i without folding it: got %q", got)
	}
	w.addFile("", "cafe.txt", 1)
	if got := w.addFile("", "café.txt", 1).GetString("name"); got != "café.txt" {
		t.Errorf("an accent makes a different name: got %q", got)
	}
}

func TestUnicodeClashesAreRefusedAtTheDatabase(t *testing.T) {
	w := newWorld(t)
	w.add("", "Ärger", types.TypeFolder)
	// Straight SQL skips the hooks; the trigger-written key and the unique index still refuse it.
	_, err := w.app.DB().NewQuery(`INSERT INTO items (id, created, updated, workspace, type, parent, name, path, deleted, deletedRoot)
		VALUES ('rawclash0000001', '2026-01-01 00:00:00.000Z', '2026-01-01 00:00:00.000Z', {:ws}, 'folder', '', 'ÄRGER', '/rawclash0000001/', '', '')`).
		Bind(map[string]any{"ws": w.ws.Id}).Execute()
	if err == nil {
		t.Fatal("a raw insert of a name that folds to an existing one was accepted")
	}
}

func TestRenameAndFindByNameUseTheFoldedKey(t *testing.T) {
	w := newWorld(t)
	rec := w.addFile("", "Report.txt", 1)
	got, err := FindByName(w.app, w.ws.Id, "", "REPORT.TXT")
	if err != nil || got == nil || got.ID != rec.Id {
		t.Fatalf("FindByName ignoring case = %v, %v", got, err)
	}
	rec.Set("name", "Größe.txt")
	if err := w.app.Save(rec); err != nil {
		t.Fatal(err)
	}
	if got, err = FindByName(w.app, w.ws.Id, "", "GRÖSSE.TXT"); err != nil || got == nil {
		t.Fatalf("FindByName after rename = %v, %v", got, err)
	}
	if got, _ = FindByName(w.app, w.ws.Id, "", "Report.txt"); got != nil {
		t.Error("the old name still resolves")
	}
}
