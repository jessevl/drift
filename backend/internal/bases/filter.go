// @file filter.go
// @description Compiles a filter tree (nested all/any groups of field conditions) into a SQL WHERE fragment with bound parameters only.
// Used by: query (rows, count), aggregate.
//
// Field ids are validated against the base's schema first (letters, digits and underscore, and a live field), then
// reach SQL as a bound JSON path (`json_extract(r.data, {:p3})` with `$."f_ab12cd34"`), never concatenated. The single
// exception is a field with a hot expression index: the index only matches the literal path, so a validated id is
// written into the expression (see hotindex.go). Values are always bound. Rows are the alias `r`.
package bases

import (
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
)

// Filter is a node of the filter tree: a group (All or Any of children) or a condition (Field, Op, Value).
type Filter struct {
	All   []Filter        `json:"all,omitempty"`
	Any   []Filter        `json:"any,omitempty"`
	Field string          `json:"field,omitempty"`
	Op    string          `json:"op,omitempty"`
	Value json.RawMessage `json:"value,omitempty"`
}

// MaxFilterDepth is how deeply groups may nest.
const MaxFilterDepth = 3

type compiler struct {
	doc    *Doc
	params dbx.Params
	n      int
	today  time.Time
	me     string
	hot    map[string]bool // fields with an expression index on this base
	// lit lists further fields written in their literal form: the fields of the covering chart index a query reads.
	lit map[string]bool
	// cols names a column that already holds a field's value (a pivot measures the columns of its row scan).
	cols map[string]string
}

func newCompiler(doc *Doc, today, me string, hot map[string]bool) *compiler {
	t := clock().UTC()
	if len(today) == 10 {
		if parsed, err := time.Parse("2006-01-02", today); err == nil {
			t = parsed
		}
	}
	return &compiler{doc: doc, params: dbx.Params{}, today: t, me: me, hot: hot}
}

func (c *compiler) bind(v any) string {
	name := fmt.Sprintf("p%d", c.n)
	c.n++
	c.params[name] = v
	return "{:" + name + "}"
}

// path binds the JSON path of a field id.
func (c *compiler) path(id string) string { return c.bind(`$."` + id + `"`) }

// literal reports whether a field's cell is written with literal JSON paths: an index expression matches a literal
// path, not a bound parameter, so the fields an index covers are written literally (validated ids only).
func (c *compiler) literal(id string) bool {
	return (c.hot[id] || c.lit[id]) && fieldIDPattern.MatchString(id)
}

// valueExpr is the SQL expression of a field's cell: a row column, the computed value in `calc`, the start of a date
// (or the date itself), or the stored cell. The literal and the bound forms differ only in how the path is written.
func (c *compiler) valueExpr(f FieldDef) string {
	if col, ok := c.cols[f.ID]; ok {
		return col
	}
	switch f.Type {
	case TypeCreatedTime:
		return "r.created"
	case TypeLastEditedTime:
		return "r.updated"
	case TypeCreatedBy:
		return "r.createdBy"
	case TypeLastEditedBy:
		return "r.updatedBy"
	}
	lit := c.literal(f.ID)
	path := func(suffix string) string {
		if lit {
			return `'$."` + f.ID + `"` + suffix + `'`
		}
		return c.bind(`$."` + f.ID + `"` + suffix)
	}
	if f.Type.computed() {
		if c.doc.resultType(f) == "date" {
			// A date result is an ISO text or a {start, end} range; an error object is no date.
			p := path("")
			return "COALESCE(json_extract(r.calc, " + path(".start") + "), CASE WHEN json_type(r.calc, " + p + ") = 'text' THEN json_extract(r.calc, " + p + ") END)"
		}
		return "json_extract(r.calc, " + path("") + ")"
	}
	if f.Type == TypeDate {
		start := path(".start")
		return "COALESCE(json_extract(r.data, " + start + "), json_extract(r.data, " + path("") + "))"
	}
	return "json_extract(r.data, " + path("") + ")"
}

// arrayExpr is the table-valued json_each over a list cell.
func (c *compiler) arrayExpr(f FieldDef) string {
	if f.Type.computed() {
		return "json_each(r.calc, " + c.path(f.ID) + ")"
	}
	return "json_each(r.data, " + c.path(f.ID) + ")"
}

