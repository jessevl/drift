// @file words.go
// @description The words that name a place for the full-text index: the label of a ref in English and in every language of the installed pack, so "Lisbon", "Lisboa" and "Portugal" all find the photo whatever language the viewer reads.
// Used by: internal/mediawords.
package places

import (
	"sort"
	"strings"
)

// Words returns the distinct words of the ref's place names (city, region, country) in English and the installed languages, space separated.
func (r Ref) Words() string {
	langs := []string{"en"}
	extra := make([]string, 0, len(current().names))
	for l := range current().names {
		extra = append(extra, l)
	}
	sort.Strings(extra)
	langs = append(langs, extra...)
	seen := map[string]bool{}
	var out []string
	for _, lang := range langs {
		label := r.Label(lang, FormInfo, "")
		for _, w := range strings.FieldsFunc(label, func(c rune) bool { return c == '·' || c == ',' }) {
			w = strings.TrimSpace(w)
			if w != "" && !seen[strings.ToLower(w)] {
				seen[strings.ToLower(w)] = true
				out = append(out, w)
			}
		}
	}
	return strings.Join(out, " ")
}
