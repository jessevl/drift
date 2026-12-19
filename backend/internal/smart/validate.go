// @file validate.go
// @description Parses and validates a smart-folder document: closed enums, the catalog's fields and operators, and the size limits.
// Used by: the item create/update hooks, the package reader, and the evaluate endpoint (draft documents).
//
// Unknown fields and operators are rejected, never dropped, so a typo cannot turn into "match everything".
package smart

import (
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strings"
	"unicode/utf8"
)

// ErrInvalid wraps every validation failure.
var ErrInvalid = errors.New("invalid smart folder")

var (
	views      = []string{"list", "grid", "board", "calendar"}
	groupBys   = []string{"none", "kind", "folder", "due", "day"}
	sortBys    = []string{"due", "modified", "created", "name", "size", "taken"}
	sortDirs   = []string{"asc", "desc"}
	badges     = []string{"attention", "quiet"}
	scopeKinds = []string{"workspace", "folder"}
	groupOps   = []string{"all", "any"}
)

// Parse reads and validates a document.
func Parse(raw []byte) (Doc, error) {
	var d Doc
	if len(raw) > MaxDocBytes {
		return d, fail("the rules take more than %d KB", MaxDocBytes/1024)
	}
	if err := strictDecode(raw, &d); err != nil {
		return d, fail("%v", err)
	}
	return d, d.Validate()
}

// Validate checks a decoded document.
func (d Doc) Validate() error {
	if d.Version != Version {
		return fail("version must be %d", Version)
	}
	for _, k := range d.Show {
		if !slices.Contains(ShowKinds, k) {
			return fail("unknown kind %q in show", k)
		}
	}
	if len(d.Show) != len(uniq(d.Show)) {
		return fail("show lists a kind twice")
	}
	if slices.Contains(d.Show, RowKind) && len(d.Show) > 1 {
		return fail("records of bases are shown on their own")
	}
	if !slices.Contains(scopeKinds, d.Scope.Kind) {
		return fail("scope.kind must be workspace or folder")
	}
	if d.Scope.Kind == "folder" && (d.Scope.Folder == "" || len(d.Scope.Folder) > 40) {
		return fail("a folder scope needs a folder id")
	}
	if d.Scope.Kind == "workspace" && (d.Scope.Folder != "" || d.Scope.Subtree) {
		return fail("a workspace scope has no folder")
	}
	if !slices.Contains(views, d.Display.View) || !slices.Contains(groupBys, d.Display.GroupBy) ||
		!slices.Contains(sortBys, d.Display.SortBy) || !slices.Contains(sortDirs, d.Display.SortDir) {
		return fail("display has an unknown view, groupBy, sortBy or sortDir")
	}
	// "due" orders and groups records by their date field; items have no due date.
	if (d.Display.SortBy == "due" || d.Display.GroupBy == "due") && !d.ShowsRows() {
		return fail("sorting and grouping by due date are for records")
	}
	if !slices.Contains(badges, d.Placement.Badge) {
		return fail("placement.badge must be attention or quiet")
	}
	count := 0
	return d.Root.validate(1, &count)
}

func (g Group) validate(depth int, count *int) error {
	if depth > MaxDepth {
		return fail("rules nest at most %d levels", MaxDepth)
	}
	if !slices.Contains(groupOps, g.Op) {
		return fail("a group is all or any")
	}
	for _, n := range g.Rules {
		switch {
		case n.Group != nil:
			if err := n.Group.validate(depth+1, count); err != nil {
				return err
			}
		case n.Rule != nil:
			*count++
			if *count > MaxRules {
				return fail("at most %d rules", MaxRules)
			}
			if err := n.Rule.validate(); err != nil {
				return err
			}
		default:
			return fail("empty rule")
		}
	}
	return nil
}

func (r Rule) validate() error {
	f, ok := FieldByID(r.Field)
	if !ok {
		return fail("unknown field %q", r.Field)
	}
	o, ok := f.OperatorByID(r.Op)
	if !ok {
		return fail("unknown operator %q for %s", r.Op, f.Label)
	}
	if _, err := ParseValue(o.Value, r.Value); err != nil {
		return fail("%s %s: %v", f.Label, o.Label, err)
	}
	switch {
	case f.Column && strings.TrimSpace(r.Column) == "":
		return fail("%s needs the name of a field", f.Label)
	case f.Column && utf8.RuneCountInString(r.Column) > MaxTextRunes:
		return fail("a field name is at most %d characters", MaxTextRunes)
	case !f.Column && r.Column != "":
		return fail("%s takes no field name", f.Label)
	}
	return nil
}

// RowKind is the shown kind of records of bases. A smart folder shows them on their own (never mixed with items).
const RowKind = "row"

// ShowsRows reports whether the document lists records of bases instead of items.
func (d Doc) ShowsRows() bool { return len(d.Show) == 1 && d.Show[0] == RowKind }

// Resolve returns the catalog entries and parsed value of a rule.
func (r Rule) Resolve() (FieldDef, OperatorDef, Value, error) {
	f, ok := FieldByID(r.Field)
	if !ok {
		return f, OperatorDef{}, Value{}, fail("unknown field %q", r.Field)
	}
	o, ok := f.OperatorByID(r.Op)
	if !ok {
		return f, o, Value{}, fail("unknown operator %q", r.Op)
	}
	v, err := ParseValue(o.Value, r.Value)
	if err != nil {
		return f, o, v, fail("%s %s: %v", f.Label, o.Label, err)
	}
	return f, o, v, nil
}

func fail(format string, args ...any) error {
	return fmt.Errorf("%w: %s", ErrInvalid, fmt.Sprintf(format, args...))
}

func uniq(in []string) []string {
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

// ParseString is Parse for a stored document column ("" and "null" are errors). Task rules an older document still has
// are dropped, not rejected (see ParseStored).
func ParseString(doc string) (Doc, error) {
	doc = strings.TrimSpace(doc)
	if doc == "" || doc == "null" {
		return Doc{}, fail("the document is empty")
	}
	d, _, err := ParseStored([]byte(doc))
	return d, err
}

// Canonical re-encodes a document the way the server stores derived data (used for hashing in ETags).
func (d Doc) Canonical() []byte {
	b, _ := json.Marshal(d)
	return b
}
