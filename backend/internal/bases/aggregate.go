// @file aggregate.go
// @description Group-by aggregation of rows: group headers and counts, footer aggregates and chart data from one endpoint.
// Used by: routes (POST /api/bases/{id}/aggregate); the grid's group headers, the charts and dashboards.
//
// One SQL statement groups the rows: group expressions (a date bucket, an option, a list cell exploded with
// json_each), measures (count, sum, ...) and a LIMIT of groups. A median's statement only counts the numbers of each
// group; median.go then finds the middle ones (an index seek per group, or one pass). When a covering chart index
// holds the request's expressions (chartindex.go) the statement reads that index only. Computed fields work because
// their values are materialized in `calc`. Results are cached per rows epoch (aggcache.go).
//
// The building blocks are shared with any other grouped read (a pivot): groupKey (the key expression of a field),
// measureExpr (the SQL of a measure), coverFor (the covering index of a shape) and fillMedians.
package bases

import (
	"fmt"
	"strings"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

// Limits from the chart model.
const (
	MaxGroups   = 200
	MaxGroupBys = 3
)

// GroupSpec groups by a field; Bucket applies to dates (day, week, month, quarter, year).
type GroupSpec struct {
	Field  string `json:"field"`
	Bucket string `json:"bucket,omitempty"`
}

// Measure is one aggregate: count, countValues, empty, filled, countUnique, sum, average, median, min, max, range,
// percentEmpty, percentFilled, percentChecked, earliest, latest.
type Measure struct {
	Agg   string `json:"agg"`
	Field string `json:"field,omitempty"`
}

// AggregateRequest is the body of POST /api/bases/{id}/aggregate.
type AggregateRequest struct {
	ViewID  string      `json:"viewId,omitempty"`
	Filter  *Filter     `json:"filter,omitempty"`
	Search  string      `json:"search,omitempty"`
	GroupBy []GroupSpec `json:"groupBy,omitempty"`
	Measure []Measure   `json:"measures,omitempty"`
	Sort    string      `json:"sort,omitempty"` // key (default) or value (by the first measure, or the count)
	Dir     string      `json:"dir,omitempty"`
	Limit   int         `json:"limit,omitempty"`
	Today   string      `json:"today,omitempty"`
	Parent  *string     `json:"parent,omitempty"`
	Points  *PointsSpec `json:"points,omitempty"` // scatter: rows as points instead of groups
	// Other folds the groups past the limit into an "Other" group per dimension instead of dropping them (one or two
	// group-bys): the first dimension keeps Limit keys, the second SeriesLimit (default 20). See aggother.go.
	Other       bool `json:"other,omitempty"`
	SeriesLimit int  `json:"seriesLimit,omitempty"`
}

// Group is one group: its key per groupBy entry, the number of rows and the measures.
type Group struct {
	Key    []any     `json:"key"`
	Count  int64     `json:"count"`
	Values []float64 `json:"values"`
	// Other marks the key positions that stand for the folded keys (their key is null); absent when none does.
	Other []bool `json:"other,omitempty"`
}

// AggregateResult is the groups, ordered, with a flag when more than the limit exist.
type AggregateResult struct {
	Groups    []Group `json:"groups"`
	Truncated bool    `json:"truncated"`
	Points    [][]any `json:"points,omitempty"` // [x, y, group, size] per row when the request asked for points
	RowsEpoch string  `json:"rowsEpoch"`
}

func bucketExpr(x, bucket string) (string, error) {
	d := "substr(" + x + ", 1, 10)"
	switch bucket {
	case "", "day":
		return d, nil
	case "week": // the Monday of the week
		return "date(" + d + ", 'weekday 0', '-6 days')", nil
	case "month":
		return "substr(" + x + ", 1, 7)", nil
	case "quarter":
		return "(substr(" + x + ", 1, 4) || '-Q' || ((CAST(substr(" + x + ", 6, 2) AS INTEGER) + 2) / 3))", nil
	case "year":
		return "substr(" + x + ", 1, 4)", nil
	}
	return "", badRequest("unknown date bucket %q", bucket)
}

// groupKey is the SQL key of one group-by entry: a bucket of a date, one element per row of a list cell (with the
// json_each join it needs, aliased j<i>), or the cell itself.
func (c *compiler) groupKey(fd FieldDef, bucket string, i int) (expr, join string, err error) {
	switch {
	case dateKey(c.doc, fd):
		expr, err = bucketExpr(c.valueExpr(fd), bucket)
		return expr, "", err
	case (fd.multiple() && fd.Type != TypeAttachment) || c.doc.resultType(fd) == "list":
		// One group per element; rows without elements form the empty group.
		alias := fmt.Sprintf("j%d", i)
		return alias + ".value", " LEFT JOIN " + c.arrayExpr(fd) + " AS " + alias, nil
	}
	return c.valueExpr(fd), "", nil
}

// measureExpr is the SQL aggregate of one measure. A median's is the count of the group's numbers: the median itself
// is found afterwards (fillMedians).
func (c *compiler) measureExpr(m Measure, b *Base) (string, error) {
	if m.Agg == "count" {
		return "COUNT(*)", nil
	}
	fd, ok := b.Doc.field(m.Field)
	if !ok {
		return "", badRequest("unknown field in measure")
	}
	x := c.valueExpr(fd)
	filled := "(" + x + " IS NOT NULL AND " + x + " != '')"
	numeric := fd.Type.numeric()
	if rt := b.Doc.resultType(fd); rt != "" {
		// A computed field is measured as a number only when its result is one, and an error cell counts as no value.
		numeric = rt == "number"
		if numeric {
			x = "(CASE WHEN typeof(" + x + ") IN ('integer', 'real') THEN " + x + " END)"
		}
	}
	switch m.Agg {
	case "countValues", "filled":
		return "SUM(CASE WHEN " + filled + " THEN 1 ELSE 0 END)", nil
	case "empty":
		return "SUM(CASE WHEN " + filled + " THEN 0 ELSE 1 END)", nil
	case "countUnique":
		return "COUNT(DISTINCT " + x + ")", nil
	case "median":
		if !numeric {
			return "", badRequest("median needs a number field")
		}
		return "SUM(CASE WHEN " + numberTest(x) + " THEN 1 ELSE 0 END)", nil
	case "sum", "average", "min", "max", "range":
		if !numeric {
			return "", badRequest("%s needs a number field", m.Agg)
		}
		switch m.Agg {
		case "sum":
			return "COALESCE(SUM(" + x + "), 0)", nil
		case "average":
			return "COALESCE(AVG(" + x + "), 0)", nil
		case "min":
			return "COALESCE(MIN(" + x + "), 0)", nil
		case "max":
			return "COALESCE(MAX(" + x + "), 0)", nil
		}
		return "COALESCE(MAX(" + x + ") - MIN(" + x + "), 0)", nil
	case "percentEmpty":
		return "100.0 * SUM(CASE WHEN " + filled + " THEN 0 ELSE 1 END) / COUNT(*)", nil
	case "percentFilled":
		return "100.0 * SUM(CASE WHEN " + filled + " THEN 1 ELSE 0 END) / COUNT(*)", nil
	case "percentChecked":
		return "100.0 * SUM(CASE WHEN " + x + " = 1 THEN 1 ELSE 0 END) / COUNT(*)", nil
	case "earliest", "latest":
		return "", badRequest("earliest and latest return dates, which this endpoint does not carry yet (use min or max on a number)")
	}
	return "", badRequest("unknown aggregate %q", m.Agg)
}

// numberTest is true for the cells a median counts: numbers (a checkbox reads as 0 or 1), not text or blanks.
func numberTest(x string) string { return "typeof(" + x + ") IN ('integer', 'real')" }

// aggregateQuery is the compiled statement of an aggregate request, and what the medians need to follow it.
type aggregateQuery struct {
	sql    string
	params dbx.Params
	groups int
	limit  int

	keys    []string    // the group key expressions
	joins   string      // the json_each joins of list groups
	from    string      // the table, with the INDEXED BY of a covering index
	where   string      // the row condition
	cover   *coverIndex // the covering chart index in use, or nil
	medians []int       // the measures that are medians
	// byMedian says the groups are ordered by a median (the first measure): every group is read, the medians found,
	// and the order and the limit applied afterwards.
	byMedian bool
	desc     bool
}

// AggregateSQL returns the statement and parameters Aggregate would run, for query-plan tests.
func AggregateSQL(app core.App, b *Base, me string, req AggregateRequest) (string, dbx.Params, error) {
	q, err := buildAggregate(app, b, me, req)
	if err != nil {
		return "", nil, err
	}
	return q.sql, q.params, nil
}

// aggregateUncached groups the rows that match and measures each group.
func aggregateUncached(app core.App, b *Base, me string, req AggregateRequest) (*AggregateResult, error) {
	if req.Points != nil {
		limit := req.Limit
		if limit <= 0 || limit > MaxPoints {
			limit = MaxPoints
		}
		return aggregatePoints(app, b, me, req, limit)
	}
	q, err := buildAggregate(app, b, me, req)
	if err != nil {
		return nil, err
	}
	if q.cover == nil && countsAndMedians(req.Measure) {
		res, err := onePass(app, b, req, q)
		if err == nil && foldsOther(req) && res.Truncated {
			return foldedAggregate(app, b, me, req)
		}
		return res, err
	}
	rows, err := app.DB().NewQuery(q.sql).Bind(q.params).Rows()
	if err != nil {
		return nil, fmt.Errorf("aggregate %s: %w", b.ID, err)
	}
	res, err := scanAggregate(rows, b, req, q)
	rows.Close()
	if err != nil {
		return nil, err
	}
	if foldsOther(req) && res.Truncated {
		return foldedAggregate(app, b, me, req)
	}
	if err := fillMedians(app, b, req, q, res); err != nil {
		return nil, err
	}
	if foldsOther(req) && res.Truncated { // ordered by a median, the limit applies after the medians
		return foldedAggregate(app, b, me, req)
	}
	return res, nil
}

// coverFor looks up the covering chart index of a request's shape, and queues it when it is missing (after the third
// use). It returns the fields the index holds in a form a filter can read from it (values and plain group keys),
// or nil when the request needs the rows anyway (a search, a parent, a filter on another field).
func coverFor(app core.App, b *Base, req AggregateRequest, filter *Filter) (*coverIndex, map[string]bool) {
	spec, ok := chartSpecOf(b, req.GroupBy, req.Measure)
	if !ok {
		return nil, nil
	}
	if _, ok := hotServes(b, spec); ok {
		return nil, nil // the group field's hot index serves it (noteGroups queues that one)
	}
	ci, ok := coveringIndexFor(app, b, hotFields(app, b.ID), spec)
	if !ok {
		noteChartUse(app, b, spec)
		return nil, nil
	}
	touchIndex(app, b.ID, chartTarget(ci.spec))
	held := map[string]bool{}
	for _, f := range ci.spec.fields {
		held[f] = true
	}
	for _, g := range ci.spec.groups {
		if fd, ok := b.Doc.field(g.Field); ok && !dateKey(b.Doc, fd) {
			held[g.Field] = true
		}
	}
	if strings.TrimSpace(req.Search) != "" || req.Parent != nil {
		return nil, nil
	}
	for _, f := range filterFields(filter) {
		if !held[f] {
			return nil, nil
		}
	}
	lit := map[string]bool{}
	for _, g := range ci.spec.groups {
		lit[g.Field] = true
	}
	for f := range held {
		lit[f] = true
	}
	return ci, lit
}

// noteGroups counts a grouping towards the hot indexes of its fields.
func noteGroups(app core.App, b *Base, groups []GroupSpec) {
	fields := make([]string, len(groups))
	for i, g := range groups {
		fields[i] = g.Field
	}
	if len(fields) == 1 {
		noteGroupUse(app, b, fields[0]) // a hot index on a group field turns the headers into an index scan
	} else {
		noteUse(app, b, fields)
	}
}

// noteShape counts a request answered from the cache towards the indexes it would use.
func noteShape(app core.App, b *Base, req AggregateRequest) {
	if b.RowCount < hotThreshold {
		return
	}
	coverFor(app, b, req, nil)
	noteGroups(app, b, req.GroupBy)
}

func buildAggregate(app core.App, b *Base, me string, req AggregateRequest) (*aggregateQuery, error) {
	if len(req.GroupBy) > MaxGroupBys {
		return nil, badRequest("group by at most %d fields", MaxGroupBys)
	}
	if len(req.Measure) > MaxChartFields {
		return nil, badRequest("at most %d measures", MaxChartFields)
	}
	limit := req.Limit
	if limit <= 0 || limit > MaxGroups {
		limit = MaxGroups
	}
	q := QueryRequest{ViewID: req.ViewID, Filter: req.Filter, Search: req.Search, Today: req.Today, Parent: req.Parent}
	filter, _, err := q.resolve(b)
	if err != nil {
		return nil, err
	}
	ci, lit := coverFor(app, b, req, filter)
	q.lit = lit
	plan, err := q.plan(app, b, me)
	if err != nil {
		return nil, err
	}
	c := plan.c
	noteGroups(app, b, req.GroupBy)

	out := &aggregateQuery{limit: limit, where: plan.where, from: "base_rows AS r", cover: ci}
	var selects, groups []string
	joins := ""
	for i, g := range req.GroupBy {
		fd, ok := b.Doc.field(g.Field)
		if !ok {
			return nil, badRequest("unknown field in group by")
		}
		expr, join, err := c.groupKey(fd, g.Bucket, i)
		if err != nil {
			return nil, err
		}
		joins += join
		out.keys = append(out.keys, expr)
		selects = append(selects, fmt.Sprintf("%s AS k%d", expr, i))
		groups = append(groups, fmt.Sprintf("k%d", i))
	}
	selects = append(selects, "COUNT(*) AS n")
	for i, m := range req.Measure {
		expr, err := c.measureExpr(m, b)
		if err != nil {
			return nil, err
		}
		if m.Agg == "median" {
			out.medians = append(out.medians, i)
		}
		selects = append(selects, fmt.Sprintf("COALESCE(%s, 0) AS m%d", expr, i))
	}
	out.joins = joins

	switch {
	case ci != nil:
		// The covering index has every expression; the planner cannot know it beats the row scan without statistics.
		out.from += " INDEXED BY " + ci.name
	case len(req.GroupBy) > 0 && c.hot[req.GroupBy[0].Field] && joins == "" && itemIDPattern.MatchString(b.ID) && fieldIDPattern.MatchString(req.GroupBy[0].Field):
		// A hot index on the first group field makes the headers an index scan. A date's key is a bucket of the value and
		// a text index ignores case, so neither orders the groups.
		if fd, ok := b.Doc.field(req.GroupBy[0].Field); ok && !dateKey(b.Doc, fd) && !fd.Type.textual() && b.Doc.resultType(fd) != "text" && b.Doc.resultType(fd) != "list" && !fd.multiple() {
			out.from += " INDEXED BY " + hotIndexName(b.ID, req.GroupBy[0].Field)
		}
	}

	out.byMedian = req.Sort == "value" && len(req.Measure) > 0 && req.Measure[0].Agg == "median" && len(groups) > 0
	out.desc = req.Dir == "desc"
	order := "n DESC"
	switch {
	case out.byMedian:
		order = strings.Join(groups, ", ")
	case req.Sort == "value" && len(req.Measure) > 0:
		order = "m0"
	case req.Sort == "value":
		order = "n"
	case len(groups) > 0:
		order = groups[0]
	}
	if !out.byMedian {
		if req.Dir == "desc" {
			order += " DESC"
		} else if req.Sort != "" || len(groups) > 0 {
			order += " ASC"
		}
		if len(groups) > 1 {
			order += ", " + strings.Join(groups[1:], ", ")
		}
	}
	sql := "SELECT " + strings.Join(selects, ", ") + " FROM " + out.from + joins + " WHERE " + plan.where
	if len(groups) > 0 {
		sql += " GROUP BY " + strings.Join(groups, ", ") + " ORDER BY " + order
	}
	if !out.byMedian {
		c.params["limit"] = limit + 1
		sql += " LIMIT {:limit}"
	}
	out.sql, out.params, out.groups = sql, c.params, len(groups)
	return out, nil
}

func scanAggregate(rows *dbx.Rows, b *Base, req AggregateRequest, q *aggregateQuery) (*AggregateResult, error) {
	res := &AggregateResult{Groups: []Group{}, RowsEpoch: epochOf(b.ID)}
	for rows.Next() {
		keys := make([]any, q.groups)
		vals := make([]float64, len(req.Measure))
		dest := make([]any, 0, len(keys)+1+len(vals))
		for i := range keys {
			dest = append(dest, &keys[i])
		}
		var n int64
		dest = append(dest, &n)
		for i := range vals {
			dest = append(dest, &vals[i])
		}
		if err := rows.Scan(dest...); err != nil {
			return nil, fmt.Errorf("scan group of %s: %w", b.ID, err)
		}
		if len(res.Groups) == q.limit && !q.byMedian {
			res.Truncated = true
			break
		}
		for i, k := range keys {
			if bs, ok := k.([]byte); ok {
				keys[i] = string(bs)
			}
		}
		res.Groups = append(res.Groups, Group{Key: keys, Count: n, Values: vals})
	}
	return res, rows.Err()
}
