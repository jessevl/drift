// @file disposition_test.go
// @description Tests of file name sanitizing and Content-Disposition values.
// Ported from planneer@a73f6b2:backend/security_test.go (TestSanitizeFilename_*, TestSafeContentDisposition_*)
package export

import (
	"strings"
	"testing"
)

func TestSanitizeFilename_BasicName(t *testing.T) {
	if result := SanitizeFilename("My Document"); result != "My Document" {
		t.Errorf("expected 'My Document', got %q", result)
	}
}

func TestSanitizeFilename_InvalidChars(t *testing.T) {
	result := SanitizeFilename("file/with:bad*chars?yes")
	if strings.ContainsAny(result, "/\\:*?\"<>|") {
		t.Errorf("result still contains invalid characters: %q", result)
	}
}

func TestSanitizeFilename_ControlCharsStripped(t *testing.T) {
	tests := []struct{ input, desc string }{
		{"file\nname", "newline"},
		{"file\rname", "carriage return"},
		{"file\x00name", "null byte"},
		{"file\tname", "tab"},
	}
	for _, tc := range tests {
		t.Run(tc.desc, func(t *testing.T) {
			for _, r := range SanitizeFilename(tc.input) {
				if r < 32 || r == 127 {
					t.Errorf("result contains control character %U", r)
				}
			}
		})
	}
}

func TestSanitizeFilename_ControlCharsDoNotSplitName(t *testing.T) {
	result := SanitizeFilename("file\r\nX-Injected: evil")
	if strings.Contains(result, "\r") || strings.Contains(result, "\n") {
		t.Errorf("result contains line break (header injection): %q", result)
	}
}

func TestSanitizeFilename_Unicode(t *testing.T) {
	if result := SanitizeFilename("日本語のファイル"); result != "日本語のファイル" {
		t.Errorf("unicode should be preserved, got %q", result)
	}
}

func TestSanitizeFilename_LengthLimit(t *testing.T) {
	if result := SanitizeFilename(strings.Repeat("a", 200)); len(result) > 100 {
		t.Errorf("expected max length 100, got %d", len(result))
	}
	// A cut through a multi-byte character must not leave invalid UTF-8.
	cut := SanitizeFilename(strings.Repeat("日", 60))
	if len(cut) > 100 || strings.ToValidUTF8(cut, "") != cut {
		t.Errorf("invalid or long result: %q", cut)
	}
}

func TestSanitizeFilename_EmptyInput(t *testing.T) {
	if result := SanitizeFilename(""); result != "export" {
		t.Errorf("expected fallback 'export', got %q", result)
	}
}

func TestSanitizeFilename_OnlyInvalidChars(t *testing.T) {
	if result := SanitizeFilename("...**???"); result == "" {
		t.Error("expected non-empty fallback for all-invalid input")
	}
}

func TestSanitizeFilename_TrimsDotsAndSpaces(t *testing.T) {
	result := SanitizeFilename("  ..My File..  ")
	if strings.HasPrefix(result, " ") || strings.HasPrefix(result, ".") || strings.HasSuffix(result, " ") || strings.HasSuffix(result, ".") {
		t.Errorf("expected trimmed result, got %q", result)
	}
}

func TestContentDisposition_ASCIIFilename(t *testing.T) {
	result := ContentDisposition("attachment", "report.csv")
	if result != `attachment; filename="report.csv"` {
		t.Errorf("header = %q", result)
	}
}

func TestContentDisposition_UnicodeFilename(t *testing.T) {
	result := ContentDisposition("attachment", "日本語.md")
	if !strings.Contains(result, `filename="___.md"`) {
		t.Errorf("ASCII fallback missing: %q", result)
	}
	if !strings.Contains(result, "filename*=UTF-8''%E6%97%A5%E6%9C%AC%E8%AA%9E.md") {
		t.Errorf("RFC 5987 name missing: %q", result)
	}
	for _, r := range strings.Split(result, ";")[1] {
		if r > 127 {
			t.Errorf("ASCII fallback contains non-ASCII character: %q", result)
			break
		}
	}
}

func TestContentDisposition_NoInjection(t *testing.T) {
	result := ContentDisposition("attachment", "file\r\nX-Evil: header")
	if strings.ContainsAny(result, "\r\n") {
		t.Errorf("Content-Disposition contains line breaks (header injection): %q", result)
	}
	quoted := ContentDisposition("attachment", `a"; filename="evil.exe`)
	if strings.Count(quoted, `"`) != 2 {
		t.Errorf("a quote broke out of the file name: %q", quoted)
	}
}

func TestContentDisposition_SpecialChars(t *testing.T) {
	result := ContentDisposition("attachment", "file with spaces & symbols!.txt")
	if !strings.HasPrefix(result, "attachment;") || !strings.Contains(result, "filename=") {
		t.Errorf("header = %q", result)
	}
}

func TestInlineDisposition(t *testing.T) {
	for mime, want := range map[string]string{
		"image/png": "inline", "application/pdf": "inline", "text/plain; charset=utf-8": "inline",
		"image/svg+xml": "attachment", "text/html": "attachment", "application/zip": "attachment",
	} {
		if got := InlineDisposition(mime); got != want {
			t.Errorf("%s: %s, want %s", mime, got, want)
		}
	}
}
