// @file rowsearch.go
// @description Search across the records of every base of a workspace (⌘K): the trigram index over the rows' search text finds candidates, which come back grouped under their base with the record's primary value and a highlighted snippet of the cell that matched.
// Used by: internal/search (`include=rows`). Contract in docs/api/search-export.md.
//
// The one place that reads `base_rows_fts` for a workspace-wide search. The index has the base id as a column
// (migration 044a): with up to 20 visible bases each gets its own MATCH on `base : "<id>" AND search : "<text>"`; with
// more, one MATCH on the search column is joined to the workspace's visible bases. Rows are never items: callers return them as their own group. Only live rows of
// live, visible bases of the workspace are found, so membership of the workspace (checked by the caller) is what lets
// someone see them. Queries shorter than a trigram find no rows.
package bases

import (
	"fmt"
	"html"
	"strings"
	"unicode/utf8"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

// RowHit is one record that matched a search.
type RowHit struct {
	ID       string `json:"id"`
	Base     string `json:"base"`
	BaseName string `json:"baseName"`
	Title    string `json:"title"`
	// Field and FieldName name the cell that matched; Snippet is that cell's text around the match, HTML-escaped
	// with <mark> around the hit.
	Field     string `json:"field"`
	FieldName string `json:"fieldName"`
	Snippet   string `json:"snippet"`
}

// RowSearch is a search of the rows of a workspace.
type RowSearch struct {
	Workspace string
	Query     string
	// ScopeFrom and ScopeTo, when set, keep the bases whose path lies in [ScopeFrom, ScopeTo) (a folder's subtree).
	ScopeFrom, ScopeTo string
	Limit              int
}

// rowSearchPool is how many candidates per wanted row the index is asked for (some are dropped with their base).
const rowSearchPool = 2

// perBaseSearches is how many visible bases are searched one MATCH each; a workspace with more uses one MATCH over
// the search column joined to its bases.
const perBaseSearches = 20

// SearchRows finds the records whose text holds the query, grouped by base in the order their first hit came.
func SearchRows(app core.App, s RowSearch) ([]RowHit, error) {
	q := strings.ToLower(strings.TrimSpace(s.Query))
	if utf8.RuneCountInString(q) < 3 || len(q) > 200 || s.Limit <= 0 {
		return []RowHit{}, nil
	}
	phrase := `search : "` + strings.ReplaceAll(q, `"`, `""`) + `"`
	params := dbx.Params{"ws": s.Workspace, "n": s.Limit * rowSearchPool}
	// The live, visible bases of the workspace (in the scope), for the items table aliased by prefix.
	basesWhere := func(prefix string) string {
		w := prefix + "workspace = {:ws} AND " + prefix + "type = 'base' AND " + prefix + "deleted = '' AND " + prefix + "hidden = 0"
		if s.ScopeFrom != "" {
			w += " AND " + prefix + "path >= {:from} AND " + prefix + "path < {:to}"
		}
		return w
	}
	params["from"], params["to"] = s.ScopeFrom, s.ScopeTo
	where := basesWhere("")
	// The bases the member can see, most recently changed first: one more than the per-base limit tells which plan to use.
	var visible []string
	if err := app.DB().NewQuery("SELECT id FROM items WHERE " + where + " ORDER BY updated DESC, id LIMIT {:cap}").
		Bind(dbx.Params{"ws": s.Workspace, "from": s.ScopeFrom, "to": s.ScopeTo, "cap": perBaseSearches + 1}).Column(&visible); err != nil {
		return nil, fmt.Errorf("list the bases of workspace %s: %w", s.Workspace, err)
	}
	var found []struct {
		ID   string `db:"id"`
		Base string `db:"base"`
	}
	if len(visible) <= perBaseSearches {
		// Few bases: one MATCH per base on (base, search), as the base's own search box does (migration 044a), so a text
		// that is common in other workspaces costs nothing here.
		for _, id := range visible {
			var rows []struct {
				ID   string `db:"id"`
				Base string `db:"base"`
			}
			match := `base : "` + strings.ReplaceAll(id, `"`, ``) + `" AND ` + phrase
			err := app.DB().NewQuery(`SELECT r.id, r.base FROM base_rows r WHERE r.rowid IN (SELECT rowid FROM base_rows_fts WHERE base_rows_fts MATCH {:m})
				AND r.base = {:b} AND r.deleted = '' LIMIT {:n}`).Bind(dbx.Params{"m": match, "b": id, "n": params["n"]}).All(&rows)
			if err != nil {
				return nil, fmt.Errorf("search the rows of base %s: %w", id, err)
			}
			found = append(found, rows...)
			if len(found) >= s.Limit*rowSearchPool {
				break
			}
		}
	} else {
		// Many bases: one MATCH over the search column, joined to the live, visible bases of the workspace.
		params["m"] = phrase
		err := app.DB().NewQuery(`SELECT r.id, r.base FROM base_rows_fts f JOIN base_rows r ON r.rowid = f.rowid JOIN items b ON b.id = r.base
			WHERE base_rows_fts MATCH {:m} AND r.workspace = {:ws} AND r.deleted = '' AND ` + basesWhere("b.") + `
			LIMIT {:n}`).Bind(params).All(&found)
		if err != nil {
			return nil, fmt.Errorf("search the rows of workspace %s: %w", s.Workspace, err)
		}
	}
	var order []string
	byBase := map[string][]string{}
	for _, f := range found {
		if _, ok := byBase[f.Base]; !ok {
			order = append(order, f.Base)
		}
		byBase[f.Base] = append(byBase[f.Base], f.ID)
	}
	out := []RowHit{}
	for _, id := range order {
		b, err := LoadBase(app.DB(), id)
		if err != nil {
			continue
		}
		rows, err := ByIDs(app, b, byBase[id], false)
		if err != nil {
			return nil, err
		}
		primary := b.primaryField()
		for _, r := range rows {
			if len(out) >= s.Limit {
				return out, nil
			}
			hit := RowHit{ID: r.ID, Base: b.ID, BaseName: itemTitle(b.Name), Title: strings.TrimSpace(exportText(primary, rowValue(primary, r), false))}
			hit.Field, hit.FieldName, hit.Snippet = matchedCell(b.Doc, r, q)
			out = append(out, hit)
		}
	}
	return out, nil
}

// matchedCell finds the first cell, in field order, whose text holds q (lower case) and cuts a snippet around it.
func matchedCell(doc *Doc, r Row, q string) (id, name, snippet string) {
	for _, fid := range doc.FieldOrder {
		f, ok := doc.field(fid)
		if !ok || !(f.Type.textual() || f.Type == TypeSelect || f.Type == TypeStatus || f.Type == TypeMultiSelect || f.Type == TypeNumber) {
			continue
		}
		text := exportText(f, r.Data[f.ID], false)
		if s, ok := snippetOf(text, q); ok {
			return f.ID, f.Name, s
		}
	}
	return "", "", ""
}

// snippetOf cuts the text around the first case-insensitive match of q, escaped, with <mark> around the match.
func snippetOf(text, q string) (string, bool) {
	runes := []rune(text)
	lower := []rune(strings.ToLower(text))
	want := []rune(q)
	if len(lower) != len(runes) {
		runes = lower // a letter whose lower case has another length: show the lower-cased text
	}
	at := -1
	for i := 0; i+len(want) <= len(lower); i++ {
		if string(lower[i:i+len(want)]) == q {
			at = i
			break
		}
	}
	if at < 0 {
		return "", false
	}
	const before, after = 30, 60
	from, to := max(at-before, 0), min(at+len(want)+after, len(runes))
	var b strings.Builder
	if from > 0 {
		b.WriteString("…")
	}
	b.WriteString(html.EscapeString(string(runes[from:at])))
	b.WriteString("<mark>")
	b.WriteString(html.EscapeString(string(runes[at : at+len(want)])))
	b.WriteString("</mark>")
	b.WriteString(html.EscapeString(string(runes[at+len(want) : to])))
	if to < len(runes) {
		b.WriteString("…")
	}
	return strings.Join(strings.Fields(b.String()), " "), true
}
