// @file escape.go
// @description Turns user input into safe FTS5 queries: prefix terms for content and task search, a quoted phrase for name search.
// Ported from planneer@a73f6b2:backend/routes.go (escapeFTSQuery, maxSearchQueryLength)
//
// FTS5 has its own query syntax, so raw input would either fail ("." and "-" are syntax errors) or let a user write
// column filters and NEAR queries. Every term is quoted; the quote characters inside it are doubled.
// Used by: search.go.
package search

import "strings"

// maxQueryLength is the longest query that is searched; longer input is cut to prevent abuse.
const maxQueryLength = 200

// ftsQuery escapes the query for the unicode61 tables: every term becomes a quoted prefix match, so "inv rep"
// finds "Invoice report". Special characters are stripped and empty terms dropped. It returns "" when nothing is left.
func ftsQuery(query string) string {
	query = strings.TrimSpace(query)
	if query == "" {
		return query
	}
	if len(query) > maxQueryLength {
		query = query[:maxQueryLength]
	}

	special := strings.NewReplacer(
		`"`, `""`,
		"{", "",
		"}", "",
		"(", "",
		")", "",
		"^", "",
		":", "",
	)
	terms := strings.Fields(query)
	escaped := make([]string, 0, len(terms))
	for _, term := range terms {
		term = special.Replace(term)
		if term == "" {
			continue
		}
		escaped = append(escaped, `"`+term+`"*`)
	}
	return strings.Join(escaped, " ")
}

// phraseQuery escapes the query as one quoted phrase for the trigram table, which matches the text anywhere in a
// name. With prefixOnly the phrase must start at the beginning of the name (FTS5's ^ initial-token anchor; the
// trigram tokenizer numbers tokens from the start of the column).
func phraseQuery(query string, prefixOnly bool) string {
	query = strings.Join(strings.Fields(query), " ")
	if len(query) > maxQueryLength {
		query = query[:maxQueryLength]
	}
	phrase := `"` + strings.ReplaceAll(query, `"`, `""`) + `"`
	if prefixOnly {
		return "^" + phrase
	}
	return phrase
}

// FTSQuery is the escaped prefix query for the unicode61 tables, for callers outside search (smart folders).
func FTSQuery(query string) string { return ftsQuery(query) }

// PhraseQuery is the escaped phrase query for the trigram table, for callers outside search (smart folders).
func PhraseQuery(query string, prefixOnly bool) string { return phraseQuery(query, prefixOnly) }
