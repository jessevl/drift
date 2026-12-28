// @file convert_rules.go
// @description The conversion rules of a field type change, one table: what a cell of one kind becomes in a field of another.
// Used by: convert.go (the preview and the rewrite).
//
// A rule returns the new cell value, or false when the cell does not fit. A cell that does not fit is never dropped: the
// rewrite clears it and keeps its text under the row's "~<field id>" key (see convert.go), and the preview counts it as
// not convertible. Rules mirror what typing or pasting text into a field of the target type does on the client
// (`parseCellText` in items/bases/format.ts), but are stricter where a rule would lose information (a rating is not
// rounded, a multi-select with several values does not become a single select).
//
//	from \ to      text family   number family   checkbox   select/status   multi-select   date
//	text family    same text     parsed number   yes/no     option by name  options by     ISO date
//	                                              words                     name, split    parsed
//	number family  plain digits  range checked   non-zero   (no)            (no)           (no)
//	checkbox       Yes / No      1 / 0           same       (no)            (no)           (no)
//	select/status  option name   (no)            (no)       option by name  one option     (no)
//	multi-select   names, joined (no)            (no)       one option only options by     (no)
//	date           ISO text      (no)            (no)       (no)            (no)           same
package bases

import (
	"crypto/sha1"
	"encoding/json"
	"math"
	"regexp"
	"strconv"
	"strings"
	"time"
)

// family groups the field types that convert alike.
type family int

const (
	famText family = iota + 1
	famNumber
	famCheck
	famSelect
	famMulti
	famDate
)

func familyOf(t FieldType) (family, bool) {
	switch t {
	case TypeText, TypeLongText, TypeURL, TypeEmail, TypePhone:
		return famText, true
	case TypeNumber, TypeRating, TypeProgress:
		return famNumber, true
	case TypeCheckbox:
		return famCheck, true
	case TypeSelect, TypeStatus:
		return famSelect, true
	case TypeMultiSelect:
		return famMulti, true
	case TypeDate:
		return famDate, true
	}
	return 0, false
}

// converter holds one field's conversion: the two definitions and the options the target has so far (created ones included).
type converter struct {
	from, to FieldDef
	fromFam  family
	toFam    family

	opts    []Option
	created []Option
	byName  map[string]string
	byID    map[string]bool
	names   map[string]string // source option id -> name
	maxStar int
}

func newConverter(from, to FieldDef, targetOptions []Option) (*converter, bool) {
	ff, ok1 := familyOf(from.Type)
	tf, ok2 := familyOf(to.Type)
	if !ok1 || !ok2 {
		return nil, false
	}
	c := &converter{from: from, to: to, fromFam: ff, toFam: tf, byName: map[string]string{}, byID: map[string]bool{}, names: map[string]string{}, maxStar: 5}
	for _, o := range from.options() {
		c.names[o.ID] = o.Name
	}
	c.opts = append(c.opts, targetOptions...)
	for _, o := range c.opts {
		c.byName[strings.ToLower(o.Name)] = o.ID
		c.byID[o.ID] = true
	}
	var cfg struct {
		Max int `json:"max"`
	}
	if json.Unmarshal(to.Config, &cfg) == nil && cfg.Max > 0 {
		c.maxStar = cfg.Max
	}
	return c, true
}

// optionFor finds the target option with this name (case-insensitive) or creates it. Created ids come from the name, so
// the preview and the rewrite agree on them.
func (c *converter) optionFor(name string) string {
	key := strings.ToLower(name)
	if id, ok := c.byName[key]; ok {
		return id
	}
	sum := sha1.Sum([]byte(key))
	id := "o_" + strconv.FormatUint(uint64(sum[0])<<24|uint64(sum[1])<<16|uint64(sum[2])<<8|uint64(sum[3]), 36)
	for c.byID[id] {
		id += "x"
	}
	opt := Option{ID: id, Name: name}
	if c.to.Type == TypeStatus {
		opt.Group = "todo"
	}
	c.opts = append(c.opts, opt)
	c.created = append(c.created, opt)
	c.byName[key] = id
	c.byID[id] = true
	return id
}

// mapOption keeps an option id the target already has, else goes by name.
func (c *converter) mapOption(id string) (string, bool) {
	if c.byID[id] {
		return id, true
	}
	name, ok := c.names[id]
	if !ok || strings.TrimSpace(name) == "" {
		return "", false
	}
	return c.optionFor(name), true
}

