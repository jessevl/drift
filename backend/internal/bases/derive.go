// @file derive.go
// @description What the server derives from a row's cells: the search text, the base_links, and the shape check of each cell against its field type.
// Used by: rows (flush), batch, package import.
package bases

import (
	"bytes"
	"encoding/json"
	"fmt"
	"regexp"
	"sort"
	"strings"
)

var (
	itemIDPattern = regexp.MustCompile(`^[a-z0-9]{15}$`)
	shaPattern    = regexp.MustCompile(`^[0-9a-f]{64}$`)
)

type link struct{ field, target, kind string }

// isNull reports whether a raw cell is absent or JSON null, which clears the cell.
func isNull(v json.RawMessage) bool {
	t := bytes.TrimSpace(v)
	return len(t) == 0 || bytes.Equal(t, []byte("null"))
}

// checkCell validates a cell value against its field. Computed and virtual fields never reach here.
func checkCell(f FieldDef, v json.RawMessage) error {
	if isNull(v) {
		return nil
	}
	fail := func(want string) error { return fmt.Errorf("%s expects %s", f.Name, want) }
	switch f.Type {
	case TypeText, TypeLongText, TypeURL, TypeEmail, TypePhone, TypeSelect, TypeStatus, TypePage:
		var s string
		if json.Unmarshal(v, &s) != nil {
			return fail("text")
		}
		if f.Type == TypeText && strings.ContainsAny(s, "\n\r") {
			// A single-line field keeps what was pasted but not its line breaks.
			return nil
		}
	case TypeNumber, TypeRating, TypeProgress:
		var n float64
		if json.Unmarshal(v, &n) != nil {
			return fail("a number")
		}
	case TypeCheckbox:
		var b bool
		if json.Unmarshal(v, &b) != nil {
			return fail("true or false")
		}
	case TypeMultiSelect, TypeRelation, TypeItem:
		var ids []string
		if json.Unmarshal(v, &ids) != nil {
			return fail("a list of ids")
		}
	case TypeMember:
		var one string
		var many []string
		if json.Unmarshal(v, &one) != nil && json.Unmarshal(v, &many) != nil {
			return fail("a member id or a list of them")
		}
	case TypeDate:
		var s string
		var r struct {
			Start string `json:"start"`
			End   string `json:"end"`
		}
		if json.Unmarshal(v, &s) != nil && json.Unmarshal(v, &r) != nil {
			return fail("a date or a {start, end} range")
		}
	case TypeAttachment:
		var files []struct {
			Blob string `json:"blob"`
			Name string `json:"name"`
		}
		if json.Unmarshal(v, &files) != nil {
			return fail("a list of files")
		}
		for _, a := range files {
			if !shaPattern.MatchString(a.Blob) {
				return fail("files with a blob hash")
			}
		}
	}
	return nil
}

// searchText is the lower-cased text of a row's textual cells and select option names, for the row search box.
func searchText(doc *Doc, data map[string]json.RawMessage) string {
	ids := make([]string, 0, len(data))
	for id := range data {
		ids = append(ids, id)
	}
	sort.Strings(ids)
	var b strings.Builder
	for _, id := range ids {
		f, ok := doc.field(id)
		if !ok {
			continue
		}
		v := data[id]
		switch {
		case f.Type.textual():
			var s string
			if json.Unmarshal(v, &s) == nil && s != "" {
				b.WriteString(s)
				b.WriteByte('\n')
			}
		case f.Type == TypeSelect || f.Type == TypeStatus || f.Type == TypeMultiSelect:
			var picked []string
			var one string
			if json.Unmarshal(v, &one) == nil {
				picked = []string{one}
			} else if json.Unmarshal(v, &picked) != nil {
				continue
			}
			for _, opt := range f.options() {
				for _, p := range picked {
					if opt.ID == p {
						b.WriteString(opt.Name)
						b.WriteByte('\n')
					}
				}
			}
		case f.Type == TypeNumber:
			var n json.Number
			if json.Unmarshal(v, &n) == nil {
				b.WriteString(n.String())
				b.WriteByte('\n')
			}
		}
		if b.Len() > maxSearchBytes {
			break
		}
	}
	s := strings.ToLower(b.String())
	if len(s) > maxSearchBytes {
		s = strings.ToValidUTF8(s[:maxSearchBytes], "")
	}
	return s
}

// rowLinks lists the base_links a row's cells imply, deduplicated.
func rowLinks(doc *Doc, data map[string]json.RawMessage) []link {
	var out []link
	seen := map[link]bool{}
	add := func(l link) {
		if l.target != "" && !seen[l] {
			seen[l] = true
			out = append(out, l)
		}
	}
	for id, v := range data {
		f, ok := doc.field(id)
		if !ok || isNull(v) {
			continue
		}
		kind := linkKind(f.Type)
		if kind == "" {
			continue
		}
		switch f.Type {
		case TypePage:
			var s string
			if json.Unmarshal(v, &s) == nil && itemIDPattern.MatchString(s) {
				add(link{id, s, kind})
			}
		case TypeItem, TypeRelation:
			var ids []string
			if json.Unmarshal(v, &ids) == nil {
				for _, t := range ids {
					if itemIDPattern.MatchString(t) {
						add(link{id, t, kind})
					}
				}
			}
		case TypeAttachment:
			var files []struct {
				Blob string `json:"blob"`
			}
			if json.Unmarshal(v, &files) == nil {
				for _, a := range files {
					if shaPattern.MatchString(a.Blob) {
						add(link{id, a.Blob, kind})
					}
				}
			}
		}
	}
	return out
}

// touchesLinks reports whether a cell of this field changes the row's links.
func touchesLinks(doc *Doc, field string) bool {
	f, ok := doc.field(field)
	return ok && linkKind(f.Type) != ""
}