// compile turns a filter tree into a condition; an empty tree is "1".
func (c *compiler) compile(f *Filter, depth int) (string, error) {
	if f == nil {
		return "1", nil
	}
	if len(f.All) > 0 || len(f.Any) > 0 {
		if depth >= MaxFilterDepth {
			return "", badRequest("filters nest at most %d levels", MaxFilterDepth)
		}
		join, children := " AND ", f.All
		if len(f.Any) > 0 {
			join, children = " OR ", f.Any
		}
		parts := make([]string, 0, len(children))
		for i := range children {
			p, err := c.compile(&children[i], depth+1)
			if err != nil {
				return "", err
			}
			parts = append(parts, p)
		}
		return "(" + strings.Join(parts, join) + ")", nil
	}
	if f.Field == "" && f.Op == "" {
		return "1", nil
	}
	return c.leaf(f)
}

func (c *compiler) leaf(f *Filter) (string, error) {
	fd, ok := c.doc.field(f.Field)
	if !ok {
		return "", badRequest("unknown field in filter")
	}
	switch {
	case fd.Type == TypeCheckbox:
		return c.checkboxOp(fd, f.Op)
	case fd.Type == TypeDate || fd.Type == TypeCreatedTime || fd.Type == TypeLastEditedTime:
		return c.dateOp(fd, f)
	case fd.Type.numeric():
		return c.numberOp(fd, f)
	case fd.Type == TypeAttachment:
		return c.attachmentOp(fd, f)
	case fd.multiple():
		return c.listOp(fd, f)
	case fd.Type.textual() || fd.Type == TypePage:
		return c.textOp(fd, f)
	case fd.Type == TypeSelect || fd.Type == TypeStatus || fd.Type == TypeMember || fd.Type == TypeCreatedBy || fd.Type == TypeLastEditedBy:
		return c.choiceOp(fd, f)
	case fd.Type == TypeFormula || fd.Type == TypeLookup || fd.Type == TypeRollup:
		return c.computedOp(fd, f)
	}
	return "", badRequest("fields of type %s cannot be filtered", fd.Type)
}

// computedOp filters a formula, lookup or rollup by its result type (config.resultType). An error cell is not empty
// and matches no other condition (frontend/src/items/bases/computedCells.ts does the same on the device).
func (c *compiler) computedOp(fd FieldDef, f *Filter) (string, error) {
	var cond string
	var err error
	switch c.doc.resultType(fd) {
	case "number":
		cond, err = c.numberOp(fd, f)
	case "date":
		cond, err = c.dateOp(fd, f)
	case "boolean":
		cond, err = c.checkboxOp(fd, f.Op)
	case "list":
		cond, err = c.computedListOp(fd, f)
	default:
		cond, err = c.textOp(fd, f)
	}
	if err != nil {
		return "", err
	}
	isErr := "json_extract(r.calc, " + c.bind(`$."`+fd.ID+`"."$error"`) + ") IS NOT NULL"
	if f.Op == "isNotEmpty" {
		return "(" + cond + " OR " + isErr + ")", nil
	}
	return "(" + cond + " AND NOT " + isErr + ")", nil
}

// computedListOp filters a list result (a lookup, or a formula that returns a list) by the text of its items.
func (c *compiler) computedListOp(fd FieldDef, f *Filter) (string, error) {
	x := c.valueExpr(fd)
	switch f.Op {
	case "isEmpty":
		return "(" + x + " IS NULL OR json_array_length(" + x + ") = 0)", nil
	case "isNotEmpty":
		return "(" + x + " IS NOT NULL AND json_array_length(" + x + ") > 0)", nil
	case "contains", "notContains":
		s, err := asString(f.Value)
		if err != nil {
			return "", err
		}
		has := "EXISTS (SELECT 1 FROM " + c.arrayExpr(fd) + " j WHERE instr(lower(j.value), " + c.bind(strings.ToLower(s)) + ") > 0)"
		if f.Op == "contains" {
			return has, nil
		}
		return "(NOT " + has + ")", nil
	}
	return "", badRequest("unknown list operator %q", f.Op)
}

func badRequest(format string, a ...any) error { return opError(fmt.Sprintf(format, a...)) }

func (c *compiler) emptyCond(x string) string { return "(" + x + " IS NULL OR " + x + " = '')" }

