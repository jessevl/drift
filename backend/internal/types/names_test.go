// @file names_test.go
// @description Tests the name rules: normalisation, reserved names, extension handling, byte limit, and conflict suffixes.
package types

import (
	"errors"
	"strings"
	"testing"
)

func TestNormalizeName(t *testing.T) {
	long := strings.Repeat("a", 255)
	tests := []struct {
		typ, in, want string
		err           error
	}{
		{TypeFile, "  report.pdf \n", "report.pdf", nil},
		{TypeFolder, "Photos 2026", "Photos 2026", nil},
		{TypeFile, "ünïcødé 日本語.txt", "ünïcødé 日本語.txt", nil},
		{TypeFile, "a.b.c", "a.b.c", nil},
		{TypeFile, ".gitignore", ".gitignore", nil},
		{TypeFile, "...", "...", nil},

		// native extensions: appended, canonicalised, never doubled
		{TypePage, "Budget", "Budget.dpage", nil},
		{TypePage, "Budget.dpage", "Budget.dpage", nil},
		{TypePage, "Budget.DPAGE", "Budget.dpage", nil},
		{TypePage, "Budget.dtasks", "Budget.dtasks.dpage", nil}, // another native extension is just part of the name
		{TypeTasks, "Todo", "Todo.dtasks", nil},
		{TypeWhiteboard, "v1.2", "v1.2.dboard", nil},
		{TypeFile, "notes.dpage", "notes.dpage", nil}, // a plain file keeps its name; the upload decides what it becomes

		{TypeFile, "", "", ErrNameEmpty},
		{TypeFile, " \t\n", "", ErrNameEmpty},
		{TypeFile, ".", "", ErrNameReserved},
		{TypeFile, "..", "", ErrNameReserved},
		{TypeFile, " .. ", "", ErrNameReserved},
		{TypeFolder, "a/b", "", ErrNameInvalid},
		{TypeFile, `a\b`, "", ErrNameInvalid},
		{TypeFile, "a\x00b", "", ErrNameInvalid},
		{TypeFile, "a\tb", "", ErrNameInvalid},
		{TypeFile, "a‮b"[:1] + "\x1b", "", ErrNameInvalid},
		{TypeFile, "bad\xff", "", ErrNameUTF8},

		{TypeFile, long, long, nil},
		{TypeFile, long + "a", "", ErrNameTooLong},
		{TypeFile, strings.Repeat("é", 128), "", ErrNameTooLong}, // 256 bytes
		{TypePage, strings.Repeat("a", 250), "", ErrNameTooLong}, // fits only without ".dpage"
		{TypePage, strings.Repeat("a", 249), strings.Repeat("a", 249) + ".dpage", nil},
	}
	for _, tc := range tests {
		got, err := NormalizeName(tc.typ, tc.in)
		if !errors.Is(err, tc.err) || got != tc.want {
			t.Errorf("NormalizeName(%s, %q) = %q, %v; want %q, %v", tc.typ, tc.in, shorten(got), err, shorten(tc.want), tc.err)
		}
	}
}

func shorten(s string) string {
	if len(s) > 20 {
		return s[:20] + "…"
	}
	return s
}

func TestSuffix(t *testing.T) {
	tests := []struct {
		in   string
		n    int
		want string
	}{
		{"a.dpage", 2, "a (2).dpage"},
		{"a (2).dpage", 3, "a (3).dpage"},
		{"a (2).dpage", 2, "a (2).dpage"},
		{"Budget.dtasks", 2, "Budget (2).dtasks"},
		{"Sketch.DBOARD", 4, "Sketch (4).DBOARD"},
		{"report.pdf", 2, "report (2).pdf"},
		{"report.final.pdf", 2, "report.final (2).pdf"},
		{"archive.tar.gz", 2, "archive.tar (2).gz"},
		{"README", 2, "README (2)"},
		{".env", 2, ".env (2)"},
		{"trailing.", 2, "trailing. (2)"},
		{"photo (final).jpg", 2, "photo (final) (2).jpg"},
		{"photo ().jpg", 2, "photo () (2).jpg"},
		{"x (12).txt", 13, "x (13).txt"},
		{"a.pdf", 1, "a.pdf"},
		{"a.pdf", 0, "a.pdf"},
		{"a (3).pdf", 1, "a (3).pdf"},
		{" (2).txt", 3, " (3).txt"}, // nothing but a counter: keep the leading space rule simple
	}
	for _, tc := range tests {
		if got := Suffix(tc.in, tc.n); got != tc.want {
			t.Errorf("Suffix(%q, %d) = %q, want %q", tc.in, tc.n, got, tc.want)
		}
	}
}

func TestSuffixForFolders(t *testing.T) {
	for in, want := range map[string]string{"v1.2": "v1.2 (2)", "Photos": "Photos (2)", "Photos (2)": "Photos (3)"} {
		n := 2
		if in == "Photos (2)" {
			n = 3
		}
		if got := SuffixFor(TypeFolder, in, n); got != want {
			t.Errorf("SuffixFor(folder, %q, %d) = %q, want %q", in, n, got, want)
		}
	}
	if got := SuffixFor(TypeFile, "v1.2", 2); got != "v1 (2).2" {
		t.Errorf("a plain file named v1.2 has the extension .2, got %q", got)
	}
}

func TestSuffixStaysWithinTheByteLimit(t *testing.T) {
	for _, name := range []string{strings.Repeat("a", 255), strings.Repeat("a", 250) + ".dpage", strings.Repeat("é", 100) + ".pdf", strings.Repeat("日", 80) + ".txt"} {
		got := Suffix(name, 12)
		if len(got) > MaxNameBytes {
			t.Errorf("Suffix(%.10q…, 12) is %d bytes", name, len(got))
		}
		_, ext := splitExtension(FromName(name), name)
		if !strings.HasSuffix(got, " (12)"+ext) {
			t.Errorf("suffix or extension lost: %q", shorten(got))
		}
		if _, err := NormalizeName(FromName(got), got); err != nil {
			t.Errorf("suffixed name %q is invalid: %v", shorten(got), err)
		}
	}
}