func parseISODate(text string) (string, bool) {
	if isoDateTime.MatchString(text) {
		layouts := []string{"2006-01-02", time.RFC3339, "2006-01-02T15:04", "2006-01-02T15:04:05", "2006-01-02T15:04:05.999999999"}
		if len(text) == 10 {
			layouts = layouts[:1]
		}
		for _, layout := range layouts {
			if _, err := time.Parse(layout, text); err == nil {
				return text, true
			}
		}
		return "", false
	}
	for _, layout := range []string{"1/2/2006", "2 Jan 2006", "2 January 2006", "Jan 2, 2006", "January 2, 2006"} {
		if t, err := time.Parse(layout, text); err == nil {
			return t.Format("2006-01-02"), true
		}
	}
	return "", false
}

// rangeSeparator splits "A to B" and "A – B" (also the em dash and a spaced hyphen); the spaces keep ISO hyphens whole.
var rangeSeparator = regexp.MustCompile(`\s+(?:to|[–—-])\s+`)

// parseDateText reads a single date or a range of two. A reversed range is swapped and an equal one is a plain date,
// the same rules the grid applies to a range it builds.
func parseDateText(text string) (json.RawMessage, bool) {
	sides := rangeSeparator.Split(text, -1)
	if len(sides) != 2 {
		iso, ok := parseISODate(text)
		if !ok {
			return nil, false
		}
		return quote(iso), true
	}
	from, ok1 := parseISODate(strings.TrimSpace(sides[0]))
	to, ok2 := parseISODate(strings.TrimSpace(sides[1]))
	if !ok1 || !ok2 {
		return nil, false
	}
	if to < from {
		from, to = to, from
	}
	if from == to {
		return quote(from), true
	}
	b, err := json.Marshal(map[string]string{"start": from, "end": to})
	return b, err == nil
}