func asString(v json.RawMessage) (string, error) {
	var s string
	if err := json.Unmarshal(v, &s); err != nil {
		return "", badRequest("this filter needs a text value")
	}
	return s, nil
}

func asNumber(v json.RawMessage) (float64, error) {
	var n float64
	if err := json.Unmarshal(v, &n); err != nil {
		var s string
		if json.Unmarshal(v, &s) == nil {
			if _, err := fmt.Sscan(s, &n); err == nil {
				return n, nil
			}
		}
		return 0, badRequest("this filter needs a number")
	}
	return n, nil
}

func asStrings(v json.RawMessage) ([]string, error) {
	var many []string
	if err := json.Unmarshal(v, &many); err != nil {
		var one string
		if json.Unmarshal(v, &one) != nil {
			return nil, badRequest("this filter needs a list of values")
		}
		many = []string{one}
	}
	if len(many) > 200 {
		return nil, badRequest("a filter lists at most 200 values")
	}
	return many, nil
}

func (c *compiler) textOp(fd FieldDef, f *Filter) (string, error) {
	x := c.valueExpr(fd)
	switch f.Op {
	case "isEmpty":
		return c.emptyCond(x), nil
	case "isNotEmpty":
		return "(" + x + " IS NOT NULL AND " + x + " != '')", nil
	}
	s, err := asString(f.Value)
	if err != nil {
		return "", err
	}
	switch f.Op {
	case "is":
		return "(" + x + " = " + c.bind(s) + " COLLATE NOCASE)", nil
	case "isNot":
		return "(" + x + " IS NULL OR " + x + " != " + c.bind(s) + " COLLATE NOCASE)", nil
	case "contains":
		return "(instr(lower(" + x + "), " + c.bind(strings.ToLower(s)) + ") > 0)", nil
	case "notContains":
		return "(" + x + " IS NULL OR instr(lower(" + x + "), " + c.bind(strings.ToLower(s)) + ") = 0)", nil
	case "startsWith":
		return "(substr(" + x + ", 1, " + c.bind(len([]rune(s))) + ") = " + c.bind(s) + " COLLATE NOCASE)", nil
	case "endsWith":
		return "(substr(" + x + ", -" + c.bind(len([]rune(s))) + ") = " + c.bind(s) + " COLLATE NOCASE)", nil
	}
	return "", badRequest("unknown text operator %q", f.Op)
}

func (c *compiler) numberOp(fd FieldDef, f *Filter) (string, error) {
	x := c.valueExpr(fd)
	switch f.Op {
	case "isEmpty":
		return "(" + x + " IS NULL)", nil
	case "isNotEmpty":
		return "(" + x + " IS NOT NULL)", nil
	case "between":
		var bounds []float64
		if err := json.Unmarshal(f.Value, &bounds); err != nil || len(bounds) != 2 {
			return "", badRequest("between needs two numbers")
		}
		return "(" + x + " BETWEEN " + c.bind(bounds[0]) + " AND " + c.bind(bounds[1]) + ")", nil
	}
	n, err := asNumber(f.Value)
	if err != nil {
		return "", err
	}
	ops := map[string]string{"=": "=", "eq": "=", "!=": "!=", "neq": "!=", "<": "<", "lt": "<", "<=": "<=", "lte": "<=", ">": ">", "gt": ">", ">=": ">=", "gte": ">="}
	op, ok := ops[f.Op]
	if !ok {
		return "", badRequest("unknown number operator %q", f.Op)
	}
	if op == "!=" {
		return "(" + x + " IS NULL OR " + x + " != " + c.bind(n) + ")", nil
	}
	return "(" + x + " " + op + " " + c.bind(n) + ")", nil
}

func (c *compiler) checkboxOp(fd FieldDef, op string) (string, error) {
	x := c.valueExpr(fd)
	switch op {
	case "checked":
		return "(" + x + " = 1)", nil
	case "unchecked":
		return "(" + x + " IS NULL OR " + x + " = 0)", nil
	}
	return "", badRequest("unknown checkbox operator %q", op)
}

