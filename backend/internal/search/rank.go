// @file rank.go
// @description Orders name matches: exact names first, then matches at the start of a word, then shorter names, then the most recently changed; a repeated folder name comes after the other matches of its kind.
// Used by: the name queries in search.go.
//
// FTS returns matches in rowid order, so without this the oldest items won. Ranking every match of a common substring
// would read thousands of rows, so each query reads a bounded pool of candidates (candidatePool) and ranks that.
package search

import (
	"sort"
	"strings"
	"unicode"
	"unicode/utf8"

	"drift/internal/types"
)

// candidatePool is how many matches a name query reads to rank, for a result limit.
func candidatePool(limit int) int {
	return min(max(limit*4, limit), 200)
}

// rankNames sorts the rows best first for the query and keeps at most limit of them.
func rankNames(rows []ItemResult, query string, limit int) []ItemResult {
	q := strings.ToLower(strings.TrimSpace(query))
	type scored struct {
		row        ItemResult
		exact      bool
		wordStart  bool
		repeat     bool
		nameLength int
	}
	all := make([]scored, len(rows))
	for i, r := range rows {
		name := strings.ToLower(types.DisplayName(r.Name))
		all[i] = scored{row: r, exact: name == q, wordStart: startsAWord(name, q), nameLength: utf8.RuneCountInString(name)}
	}
	sort.SliceStable(all, func(i, j int) bool {
		a, b := all[i], all[j]
		if a.exact != b.exact {
			return a.exact
		}
		if a.wordStart != b.wordStart {
			return a.wordStart
		}
		if a.nameLength != b.nameLength {
			return a.nameLength < b.nameLength
		}
		return a.row.Updated > b.row.Updated
	})
	// A second folder with a name already listed (five clients each have an "Invoices" folder) must not crowd the files out of
	// the top: it falls behind the rest of its tier. Its place among the other copies is kept.
	seen := map[string]bool{}
	for i := range all {
		if all[i].row.Type != "folder" || all[i].exact {
			continue
		}
		name := strings.ToLower(types.DisplayName(all[i].row.Name))
		all[i].repeat = seen[name]
		seen[name] = true
	}
	sort.SliceStable(all, func(i, j int) bool {
		a, b := all[i], all[j]
		if a.exact != b.exact {
			return a.exact
		}
		if a.wordStart != b.wordStart {
			return a.wordStart
		}
		return !a.repeat && b.repeat
	})
	out := make([]ItemResult, 0, min(limit, len(all)))
	for _, s := range all {
		if len(out) == limit {
			break
		}
		out = append(out, s.row)
	}
	return out
}

// startsAWord reports whether q occurs in name at the start of a word (after a non-letter, non-digit, or at the start).
func startsAWord(name, q string) bool {
	if q == "" {
		return false
	}
	for from := 0; ; {
		i := strings.Index(name[from:], q)
		if i < 0 {
			return false
		}
		at := from + i
		if at == 0 {
			return true
		}
		prev, _ := utf8.DecodeLastRuneInString(name[:at])
		if !unicode.IsLetter(prev) && !unicode.IsDigit(prev) {
			return true
		}
		from = at + 1
	}
}
