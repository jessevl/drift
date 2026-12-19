// @file escape_test.go
// @description Tests of the FTS query escaping.
// Ported from planneer@a73f6b2:backend/security_test.go (TestEscapeFTSQuery_*, TestMaxSearchQueryLength_IsDefined)
package search

import (
	"strings"
	"testing"
)

func TestEscapeFTSQuery_EmptyInput(t *testing.T) {
	if result := ftsQuery(""); result != "" {
		t.Errorf("expected empty string, got %q", result)
	}
}

func TestEscapeFTSQuery_WhitespaceOnly(t *testing.T) {
	if result := ftsQuery("   \t  "); result != "" {
		t.Errorf("expected empty string for whitespace input, got %q", result)
	}
}

func TestEscapeFTSQuery_SimpleTerms(t *testing.T) {
	result := ftsQuery("hello world")
	expected := `"hello"* "world"*`
	if result != expected {
		t.Errorf("expected %q, got %q", expected, result)
	}
}

func TestEscapeFTSQuery_DoubleQuotesEscaped(t *testing.T) {
	result := ftsQuery(`say "hello"`)
	if result == "" {
		t.Error("expected non-empty result for quoted input")
	}
	// Quotes inside a term are doubled, so the term cannot end early.
	if want := `"say"* """hello"""*`; result != want {
		t.Errorf("expected %q, got %q", want, result)
	}
}

func TestEscapeFTSQuery_SpecialCharsStripped(t *testing.T) {
	tests := []struct {
		input    string
		contains string
		desc     string
	}{
		{"{test}", `"test"*`, "curly braces stripped"},
		{"(test)", `"test"*`, "parentheses stripped"},
		{"^test", `"test"*`, "caret stripped"},
		{"col:value", `"colvalue"*`, "colon stripped"},
	}
	for _, tc := range tests {
		t.Run(tc.desc, func(t *testing.T) {
			if result := ftsQuery(tc.input); result != tc.contains {
				t.Errorf("input %q: expected %q, got %q", tc.input, tc.contains, result)
			}
		})
	}
}

func TestEscapeFTSQuery_AllSpecialCharsOnlyProducesEmpty(t *testing.T) {
	if result := ftsQuery("{}()^:"); result != "" {
		t.Errorf("expected empty string when all chars are special, got %q", result)
	}
}

func TestEscapeFTSQuery_MaxLengthEnforced(t *testing.T) {
	longQuery := strings.Repeat("a ", 150) // 300 chars
	result := ftsQuery(longQuery)
	if len(longQuery) <= maxQueryLength {
		t.Fatal("test setup error: input should exceed max length")
	}
	if result == "" {
		t.Error("expected non-empty result for long query")
	}
	if terms := strings.Count(result, `"*`); terms > 100 {
		t.Errorf("expected fewer terms after truncation, got %d", terms)
	}
}

func TestEscapeFTSQuery_SingleTerm(t *testing.T) {
	if result, expected := ftsQuery("hello"), `"hello"*`; result != expected {
		t.Errorf("expected %q, got %q", expected, result)
	}
}

func TestEscapeFTSQuery_MixedSpecialAndRegularTerms(t *testing.T) {
	result := ftsQuery("hello {} world")
	expected := `"hello"* "world"*`
	if result != expected {
		t.Errorf("expected %q, got %q", expected, result)
	}
}

func TestMaxSearchQueryLength_IsDefined(t *testing.T) {
	if maxQueryLength <= 0 {
		t.Error("maxQueryLength should be a positive value")
	}
	if maxQueryLength > 1000 {
		t.Error("maxQueryLength seems too large, should be reasonable (e.g., 200)")
	}
}

func TestPhraseQueryQuotesEverything(t *testing.T) {
	if got := phraseQuery(`a "b" NEAR(c)`, false); got != `"a ""b"" NEAR(c)"` {
		t.Errorf("phrase = %s", got)
	}
	if got := phraseQuery("abc", true); got != `^"abc"` {
		t.Errorf("anchored phrase = %s", got)
	}
}