func (c *compiler) choiceOp(fd FieldDef, f *Filter) (string, error) {
	x := c.valueExpr(fd)
	switch f.Op {
	case "isEmpty":
		return c.emptyCond(x), nil
	case "isNotEmpty":
		return "(" + x + " IS NOT NULL AND " + x + " != '')", nil
	case "isMe":
		return "(" + x + " = " + c.bind(c.me) + ")", nil
	}
	switch f.Op {
	case "is", "isNot":
		s, err := asString(f.Value)
		if err != nil {
			return "", err
		}
		if f.Op == "is" {
			return "(" + x + " = " + c.bind(s) + ")", nil
		}
		return "(" + x + " IS NULL OR " + x + " != " + c.bind(s) + ")", nil
	case "isAny", "isNone":
		vals, err := asStrings(f.Value)
		if err != nil {
			return "", err
		}
		if len(vals) == 0 {
			if f.Op == "isAny" {
				return "0", nil
			}
			return "1", nil
		}
		marks := make([]string, len(vals))
		for i, v := range vals {
			marks[i] = c.bind(v)
		}
		in := x + " IN (" + strings.Join(marks, ",") + ")"
		if f.Op == "isAny" {
			return "(" + in + ")", nil
		}
		return "(" + x + " IS NULL OR NOT (" + in + "))", nil
	}
	return "", badRequest("unknown choice operator %q", f.Op)
}

// listOp filters list cells (multi-select, relation, item, multi member).
func (c *compiler) listOp(fd FieldDef, f *Filter) (string, error) {
	x := c.valueExpr(fd)
	switch f.Op {
	case "isEmpty":
		return "(" + x + " IS NULL OR json_array_length(" + x + ") = 0)", nil
	case "isNotEmpty":
		return "(" + x + " IS NOT NULL AND json_array_length(" + x + ") > 0)", nil
	case "isMe":
		return "EXISTS (SELECT 1 FROM " + c.arrayExpr(fd) + " j WHERE j.value = " + c.bind(c.me) + ")", nil
	case "contains":
		s, err := asString(f.Value)
		if err != nil {
			return "", err
		}
		return "EXISTS (SELECT 1 FROM " + c.arrayExpr(fd) + " j WHERE j.value = " + c.bind(s) + ")", nil
	case "hasAny", "hasNone", "hasAll":
		vals, err := asStrings(f.Value)
		if err != nil {
			return "", err
		}
		if len(vals) == 0 {
			return "1", nil
		}
		if f.Op == "hasAll" {
			parts := make([]string, len(vals))
			for i, v := range vals {
				parts[i] = "EXISTS (SELECT 1 FROM " + c.arrayExpr(fd) + " j WHERE j.value = " + c.bind(v) + ")"
			}
			return "(" + strings.Join(parts, " AND ") + ")", nil
		}
		marks := make([]string, len(vals))
		for i, v := range vals {
			marks[i] = c.bind(v)
		}
		any := "EXISTS (SELECT 1 FROM " + c.arrayExpr(fd) + " j WHERE j.value IN (" + strings.Join(marks, ",") + "))"
		if f.Op == "hasAny" {
			return any, nil
		}
		return "(NOT " + any + ")", nil
	}
	return "", badRequest("unknown list operator %q", f.Op)
}

func (c *compiler) attachmentOp(fd FieldDef, f *Filter) (string, error) {
	x := c.valueExpr(fd)
	switch f.Op {
	case "isEmpty":
		return "(" + x + " IS NULL OR json_array_length(" + x + ") = 0)", nil
	case "isNotEmpty":
		return "(" + x + " IS NOT NULL AND json_array_length(" + x + ") > 0)", nil
	case "nameContains":
		s, err := asString(f.Value)
		if err != nil {
			return "", err
		}
		return "EXISTS (SELECT 1 FROM " + c.arrayExpr(fd) + " j WHERE instr(lower(json_extract(j.value, '$.name')), " + c.bind(strings.ToLower(s)) + ") > 0)", nil
	}
	return "", badRequest("unknown attachment operator %q", f.Op)
}

