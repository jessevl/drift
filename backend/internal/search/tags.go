// @file tags.go
// @description Search by tag: items whose tag starts with the query (as typed, in lower case or capitalised, and its singular forms) are found after the name matches and before matches inside text, with a "Tagged <mark>recipe</mark>" line.
// Used by: Run (search.go).
//
// Tags are read from `item_tags` (workspace, item, tag), the server-only index the items hook keeps equal to `items.tags`
// (migration 020): each form is one range on idx_item_tags_tag and each item is reached by its key, so a tag lookup never
// scans the workspace. Tags keep the case they were typed in and the index compares bytes, so case is handled by asking
// for the few spellings people use instead of a NOCASE comparison, which could not use the index.
package search

import (
	"html"
	"sort"
	"strings"
	"unicode"
	"unicode/utf8"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

// tagQuery selects the items carrying a tag in the range [tagFrom, tagTo), the tag in the snippet column. CROSS JOIN
// keeps item_tags the outer table: with a scope the planner otherwise walks the folder's subtree on idx_items_path and
// checks each item's tags, which reads every item of a large folder.
func tagQuery(f filter) string {
	return `SELECT ` + resultColumns + `, t.tag AS snippet
		FROM item_tags t CROSS JOIN items i ON i.id = t.item
		WHERE t.workspace = {:ws} AND t.tag >= {:tagFrom} AND t.tag < {:tagTo} AND ` + f.sql + `
		LIMIT {:limit}`
}

// tagParams are the filter's parameters with the range of tags that start with prefix.
func tagParams(f filter, prefix string) dbx.Params {
	params := dbx.Params{"tagFrom": prefix, "tagTo": prefix + "\U0010FFFF"}
	for k, v := range f.params {
		params[k] = v
	}
	return params
}

// tagForms are the prefixes asked for: the query and its singulars, each as typed, in lower case and capitalised.
func tagForms(query string) []string {
	q := strings.TrimSpace(query)
	var out []string
	seen := map[string]bool{}
	for _, base := range append([]string{q}, singulars(q)...) {
		lower := strings.ToLower(base)
		first, size := utf8.DecodeRuneInString(lower)
		for _, form := range []string{base, lower, string(unicode.ToUpper(first)) + lower[size:]} {
			if !seen[form] {
				seen[form] = true
				out = append(out, form)
			}
		}
	}
	return out
}

// searchTags finds up to limit items by tag, leaving out those in skip. An exact tag comes before a longer one, then the
// most recently changed.
func searchTags(app core.App, query string, f filter, limit int, skip map[string]bool) ([]ItemResult, error) {
	if limit <= 0 || utf8.RuneCountInString(strings.TrimSpace(query)) < MinTrigram {
		return nil, nil
	}
	forms := tagForms(query)
	exact := map[string]bool{}
	for _, form := range forms {
		exact[strings.ToLower(form)] = true
	}
	found := map[string]bool{}
	var out []ItemResult
	for _, form := range forms {
		params := tagParams(f, form)
		params["limit"] = candidatePool(limit) + len(skip)
		var rows []ItemResult
		if err := app.DB().NewQuery(tagQuery(f)).Bind(params).All(&rows); err != nil {
			return nil, err
		}
		for _, r := range rows {
			if skip[r.ID] || found[r.ID] || !strings.HasPrefix(r.Snippet, form) {
				continue
			}
			found[r.ID] = true
			tag := r.Snippet
			r.Match = "tag"
			r.Snippet = "Tagged <mark>" + html.EscapeString(tag[:len(form)]) + "</mark>" + html.EscapeString(tag[len(form):])
			// Rank holds 0 for an exact tag and 1 for a longer one.
			r.Rank = 1
			if exact[strings.ToLower(tag)] {
				r.Rank = 0
			}
			out = append(out, r)
		}
	}
	sort.SliceStable(out, func(a, b int) bool {
		if out[a].Rank != out[b].Rank {
			return out[a].Rank < out[b].Rank
		}
		return out[a].Updated > out[b].Updated
	})
	if len(out) > limit {
		out = out[:limit]
	}
	return out, nil
}
