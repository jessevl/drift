// @file fields.go
// @description One compile function per rule field: the SQL of a rule over an items row, and whether an index serves it. Adding a field means adding one case here (plus its entry in shared/smart-fields.json and a plan test).
// Used by: compile.go.
//
// Semantics: a missing value never matches a positive operator and always matches a negative one; `me` is the
// requester; a reference to a deleted folder or an unknown user matches nothing; trashed and hidden rows never reach
// here (the arm filters them). Item rows are the unqualified `items`.
package engine

import (
	"fmt"
	"math"
	"strings"
	"unicode/utf8"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/places"
	"drift/internal/search"
	"drift/internal/smart"
)

// rule compiles one rule for an items arm.
func (b *builder) rule(r smart.Rule) (sql string, seekable bool, err error) {
	_, o, v, err := r.Resolve()
	if err != nil {
		return "", false, err
	}
	switch r.Field {
	case "kind":
		s := b.kindSQL(v.Strings)
		if r.Op == "is_not" {
			s = "NOT " + s
		}
		return s, false, nil
	case "name":
		return b.name(r.Op, v.Text)
	case "text":
		return b.text(v.Text)
	case "tag":
		return b.tag(r.Op, v.Strings)
	case "person":
		if r.Op == "in_photo" || r.Op == "not_in_photo" {
			return b.inPhoto(r.Op == "not_in_photo", v.Text), r.Op == "in_photo", nil
		}
		return b.person(r.Op, v.Strings), false, nil
	case "modified":
		return b.instantRange("updated", o.ID, v, false, false), true, nil
	case "created":
		return b.instantRange("created", o.ID, v, false, false), false, nil
	case "taken":
		return b.instantRange("takenLocal", o.ID, v, true, true), true, nil
	case "opened":
		return b.opened(r.Op, v), r.Op != "never", nil
	case "starred":
		in := v.Bool == (r.Op == "is")
		sub := "items.id " + notIn(!in) + " (SELECT item FROM user_item_state WHERE user = " + b.bind(b.ctx.UserID) + " AND starred = 1)"
		return sub, in, nil
	case "location":
		s, err := b.location(v, r.Op == "not_in")
		return s, r.Op == "in", err
	case "place":
		if r.Op == "any" {
			// The condition of the partial index idx_items_gps: photos with a position.
			return "(lat != 0 OR lon != 0)", true, nil
		}
		return b.place(v), true, nil
	case "screenshot":
		// Images the extraction job marked `meta.screenshot` (the Screenshots chip of Photos); videos never are.
		shot := "(mime LIKE 'image/%' AND COALESCE(json_extract(meta, '$.screenshot'), 0) = 1)"
		if v.Bool != (r.Op == "is") {
			return "NOT " + shot, false, nil
		}
		return shot, true, nil
	case "size":
		return b.size(r.Op, v), true, nil
	}
	return "", false, fmt.Errorf("no compiler for field %q", r.Field)
}

func notIn(negate bool) string {
	if negate {
		return "NOT IN"
	}
	return "IN"
}

// likeArg escapes LIKE wildcards of user text; patterns use ESCAPE '\'.
func likeArg(s string) string {
	return strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`).Replace(s)
}

func (b *builder) name(op, text string) (string, bool, error) {
	text = strings.TrimSpace(text)
	switch op {
	case "is":
		return "name = " + b.bind(text) + " COLLATE NOCASE", false, nil
	case "starts_with":
		if utf8.RuneCountInString(text) >= 3 {
			return "items.rowid IN (SELECT rowid FROM items_name_fts WHERE items_name_fts MATCH " + b.bind(search.PhraseQuery(text, true)) + ")", true, nil
		}
		return "name LIKE " + b.bind(likeArg(text)+"%") + ` ESCAPE '\'`, false, nil
	}
	if utf8.RuneCountInString(text) >= 3 {
		return "items.rowid IN (SELECT rowid FROM items_name_fts WHERE items_name_fts MATCH " + b.bind(search.PhraseQuery(text, false)) + ")", true, nil
	}
	return "name LIKE " + b.bind("%"+likeArg(text)+"%") + ` ESCAPE '\'`, false, nil
}

func (b *builder) text(words string) (string, bool, error) {
	q := search.FTSQuery(words)
	if q == "" {
		return "0", false, nil
	}
	return "items.rowid IN (SELECT rowid FROM items_fts WHERE items_fts MATCH " + b.bind(q) + ")", true, nil
}

func (b *builder) tag(op string, tags []string) (string, bool, error) {
	ws := b.bind(b.ctx.Workspace)
	switch op {
	case "has_any":
		return "items.id IN (SELECT item FROM item_tags WHERE workspace = " + ws + " AND tag IN (" + b.list(tags) + "))", true, nil
	case "has_all":
		parts := make([]string, 0, len(tags))
		for _, tag := range uniqueStrings(tags) {
			parts = append(parts, "items.id IN (SELECT item FROM item_tags WHERE workspace = "+ws+" AND tag = "+b.bind(tag)+")")
		}
		return strings.Join(parts, " AND "), true, nil
	case "has_none":
		return "items.id NOT IN (SELECT item FROM item_tags WHERE workspace = " + ws + " AND tag IN (" + b.list(tags) + "))", false, nil
	}
	return "items.id NOT IN (SELECT item FROM item_tags WHERE workspace = " + ws + ")", false, nil
}

func uniqueStrings(in []string) []string {
	seen := map[string]bool{}
	var out []string
	for _, s := range in {
		if !seen[s] {
			seen[s] = true
			out = append(out, s)
		}
	}
	return out
}