// dateOp compares the date part (the first ten characters, YYYY-MM-DD) so a time of day does not matter. A day range
// is written as a range of the whole value (`x >= day AND x < next day`), which is the same test for ISO dates and
// times and lets a hot index on the date serve it (a substr() around the value would hide it from the index).
func (c *compiler) dateOp(fd FieldDef, f *Filter) (string, error) {
	v := c.valueExpr(fd)
	x := "substr(" + v + ", 1, 10)"
	days := func(from, to string) string {
		next, ok := nextDay(to)
		if !ok { // not a date: compare the text as it is
			return "(" + x + " BETWEEN " + c.bind(from) + " AND " + c.bind(to) + ")"
		}
		return "(" + v + " >= " + c.bind(from) + " AND " + v + " < " + c.bind(next) + ")"
	}
	between := func(from, to time.Time) string { return days(from.Format("2006-01-02"), to.Format("2006-01-02")) }
	one := func(d time.Time) string { return between(d, d) }
	t := c.today
	weekStart := t.AddDate(0, 0, -((int(t.Weekday()) + 6) % 7))
	monthStart := time.Date(t.Year(), t.Month(), 1, 0, 0, 0, 0, time.UTC)
	yearStart := time.Date(t.Year(), 1, 1, 0, 0, 0, 0, time.UTC)

	switch f.Op {
	case "isEmpty":
		return "(" + v + " IS NULL OR " + v + " = '')", nil
	case "isNotEmpty":
		return "(" + v + " IS NOT NULL AND " + v + " != '')", nil
	case "today":
		return one(t), nil
	case "yesterday":
		return one(t.AddDate(0, 0, -1)), nil
	case "tomorrow":
		return one(t.AddDate(0, 0, 1)), nil
	case "thisWeek":
		return between(weekStart, weekStart.AddDate(0, 0, 6)), nil
	case "lastWeek":
		return between(weekStart.AddDate(0, 0, -7), weekStart.AddDate(0, 0, -1)), nil
	case "nextWeek":
		return between(weekStart.AddDate(0, 0, 7), weekStart.AddDate(0, 0, 13)), nil
	case "thisMonth":
		return between(monthStart, monthStart.AddDate(0, 1, -1)), nil
	case "lastMonth":
		return between(monthStart.AddDate(0, -1, 0), monthStart.AddDate(0, 0, -1)), nil
	case "nextMonth":
		return between(monthStart.AddDate(0, 1, 0), monthStart.AddDate(0, 2, -1)), nil
	case "thisYear":
		return between(yearStart, yearStart.AddDate(1, 0, -1)), nil
	case "lastYear":
		return between(yearStart.AddDate(-1, 0, 0), yearStart.AddDate(0, 0, -1)), nil
	case "nextYear":
		return between(yearStart.AddDate(1, 0, 0), yearStart.AddDate(2, 0, -1)), nil
	case "pastDays", "nextDays":
		n, err := asNumber(f.Value)
		if err != nil || n < 0 || n > 36500 {
			return "", badRequest("%s needs a number of days between 0 and 36500", f.Op)
		}
		if f.Op == "pastDays" {
			return between(t.AddDate(0, 0, -int(n)), t), nil
		}
		return between(t, t.AddDate(0, 0, int(n))), nil
	case "between":
		var bounds []string
		if err := json.Unmarshal(f.Value, &bounds); err != nil || len(bounds) != 2 {
			return "", badRequest("between needs two dates")
		}
		return days(trimDate(bounds[0]), trimDate(bounds[1])), nil
	}
	s, err := asString(f.Value)
	if err != nil {
		return "", err
	}
	s = trimDate(s)
	ops := map[string]string{"is": "=", "before": "<", "after": ">", "onOrBefore": "<=", "onOrAfter": ">="}
	op, ok := ops[f.Op]
	if !ok {
		return "", badRequest("unknown date operator %q", f.Op)
	}
	next, isDay := nextDay(s)
	switch {
	case !isDay:
		return "(" + x + " " + op + " " + c.bind(s) + ")", nil
	case f.Op == "is":
		return days(s, s), nil
	case f.Op == "before" || f.Op == "onOrAfter": // the day's first instant is the bound
		return "(" + v + " " + op + " " + c.bind(s) + ")", nil
	case f.Op == "after":
		return "(" + v + " >= " + c.bind(next) + ")", nil
	}
	return "(" + v + " < " + c.bind(next) + ")", nil // onOrBefore
}

// nextDay is the day after a YYYY-MM-DD date; false when the text is not one.
func nextDay(day string) (string, bool) {
	t, err := time.Parse("2006-01-02", day)
	if err != nil {
		return "", false
	}
	return t.AddDate(0, 0, 1).Format("2006-01-02"), true
}

func trimDate(s string) string {
	if len(s) > 10 {
		return s[:10]
	}
	return s
}
