// @file chartindex.go
// @description Chart indexes: one covering expression index per aggregate shape of a big base (its group keys, with their date buckets, then the values of its measure fields), so an aggregate reads an ordered index range instead of the JSON of every row.
// Used by: aggregate (buildAggregate and the medians, via coveringIndexFor), hotindex (createHotIndex and its job), indexhooks (charts saved in views).
//
// Grouping and measuring a big base without an index reads every row's JSON (about 110 ms for an average by two
// fields at 30k rows in the pure-Go SQLite driver). The chart index holds exactly the expressions the query computes,
// in the order it needs them, so the planner reads the index only: no row is fetched, no sort pass runs, and a median
// seeks the middle of each group (median.go). The median field comes first among the values, so the index orders it
// inside each group. The query writes those expressions in their literal form only when the index exists, because an
// index expression matches literal paths, not bound parameters. Created by the same `baseindex` job as the hot indexes
// (target `<baseId>:~<spec>`), when a chart is saved or after the third use, under its own per-base cap, named
// `idx_br_<baseId>_c<hash of the spec>` and dropped with the base or with any of its fields.
package bases

import (
	"crypto/sha1"
	"encoding/hex"
	"fmt"
	"slices"
	"strings"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

// chartSpec is an aggregate shape: the group-by entries in order and the fields whose values the measures read.
type chartSpec struct {
	groups []GroupSpec
	fields []string
	// ordered says the first value field is a median's, which an index serves only if it orders that field (it holds it
	// first). Not part of the text.
	ordered bool
}

// MaxChartFields is how many value fields one chart index holds (the most measures a request has).
const MaxChartFields = 8

var chartBuckets = map[string]bool{"": true, "day": true, "week": true, "month": true, "quarter": true, "year": true}

// String is the canonical text of the spec (the job target and the hash input): `f_due.month,f_kind>f_price,f_qty`,
// and `*>f_price` for no groups. A spec of one value field reads as it did when chart indexes held a median only, so
// those indexes keep their names.
func (s chartSpec) String() string {
	parts := make([]string, len(s.groups))
	for i, g := range s.groups {
		parts[i] = g.Field
		if g.Bucket != "" {
			parts[i] += "." + g.Bucket
		}
	}
	keys := strings.Join(parts, ",")
	if keys == "" {
		keys = "*"
	}
	return keys + ">" + strings.Join(s.fields, ",")
}

// parseChartSpec reads String's text back, refusing anything that is not made of field ids and known buckets.
func parseChartSpec(text string) (chartSpec, bool) {
	list, values, ok := strings.Cut(text, ">")
	if !ok || list == "" {
		return chartSpec{}, false
	}
	var spec chartSpec
	if values != "" {
		for _, f := range strings.Split(values, ",") {
			if !fieldIDPattern.MatchString(f) {
				return chartSpec{}, false
			}
			spec.fields = append(spec.fields, f)
		}
	}
	if list != "*" {
		for _, part := range strings.Split(list, ",") {
			id, bucket, _ := strings.Cut(part, ".")
			if !fieldIDPattern.MatchString(id) || !chartBuckets[bucket] {
				return chartSpec{}, false
			}
			spec.groups = append(spec.groups, GroupSpec{Field: id, Bucket: bucket})
		}
	}
	ok = len(spec.groups) <= MaxGroupBys && len(spec.fields) <= MaxChartFields && len(spec.groups)+len(spec.fields) > 0
	return spec, ok
}

// key is the part of an index name that follows the base id: `c` and a hash of the spec (ids and buckets only, so
// the name is a valid identifier and hotFields reads it like a field id).
func (s chartSpec) key() string {
	sum := sha1.Sum([]byte(s.String()))
	return "c" + hex.EncodeToString(sum[:])[:12]
}

// mentions reports whether the spec reads a field (its index goes when the field does).
func (s chartSpec) mentions(field string) bool {
	for _, g := range s.groups {
		if g.Field == field {
			return true
		}
	}
	return slices.Contains(s.fields, field)
}

// dateKey reports whether a field groups by date buckets (a date, a row time, or a formula whose result is a date).
func dateKey(d *Doc, fd FieldDef) bool {
	return fd.Type == TypeDate || fd.Type == TypeCreatedTime || fd.Type == TypeLastEditedTime || d.resultType(fd) == "date"
}

// indexableGroup reports whether a chart index can hold a field as a group key: one value per row (lists explode into
// several groups through json_each, which no index holds).
func indexableGroup(fd FieldDef) bool {
	return !fd.multiple() && fd.Type != TypeAttachment && fieldIDPattern.MatchString(fd.ID)
}

// exprs returns the index expressions of a spec, group keys first and the values after, each in the literal form the
// aggregate uses when the index exists; false when a field is gone or is one a chart index cannot hold.
func (s chartSpec) exprs(b *Base) ([]string, bool) {
	c := newCompiler(b.Doc, "", "", nil)
	c.lit = map[string]bool{}
	for _, g := range s.groups {
		c.lit[g.Field] = true
	}
	for _, f := range s.fields {
		c.lit[f] = true
	}
	out := make([]string, 0, len(s.groups)+len(s.fields))
	for i, g := range s.groups {
		fd, ok := b.Doc.field(g.Field)
		if !ok || !indexableGroup(fd) {
			return nil, false
		}
		e, join, err := c.groupKey(fd, g.Bucket, i)
		if err != nil || join != "" {
			return nil, false
		}
		out = append(out, e)
	}
	for _, f := range s.fields {
		fd, ok := b.Doc.field(f)
		if !ok || fd.Type == TypeAttachment || !fieldIDPattern.MatchString(f) {
			return nil, false
		}
		out = append(out, c.valueExpr(fd))
	}
	if len(c.params) > 0 { // every path must be literal; a bound one could never match the index
		return nil, false
	}
	return out, true
}

// chartSpecOf is the shape of an aggregate request: its groups (a bucket only on date fields, where it means
// something) and the fields its measures read, median fields first so the index orders the first of them inside each
// group. False when no index could serve it (a list group, an unknown field, nothing to hold).
func chartSpecOf(b *Base, groups []GroupSpec, measures []Measure) (chartSpec, bool) {
	spec := chartSpec{}
	for _, g := range groups {
		fd, ok := b.Doc.field(g.Field)
		if !ok || !indexableGroup(fd) {
			return chartSpec{}, false
		}
		if !dateKey(b.Doc, fd) {
			g.Bucket = ""
		}
		spec.groups = append(spec.groups, GroupSpec{Field: g.Field, Bucket: g.Bucket})
	}
	add := func(m Measure) {
		if m.Field != "" && !slices.Contains(spec.fields, m.Field) {
			spec.fields = append(spec.fields, m.Field)
		}
	}
	for _, m := range measures {
		if m.Agg == "median" {
			add(m)
			spec.ordered = true
		}
	}
	for _, m := range measures {
		if m.Agg != "count" {
			add(m)
		}
	}
	if len(spec.groups) > MaxGroupBys || len(spec.fields) > MaxChartFields || len(spec.groups)+len(spec.fields) == 0 {
		return chartSpec{}, false
	}
	if _, ok := spec.exprs(b); !ok {
		return chartSpec{}, false
	}
	return spec, true
}

// hotServes names the field whose hot index already serves a shape: a count by one plain field reads the hot index
// (value, order, id) as a covering index, so no chart index is made for it. (A text field's hot index ignores case and
// does not order its groups; a date's groups are buckets.)
func hotServes(b *Base, s chartSpec) (string, bool) {
	if len(s.fields) > 0 || len(s.groups) != 1 {
		return "", false
	}
	fd, ok := b.Doc.field(s.groups[0].Field)
	if !ok || dateKey(b.Doc, fd) || fd.Type.textual() || b.Doc.resultType(fd) == "text" {
		return "", false
	}
	_, ok = hotIndexable(b.Doc, fd)
	return fd.ID, ok
}

// chartIndexSQL is the CREATE INDEX statement of a spec on a base (ids already validated by the caller).
func chartIndexSQL(base string, s chartSpec, exprs []string) string {
	cols := make([]string, len(exprs))
	for i, e := range exprs {
		cols[i] = unaliased(e)
	}
	return fmt.Sprintf("CREATE INDEX IF NOT EXISTS %s ON base_rows (%s) WHERE base = '%s' AND deleted = ''", hotIndexName(base, s.key()), strings.Join(cols, ", "), base)
}

// unaliased is an expression of the aggregate (rows are the alias `r`) as an index column of base_rows.
var unaliased = strings.NewReplacer("r.data", "data", "r.calc", "calc", "r.created", "created", "r.updated", "updated").Replace

// coverIndex is a chart index that serves a request: its name, its spec and how many leading values are ordered.
type coverIndex struct {
	name string
	spec chartSpec
}

// coveringIndexFor finds the chart index that holds every expression of an aggregate: the same groups in the same
// order and all the value fields (more are fine). A median is served in order only when its field is the first value.
// Exact matches are found by name; wider ones through the index registry (indexlife.go).
func coveringIndexFor(app core.App, b *Base, hot map[string]bool, want chartSpec) (*coverIndex, bool) {
	if !itemIDPattern.MatchString(b.ID) {
		return nil, false
	}
	if hot[want.key()] {
		return &coverIndex{name: hotIndexName(b.ID, want.key()), spec: want}, true
	}
	for _, have := range chartSpecsOf(app, b.ID) {
		if !hot[have.key()] || !slices.Equal(have.groups, want.groups) || !covers(have.fields, want) {
			continue
		}
		return &coverIndex{name: hotIndexName(b.ID, have.key()), spec: have}, true
	}
	return nil, false
}

// covers reports whether an index's value fields hold all the wanted ones, with the same first field (the ordered one)
// when the wanted spec starts with a median field.
func covers(have []string, want chartSpec) bool {
	for _, f := range want.fields {
		if !slices.Contains(have, f) {
			return false
		}
	}
	return !want.ordered || have[0] == want.fields[0]
}

// ordersFirst reports whether the index orders a field inside each group (it is the first value after the keys).
func (ci *coverIndex) ordersFirst(field string) bool {
	return len(ci.spec.fields) > 0 && ci.spec.fields[0] == field
}
