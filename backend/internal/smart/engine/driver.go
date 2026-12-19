// @file driver.go
// @description Picks the rule that should drive a query: a selective, index-served candidate set (a tag, a star, a full-text match) that is joined first with CROSS JOIN, so SQLite starts from it instead of walking every row of a type.
// Used by: compile.go.
//
// Without this, a `type = 'file'` term makes the planner prefer the type index and test the candidate set row by row,
// which is a scan of a million files. The rule stays in the WHERE clause too; the join only fixes the order of the loops.
package engine

import (
	"unicode/utf8"

	"drift/internal/search"
	"drift/internal/smart"
)

// driverFrom returns the FROM clause that starts from the most selective top-level rule that applies, or "" when no
// rule qualifies (the planner then chooses). Only the rules of a top-level `all` group can drive.
func (b *builder) driverFrom(root smart.Group, applies func(smart.Rule) bool) (string, *smart.Rule) {
	if root.Op != "all" {
		return "", nil
	}
	// Priority: tag, star, content text, name.
	for pass := 0; pass < 4; pass++ {
		for _, n := range root.Rules {
			if n.Rule == nil || !applies(*n.Rule) {
				continue
			}
			if from, covers := b.driverOf(*n.Rule, pass); from != "" {
				if covers {
					return from, n.Rule
				}
				return from, nil
			}
		}
	}
	return "", nil
}

// driverOf returns the FROM clause a rule can drive, and whether that clause enforces the whole rule (a `has all of`
// list drives with its first tag only, so its rule is still tested).
func (b *builder) driverOf(r smart.Rule, pass int) (string, bool) {
	_, _, v, err := r.Resolve()
	if err != nil {
		return "", false
	}
	switch {
	case pass == 0 && r.Field == "tag" && (r.Op == "has_any" || r.Op == "has_all"):
		tags := v.Strings
		if r.Op == "has_all" {
			tags = tags[:1]
		}
		return "(SELECT DISTINCT item FROM item_tags WHERE workspace = " + b.bind(b.ctx.Workspace) + " AND tag IN (" + b.list(tags) + ")) tg CROSS JOIN items ON items.id = tg.item", r.Op == "has_any"
	case pass == 1 && r.Field == "starred" && r.Op == "is" && v.Bool:
		return "(SELECT item FROM user_item_state WHERE user = " + b.bind(b.ctx.UserID) + " AND starred = 1) tg CROSS JOIN items ON items.id = tg.item", true
	case pass == 1 && r.Field == "opened" && (r.Op == "within" || r.Op == "older_than"):
		base := "(SELECT item FROM user_item_state WHERE user = " + b.bind(b.ctx.UserID) + " AND lastOpened != '' AND "
		if r.Op == "within" {
			iv, _ := b.ctx.resolve("within", v)
			from, _ := iv.instants()
			return base + "lastOpened >= " + b.bind(from) + ") tg CROSS JOIN items ON items.id = tg.item", true
		}
		iv, _ := b.ctx.resolve("older_than", v)
		_, to := iv.instants()
		return base + "lastOpened < " + b.bind(to) + ") tg CROSS JOIN items ON items.id = tg.item", true
	case pass == 2 && r.Field == "text":
		q := search.FTSQuery(v.Text)
		if q == "" {
			return "", false
		}
		return "(SELECT rowid AS rid FROM items_fts WHERE items_fts MATCH " + b.bind(q) + ") tg CROSS JOIN items ON items.rowid = tg.rid", true
	case pass == 3 && r.Field == "name" && (r.Op == "contains" || r.Op == "starts_with") && utf8.RuneCountInString(v.Text) >= 3:
		return "(SELECT rowid AS rid FROM items_name_fts WHERE items_name_fts MATCH " + b.bind(search.PhraseQuery(v.Text, r.Op == "starts_with")) + ") tg CROSS JOIN items ON items.rowid = tg.rid", true
	}
	return "", false
}
