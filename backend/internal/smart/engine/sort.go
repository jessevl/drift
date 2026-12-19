// @file sort.go
// @description The sort key of each arm and the keyset condition that continues after a position, with missing keys last in both directions.
// Used by: evaluate.go and classify (compile.go).
package engine

import (
	"strconv"

	"drift/internal/smart"
)

type sortSpec struct {
	by, dir string
}

func sortOf(d smart.Display) sortSpec { return sortSpec{by: d.SortBy, dir: d.SortDir} }

func (s sortSpec) desc() bool    { return s.dir == "desc" }
func (s sortSpec) numeric() bool { return s.by == "size" }

// key describes the sort column of one arm.
type key struct {
	expr     string // SQL expression the rows are ordered by; "" when the arm has no such key (every row has a missing key)
	nullable bool   // some rows have no key (they sort last)
}

func (s sortSpec) key() key {
	switch s.by {
	case "modified":
		return key{expr: "updated"}
	case "created":
		return key{expr: "created"}
	case "name":
		return key{expr: "name COLLATE NOCASE"}
	case "size":
		return key{expr: "size"}
	case "taken":
		return key{expr: "NULLIF(takenLocal, '')", nullable: true}
	}
	return key{}
}

// indexedFor reports whether walking the sort key's index is what orders the arm (the "ordered-scan" plan).
func (s sortSpec) indexedFor() bool {
	return s.by == "modified" || s.by == "taken"
}

// position is where an arm stopped: the key (nil when missing) and id of the last row it delivered.
type position struct {
	Key any    `json:"k"`
	ID  string `json:"i"`
	Set bool   `json:"s"`
}

// orderBy is the ORDER BY clause of an arm; id is the arm's id column.
func (s sortSpec) orderBy(k key, id string) string {
	dir := "ASC"
	if s.desc() {
		dir = "DESC"
	}
	if k.expr == "" {
		return "ORDER BY " + id + " " + dir
	}
	if k.nullable {
		return "ORDER BY sk " + dir + " NULLS LAST, " + id + " " + dir
	}
	return "ORDER BY " + k.expr + " " + dir + ", " + id + " " + dir
}

// after is the condition that continues after a position; parameters are bound through b.
func (s sortSpec) after(k key, p position, b *builder) string {
	const id = "id"
	cmp := ">"
	if s.desc() {
		cmp = "<"
	}
	if k.expr == "" {
		return id + " " + cmp + " " + b.bind(p.ID)
	}
	if p.Key == nil {
		// Past the keyed rows: only the rows without a key remain.
		return "(" + k.expr + " IS NULL AND " + id + " " + cmp + " " + b.bind(p.ID) + ")"
	}
	if k.nullable {
		return "((" + k.expr + " " + cmp + " " + b.bind(p.Key) + ") OR (" + k.expr + " = " + b.bind(p.Key) + " AND " + id + " " + cmp + " " + b.bind(p.ID) + ") OR " + k.expr + " IS NULL)"
	}
	return "(" + k.expr + ", " + id + ") " + cmp + " (" + b.bind(p.Key) + ", " + b.bind(p.ID) + ")"
}

// selectSQL is one arm's query for the rows after a position.
func (s sortSpec) selectSQL(a arm, p position, limit int) (string, map[string]any) {
	k := s.key()
	b := &builder{params: cloneParams(a.params), n: len(a.params) + 1000}
	sk := "NULL"
	if k.expr != "" {
		sk = k.expr
	}
	const id = "id"
	where := a.where
	if p.Set {
		where += " AND " + s.after(k, p, b)
	}
	return "SELECT " + id + " AS id, " + sk + " AS sk FROM " + a.from + " WHERE " + where + " " + s.orderBy(k, id) + " LIMIT " + strconv.Itoa(limit), b.params
}

func cloneParams(in map[string]any) map[string]any {
	out := make(map[string]any, len(in)+4)
	for k, v := range in {
		out[k] = v
	}
	return out
}
