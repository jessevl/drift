// @file types_test.go
// @description Tests the generated lookup table and the lookups built on it.
package types

import "testing"

func TestByType(t *testing.T) {
	for _, tc := range []struct{ typ, ext, storage string }{
		{TypeFolder, "", "none"}, {TypePage, ".dpage", "doc"}, {TypeTasks, ".dtasks", "doc"},
		{TypeWhiteboard, ".dboard", "doc"}, {TypeFile, "", "blob"},
	} {
		d, ok := ByType(tc.typ)
		if !ok || d.Extension != tc.ext || d.Storage != tc.storage {
			t.Errorf("ByType(%q) = %+v, %v", tc.typ, d, ok)
		}
	}
	if _, ok := ByType("sheet"); ok {
		t.Error("sheet is not in the manifest yet")
	}
	if d, _ := ByType(TypeFolder); !d.Container || d.SyncPolicy != "skeleton" {
		t.Errorf("folder = %+v", d)
	}
}

func TestByExtensionIgnoresCase(t *testing.T) {
	for _, ext := range []string{".dpage", ".DPAGE", "dpage", "Dpage"} {
		if d, ok := ByExtension(ext); !ok || d.Type != TypePage {
			t.Errorf("ByExtension(%q) = %+v, %v", ext, d, ok)
		}
	}
	for _, ext := range []string{"", ".", ".pdf", ".pages", "page.", ".dpage "} {
		if d, ok := ByExtension(ext); ok {
			t.Errorf("ByExtension(%q) = %+v, want no match", ext, d)
		}
	}
}

func TestByFormat(t *testing.T) {
	if d, ok := ByFormat("drift/whiteboard"); !ok || d.Type != TypeWhiteboard || d.FormatVersion != 1 {
		t.Errorf("got %+v, %v", d, ok)
	}
	for _, f := range []string{"", "planneer/page", "drift/file", "drift/folder"} {
		if _, ok := ByFormat(f); ok {
			t.Errorf("ByFormat(%q) matched", f)
		}
	}
}

func TestFromNameAndDisplayName(t *testing.T) {
	tests := []struct{ name, typ, display string }{
		{"Budget.dpage", TypePage, "Budget"},
		{"BUDGET.DPAGE", TypePage, "BUDGET"},
		{"Todo.dtasks", TypeTasks, "Todo"},
		{"Sketch.dboard", TypeWhiteboard, "Sketch"},
		{"a.b.dpage", TypePage, "a.b"},
		{"report.pdf", TypeFile, "report.pdf"},
		{"notes.pages", TypeFile, "notes.pages"},
		{".dpage", TypeFile, ".dpage"}, // nothing before the extension
		{"page", TypeFile, "page"},
		{"", TypeFile, ""},
		{"tasKs.dtasks", TypeTasks, "tasKs"}, // Kelvin sign must not shift the cut
		{"x.tasKs", TypeFile, "x.tasKs"},
	}
	for _, tc := range tests {
		if got := FromName(tc.name); got != tc.typ {
			t.Errorf("FromName(%q) = %q, want %q", tc.name, got, tc.typ)
		}
		if got := DisplayName(tc.name); got != tc.display {
			t.Errorf("DisplayName(%q) = %q, want %q", tc.name, got, tc.display)
		}
	}
}

func TestIsNative(t *testing.T) {
	for typ, want := range map[string]bool{TypePage: true, TypeTasks: true, TypeWhiteboard: true, TypeFolder: false, TypeFile: false, "nope": false} {
		if got := IsNative(typ); got != want {
			t.Errorf("IsNative(%q) = %v", typ, got)
		}
	}
}