func (b *builder) person(op string, ids []string) string {
	column := "createdBy"
	if op == "modified_by" || op == "not_modified_by" {
		column = "updatedBy"
	}
	in := "COALESCE(" + column + ", '') IN (" + b.people(ids) + ")"
	if strings.HasPrefix(op, "not_") {
		return "NOT " + in
	}
	return in
}

// inPhoto matches photos with a face of the person with that name (People, migration 043a): the name is the filter
// value, so a smart album keeps working after a merge or a rename back. idx_people_name finds the person, then
// idx_faces_person the photos. With People off there are no faces, so nothing matches.
func (b *builder) inPhoto(negate bool, name string) string {
	ws := b.bind(b.ctx.Workspace)
	sub := "items.id " + notIn(negate) + " (SELECT f.item FROM people p JOIN faces f ON f.workspace = p.workspace AND f.person = p.id WHERE p.workspace = " + ws +
		" AND p.nameKey = " + b.bind(strings.ToLower(strings.TrimSpace(name))) + " AND p.nameKey != '')"
	return sub
}

// instantRange compiles a date operator over a database time column: UTC instants, or with wall the local capture time
// (`takenLocal`, compared with local midnights as written). A missing time (”), as of photos without a
// capture date, never matches.
func (b *builder) instantRange(column, op string, v smart.Value, nonEmpty, wall bool) string {
	iv, ok := b.ctx.resolve(op, v)
	if !ok {
		return "0"
	}
	from, to := iv.instants()
	if wall {
		from, to = iv.wall()
	}
	var conds []string
	if nonEmpty {
		conds = append(conds, column+" != ''")
	}
	if from != "" {
		conds = append(conds, column+" >= "+b.bind(from))
	}
	if to != "" {
		conds = append(conds, column+" < "+b.bind(to))
	}
	if len(conds) == 0 {
		return "1"
	}
	return strings.Join(conds, " AND ")
}

func (b *builder) opened(op string, v smart.Value) string {
	user := b.bind(b.ctx.UserID)
	base := "SELECT item FROM user_item_state WHERE user = " + user + " AND lastOpened != ''"
	switch op {
	case "never":
		return "items.id NOT IN (" + base + ")"
	case "older_than":
		iv, _ := b.ctx.resolve("older_than", v)
		_, to := iv.instants()
		return "items.id IN (" + base + " AND lastOpened < " + b.bind(to) + ")"
	}
	iv, _ := b.ctx.resolve("within", v)
	from, _ := iv.instants()
	return "items.id IN (" + base + " AND lastOpened >= " + b.bind(from) + ")"
}

func (b *builder) size(op string, v smart.Value) string {
	switch op {
	case "less_than":
		return "type = 'file' AND size < " + b.bind(v.Bytes)
	case "between":
		return "type = 'file' AND size >= " + b.bind(v.Min) + " AND size <= " + b.bind(v.Max)
	}
	return "type = 'file' AND size > " + b.bind(v.Bytes)
}

// location compiles "is in" a folder. A folder that is gone (or trashed, or in another workspace) matches nothing, for
// both `in` and `not in`: a dangling reference must never turn into "everything".
func (b *builder) location(v smart.Value, negate bool) (string, error) {
	if v.Folder == smart.RootFolder {
		// The workspace root: its direct children are the items with no parent; "with subfolders" is everything.
		cond := "1"
		if !v.Subtree {
			cond = "parent = ''"
		}
		if negate {
			return "NOT (" + cond + ")", nil
		}
		return cond, nil
	}
	var path string
	err := b.ctx.App.DB().NewQuery(`SELECT path FROM items WHERE id = {:id} AND workspace = {:ws} AND type = 'folder' AND deleted = ''`).
		Bind(dbx.Params{"id": v.Folder, "ws": b.ctx.Workspace}).Row(&path)
	if err != nil {
		return "0", nil // not found
	}
	var cond string
	if v.Subtree {
		prefix := path + v.Folder + "/"
		cond = "path >= " + b.bind(prefix) + " AND " + "path < " + b.bind(prefix+"\U0010FFFF")
	} else {
		cond = "parent = " + b.bind(v.Folder)
	}
	if negate {
		return "NOT (" + cond + ")", nil
	}
	return cond, nil
}

// place compiles "near a point": a bounding box that idx_items_gps serves, then the distance on the rows the box
// returns. Distance is the equirectangular approximation (within half a percent up to a few hundred kilometres), which
// SQLite can compute without trigonometry; longitude differences wrap at the antimeridian. Photos without a position
// are (0, 0) and never match (the condition is the one of the partial index).
func (b *builder) place(v smart.Value) string {
	box := places.BoxAround(v.Lat, v.Lon, v.RadiusKm)
	cosLat := math.Cos(v.Lat * math.Pi / 180)
	const kmPerDegree = 111.195
	dLat := "(lat - " + b.bind(v.Lat) + ")"
	dLon := "MIN(ABS(lon - " + b.bind(v.Lon) + "), 360 - ABS(lon - " + b.bind(v.Lon) + "))"
	lonCond := "lon BETWEEN " + b.bind(box.MinLon) + " AND " + b.bind(box.MaxLon)
	if box.Wraps {
		lonCond = "(lon >= " + b.bind(box.MinLon) + " OR lon <= " + b.bind(box.MaxLon) + ")"
	}
	km := b.bind(kmPerDegree)
	return "(lat != 0 OR lon != 0) AND lat BETWEEN " + b.bind(box.MinLat) + " AND " + b.bind(box.MaxLat) + " AND " + lonCond +
		" AND (" + dLat + " * " + km + ") * (" + dLat + " * " + km + ") + (" + dLon + " * " + km + " * " + b.bind(cosLat) + ") * (" + dLon + " * " + km + " * " + b.bind(cosLat) + ") <= " + b.bind(v.RadiusKm*v.RadiusKm)
}