var (
	isoDateTime = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})?)?$`)
	numberJunk  = regexp.MustCompile(`[\s,$€£¥%]`)
	listSplit   = regexp.MustCompile(`[,;]`)
	yesWords    = map[string]bool{"true": true, "yes": true, "y": true, "1": true, "x": true, "✓": true, "checked": true}
	noWords     = map[string]bool{"false": true, "no": true, "n": true, "0": true, "unchecked": true}
)

func quote(s string) json.RawMessage {
	b, _ := json.Marshal(s)
	return b
}

func formatNumber(n float64) string { return strconv.FormatFloat(n, 'f', -1, 64) }

// textOf renders a cell of the source field as text: what a text field would hold and what a failed cell keeps.
func (c *converter) textOf(v json.RawMessage) (string, bool) {
	switch c.fromFam {
	case famText:
		var s string
		return s, json.Unmarshal(v, &s) == nil
	case famNumber:
		var n float64
		if json.Unmarshal(v, &n) != nil {
			return "", false
		}
		return formatNumber(n), true
	case famCheck:
		var b bool
		if json.Unmarshal(v, &b) != nil {
			return "", false
		}
		if b {
			return "Yes", true
		}
		return "No", true
	case famSelect:
		var id string
		if json.Unmarshal(v, &id) != nil {
			return "", false
		}
		name, ok := c.names[id]
		return name, ok
	case famMulti:
		var ids []string
		if json.Unmarshal(v, &ids) != nil {
			return "", false
		}
		parts := make([]string, 0, len(ids))
		for _, id := range ids {
			name, ok := c.names[id]
			if !ok {
				return "", false
			}
			parts = append(parts, name)
		}
		return strings.Join(parts, ", "), true
	case famDate:
		var s string
		if json.Unmarshal(v, &s) == nil {
			return s, true
		}
		var r struct{ Start, End string }
		if json.Unmarshal(v, &r) != nil || r.Start == "" {
			return "", false
		}
		if r.End != "" {
			return r.Start + " to " + r.End, true
		}
		return r.Start, true
	}
	return "", false
}

// numberTarget checks a number against the target type's range.
func (c *converter) numberTarget(n float64) (json.RawMessage, bool) {
	if math.IsNaN(n) || math.IsInf(n, 0) {
		return nil, false
	}
	switch c.to.Type {
	case TypeRating:
		if n != math.Trunc(n) || n < 0 || n > float64(c.maxStar) {
			return nil, false
		}
	case TypeProgress:
		if n < 0 || n > 100 {
			return nil, false
		}
	}
	b, _ := json.Marshal(n)
	return b, true
}

type rule func(c *converter, v json.RawMessage) (json.RawMessage, bool)

// rules is the table: the rule for each (source family, target family) pair. A pair that is not listed converts nothing.
var rules = map[[2]family]rule{
	{famText, famText}: func(c *converter, v json.RawMessage) (json.RawMessage, bool) {
		s, ok := c.textOf(v)
		return quote(s), ok
	},
	{famText, famNumber}: func(c *converter, v json.RawMessage) (json.RawMessage, bool) {
		s, ok := c.textOf(v)
		cleaned := numberJunk.ReplaceAllString(s, "")
		if !ok || cleaned == "" {
			return nil, false
		}
		n, err := strconv.ParseFloat(cleaned, 64)
		if err != nil {
			return nil, false
		}
		return c.numberTarget(n)
	},
	{famText, famCheck}: func(c *converter, v json.RawMessage) (json.RawMessage, bool) {
		s, ok := c.textOf(v)
		word := strings.ToLower(strings.TrimSpace(s))
		switch {
		case !ok:
			return nil, false
		case yesWords[word]:
			return json.RawMessage(`true`), true
		case noWords[word]:
			return json.RawMessage(`false`), true
		}
		return nil, false
	},
	{famText, famSelect}: func(c *converter, v json.RawMessage) (json.RawMessage, bool) {
		s, ok := c.textOf(v)
		if s = strings.TrimSpace(s); !ok || s == "" {
			return nil, false
		}
		return quote(c.optionFor(s)), true
	},
	{famText, famMulti}: func(c *converter, v json.RawMessage) (json.RawMessage, bool) {
		s, ok := c.textOf(v)
		if !ok {
			return nil, false
		}
		ids := []string{}
		for _, part := range listSplit.Split(s, -1) {
			if part = strings.TrimSpace(part); part != "" {
				id := c.optionFor(part)
				if !contains(ids, id) {
					ids = append(ids, id)
				}
			}
		}
		if len(ids) == 0 {
			return nil, false
		}
		b, _ := json.Marshal(ids)
		return b, true
	},
	{famText, famDate}: func(c *converter, v json.RawMessage) (json.RawMessage, bool) {
		s, ok := c.textOf(v)
		if !ok {
			return nil, false
		}
		return parseDateText(strings.TrimSpace(s))
	},

	{famNumber, famText}: func(c *converter, v json.RawMessage) (json.RawMessage, bool) {
		s, ok := c.textOf(v)
		return quote(s), ok
	},
	{famNumber, famNumber}: func(c *converter, v json.RawMessage) (json.RawMessage, bool) {
		var n float64
		if json.Unmarshal(v, &n) != nil {
			return nil, false
		}
		return c.numberTarget(n)
	},
	{famNumber, famCheck}: func(c *converter, v json.RawMessage) (json.RawMessage, bool) {
		var n float64
		if json.Unmarshal(v, &n) != nil {
			return nil, false
		}
		return json.RawMessage(strconv.FormatBool(n != 0)), true
	},

	{famCheck, famText}: func(c *converter, v json.RawMessage) (json.RawMessage, bool) {
		s, ok := c.textOf(v)
		return quote(s), ok
	},
	{famCheck, famNumber}: func(c *converter, v json.RawMessage) (json.RawMessage, bool) {
		var b bool
		if json.Unmarshal(v, &b) != nil {
			return nil, false
		}
		if b {
			return c.numberTarget(1)
		}
		return c.numberTarget(0)
	},

	{famSelect, famText}: func(c *converter, v json.RawMessage) (json.RawMessage, bool) {
		s, ok := c.textOf(v)
		return quote(s), ok
	},
	{famSelect, famSelect}: func(c *converter, v json.RawMessage) (json.RawMessage, bool) {
		var id string
		if json.Unmarshal(v, &id) != nil {
			return nil, false
		}
		to, ok := c.mapOption(id)
		return quote(to), ok
	},
	{famSelect, famMulti}: func(c *converter, v json.RawMessage) (json.RawMessage, bool) {
		var id string
		if json.Unmarshal(v, &id) != nil {
			return nil, false
		}
		to, ok := c.mapOption(id)
		b, _ := json.Marshal([]string{to})
		return b, ok
	},

	{famMulti, famText}: func(c *converter, v json.RawMessage) (json.RawMessage, bool) {
		s, ok := c.textOf(v)
		return quote(s), ok
	},
	{famMulti, famSelect}: func(c *converter, v json.RawMessage) (json.RawMessage, bool) {
		var ids []string
		if json.Unmarshal(v, &ids) != nil || len(ids) != 1 {
			return nil, false
		}
		to, ok := c.mapOption(ids[0])
		return quote(to), ok
	},
	{famMulti, famMulti}: func(c *converter, v json.RawMessage) (json.RawMessage, bool) {
		var ids []string
		if json.Unmarshal(v, &ids) != nil {
			return nil, false
		}
		out := make([]string, 0, len(ids))
		for _, id := range ids {
			to, ok := c.mapOption(id)
			if !ok {
				return nil, false
			}
			if !contains(out, to) {
				out = append(out, to)
			}
		}
		b, _ := json.Marshal(out)
		return b, true
	},

	{famDate, famText}: func(c *converter, v json.RawMessage) (json.RawMessage, bool) {
		s, ok := c.textOf(v)
		return quote(s), ok
	},
}

func contains(list []string, s string) bool {
	for _, x := range list {
		if x == s {
			return true
		}
	}
	return false
}
