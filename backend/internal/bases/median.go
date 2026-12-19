// @file median.go
// @description Exact medians of the groups of an aggregate: by count and seek in a chart index that orders the field, or in one pass over the matching rows otherwise.
// Used by: aggregate (aggregateUncached).
//
// The grouping statement leaves the number of numeric cells of each group in the median's place. With a chart index
// that holds the field first after the keys, each group's numbers are one ordered index range (empty cells sort before
// them, text after), so the middle one or two are `LIMIT 2 OFFSET (count - 1) / 2` from the first number: a seek per
// group, no sort and no window (63 ms to 7 ms for two dimensions at 30k rows). Without such an index, one statement
// reads the group keys and the numbers of the matching rows and the middle values are picked in Go, which replaces the
// four window functions over a full sort the median used before. Only numbers count; text and blanks are skipped in both.
package bases

import (
	"fmt"
	"math"
	"sort"
	"strconv"
	"strings"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

// maxSeekGroups is how many groups are measured by one seek each; above it a single pass is cheaper.
const maxSeekGroups = 1000

// groupKeyString identifies a group's key in Go the way GROUP BY compares it (a number is the same group as an equal
// number of the other storage class, never as a text).
func groupKeyString(keys []any) string {
	var sb strings.Builder
	for _, k := range keys {
		switch v := k.(type) {
		case nil:
			sb.WriteString("\x00n")
		case int64:
			sb.WriteString("\x00f" + strconv.FormatFloat(float64(v), 'g', -1, 64))
		case float64:
			sb.WriteString("\x00f" + strconv.FormatFloat(v, 'g', -1, 64))
		case []byte:
			sb.WriteString("\x00s" + string(v))
		case string:
			sb.WriteString("\x00s" + v)
		default:
			sb.WriteString(fmt.Sprintf("\x00?%v", v))
		}
	}
	return sb.String()
}

// fillMedians replaces each median's number count with the median of the group, then orders and limits the groups
// when they are ordered by a median.
func fillMedians(app core.App, b *Base, req AggregateRequest, q *aggregateQuery, res *AggregateResult) error {
	for _, i := range q.medians {
		fd, ok := b.Doc.field(req.Measure[i].Field)
		if !ok {
			return badRequest("unknown field in measure")
		}
		var err error
		if q.cover != nil && q.cover.ordersFirst(fd.ID) && len(res.Groups) <= maxSeekGroups {
			err = seekMedians(app, b, q, i, fd, res.Groups)
		} else {
			err = scanMedians(app, b, q, i, fd, res.Groups)
		}
		if err != nil {
			return err
		}
	}
	if q.byMedian {
		sort.SliceStable(res.Groups, func(a, c int) bool {
			ga, gc := res.Groups[a], res.Groups[c]
			if ga.Values[0] != gc.Values[0] {
				return (ga.Values[0] < gc.Values[0]) != q.desc
			}
			for k := 1; k < len(ga.Key); k++ {
				if d := compareSQL(ga.Key[k], gc.Key[k]); d != 0 {
					return d < 0
				}
			}
			return false
		})
		if len(res.Groups) > q.limit {
			res.Groups, res.Truncated = res.Groups[:q.limit], true
		}
	}
	return nil
}

// valueOf is a median field's expression in the statement's form (literal when the covering index holds it), and the
// statement's parameters with the ones the expression binds.
func (q *aggregateQuery) valueOf(b *Base, fd FieldDef) (string, dbx.Params) {
	c := newCompiler(b.Doc, "", "", nil)
	c.n = len(q.params) + 1000 // past every name the statement bound
	if q.cover != nil {
		c.lit = map[string]bool{fd.ID: q.cover.spec.mentions(fd.ID)}
	}
	x := c.valueExpr(fd)
	for k, v := range q.params {
		c.params[k] = v
	}
	return x, c.params
}

// seekSQL is the statement that reads the middle numbers of one group: the group's keys are {:mk<i>}, the count and
// the offset {:mn} and {:mo}. The returned parameters hold everything else it binds.
func (q *aggregateQuery) seekSQL(b *Base, fd FieldDef) (string, dbx.Params) {
	x, params := q.valueOf(b, fd)
	where := q.where
	for k, e := range q.keys {
		where += fmt.Sprintf(" AND %s IS {:mk%d}", e, k)
	}
	// Numbers sort after empty cells and before text, so the range from the smallest number holds them in order.
	return "SELECT " + x + " FROM " + q.from + " WHERE " + where + " AND " + x + " >= -1.7976931348623157e308 ORDER BY " + x + " LIMIT {:mn} OFFSET {:mo}", params
}

// seekMedians reads the middle number or two of each group from the ordered index range of the group.
func seekMedians(app core.App, b *Base, q *aggregateQuery, i int, fd FieldDef, groups []Group) error {
	sql, base := q.seekSQL(b, fd)
	stmt := app.DB().NewQuery(sql).Prepare()
	defer stmt.Close()
	for g := range groups {
		count := int64(groups[g].Values[i])
		if count == 0 {
			continue
		}
		params := dbx.Params{}
		for k, v := range base {
			params[k] = v
		}
		for k, v := range groups[g].Key {
			params[fmt.Sprintf("mk%d", k)] = v
		}
		params["mo"] = (count - 1) / 2
		params["mn"] = 2 - count%2
		var vals []float64
		if err := stmt.Bind(params).Column(&vals); err != nil {
			return fmt.Errorf("median of %s in %s: %w", fd.ID, b.ID, err)
		}
		groups[g].Values[i] = average(vals)
	}
	return nil
}

// scanMedians reads every number of the matching rows with its group key in one statement and picks the middle ones.
func scanMedians(app core.App, b *Base, q *aggregateQuery, i int, fd FieldDef, groups []Group) error {
	x, params := q.valueOf(b, fd)
	wanted := make(map[string]int, len(groups))
	for g := range groups {
		groups[g].Values[i] = 0
		wanted[groupKeyString(groups[g].Key)] = g
	}
	cols := append(append([]string{}, q.keys...), x)
	sql := "SELECT " + strings.Join(cols, ", ") + " FROM " + q.from + q.joins + " WHERE " + q.where + " AND " + numberTest(x)
	rows, err := app.DB().NewQuery(sql).Bind(params).Rows()
	if err != nil {
		return fmt.Errorf("median of %s in %s: %w", fd.ID, b.ID, err)
	}
	defer rows.Close()
	values := make([][]float64, len(groups))
	keys := make([]any, len(q.keys))
	dest := make([]any, 0, len(keys)+1)
	for k := range keys {
		dest = append(dest, &keys[k])
	}
	var v float64
	dest = append(dest, &v)
	for rows.Next() {
		if err := rows.Scan(dest...); err != nil {
			return fmt.Errorf("scan median of %s in %s: %w", fd.ID, b.ID, err)
		}
		if g, ok := wanted[groupKeyString(keys)]; ok {
			values[g] = append(values[g], v)
		}
	}
	if err := rows.Err(); err != nil {
		return err
	}
	for g, vs := range values {
		if len(vs) == 0 {
			continue
		}
		sort.Float64s(vs)
		groups[g].Values[i] = average(vs[(len(vs)-1)/2 : len(vs)/2+1]) // the middle one, or the middle two
	}
	return nil
}

func average(vs []float64) float64 {
	if len(vs) == 0 {
		return 0
	}
	t := 0.0
	for _, v := range vs {
		t += v
	}
	return t / float64(len(vs))
}

// compareSQL orders two scanned values the way SQLite does: NULL, then numbers, then text.
func compareSQL(a, b any) int {
	rank := func(v any) (int, float64, string) {
		switch x := v.(type) {
		case nil:
			return 0, 0, ""
		case int64:
			return 1, float64(x), ""
		case float64:
			return 1, x, ""
		case string:
			return 2, 0, x
		case []byte:
			return 2, 0, string(x)
		}
		return 3, 0, fmt.Sprint(v)
	}
	ra, na, sa := rank(a)
	rb, nb, sb := rank(b)
	switch {
	case ra != rb:
		return ra - rb
	case ra == 1 && na != nb:
		if na < nb || math.IsNaN(na) {
			return -1
		}
		return 1
	}
	return strings.Compare(sa, sb)
}

// countsAndMedians reports whether a request measures only counts and medians, which one pass in Go answers whole.
func countsAndMedians(ms []Measure) bool {
	medians := 0
	for _, m := range ms {
		switch m.Agg {
		case "median":
			medians++
		case "count":
		default:
			return false
		}
	}
	return medians > 0
}

// onePass answers a request of counts and medians without an index in one statement: it reads each matching row's
// group keys and median values, and groups, counts, picks the middles, orders and limits in Go. (The grouping statement
// and a second pass for the medians would read every row's JSON twice.)
func onePass(app core.App, b *Base, req AggregateRequest, q *aggregateQuery) (*AggregateResult, error) {
	cols := append([]string{}, q.keys...)
	params := q.params
	for _, i := range q.medians {
		fd, ok := b.Doc.field(req.Measure[i].Field)
		if !ok {
			return nil, badRequest("unknown field in measure")
		}
		x, p := q.valueOf(b, fd)
		cols, params = append(cols, x), p
		q.params = p // the next median's names continue after these
	}
	rows, err := app.DB().NewQuery("SELECT " + strings.Join(cols, ", ") + " FROM " + q.from + q.joins + " WHERE " + q.where).Bind(params).Rows()
	if err != nil {
		return nil, fmt.Errorf("aggregate %s: %w", b.ID, err)
	}
	defer rows.Close()
	type acc struct {
		keys   []any
		n      int64
		values [][]float64
	}
	byKey := map[string]*acc{}
	var order []*acc
	vals := make([]any, len(cols))
	dest := make([]any, len(cols))
	for i := range vals {
		dest[i] = &vals[i]
	}
	for rows.Next() {
		if err := rows.Scan(dest...); err != nil {
			return nil, fmt.Errorf("scan a row of %s: %w", b.ID, err)
		}
		keys := vals[:len(q.keys)]
		k := groupKeyString(keys)
		a := byKey[k]
		if a == nil {
			a = &acc{keys: make([]any, len(keys)), values: make([][]float64, len(q.medians))}
			for i, v := range keys {
				if bs, ok := v.([]byte); ok {
					v = string(bs)
				}
				a.keys[i] = v
			}
			byKey[k] = a
			order = append(order, a)
		}
		a.n++
		for j, v := range vals[len(q.keys):] {
			switch n := v.(type) {
			case int64:
				a.values[j] = append(a.values[j], float64(n))
			case float64:
				a.values[j] = append(a.values[j], n)
			}
		}
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if len(q.keys) == 0 && len(order) == 0 {
		order = append(order, &acc{values: make([][]float64, len(q.medians))})
	}
	res := &AggregateResult{Groups: make([]Group, 0, len(order)), RowsEpoch: epochOf(b.ID)}
	for _, a := range order {
		g := Group{Key: a.keys, Count: a.n, Values: make([]float64, len(req.Measure))}
		if g.Key == nil {
			g.Key = []any{}
		}
		m := 0
		for i, ms := range req.Measure {
			if ms.Agg == "count" {
				g.Values[i] = float64(a.n)
				continue
			}
			if vs := a.values[m]; len(vs) > 0 {
				sort.Float64s(vs)
				g.Values[i] = average(vs[(len(vs)-1)/2 : len(vs)/2+1])
			}
			m++
		}
		res.Groups = append(res.Groups, g)
	}
	sortGroups(res.Groups, req)
	if len(res.Groups) > q.limit {
		res.Groups, res.Truncated = res.Groups[:q.limit], true
	}
	return res, nil
}

// sortGroups orders groups as the grouping statement's ORDER BY does: by the first key (or the first measure, or the
// count, for a value sort) in the request's direction, then by the other keys ascending.
func sortGroups(groups []Group, req AggregateRequest) {
	desc := req.Dir == "desc"
	sort.SliceStable(groups, func(a, c int) bool {
		ga, gc := groups[a], groups[c]
		var d int
		switch {
		case req.Sort == "value" && len(req.Measure) > 0:
			d = compareSQL(ga.Values[0], gc.Values[0])
		case req.Sort == "value":
			d = compareSQL(ga.Count, gc.Count)
		case len(ga.Key) > 0:
			d = compareSQL(ga.Key[0], gc.Key[0])
		default:
			d = compareSQL(gc.Count, ga.Count)
		}
		if desc {
			d = -d
		}
		if d != 0 {
			return d < 0
		}
		for k := 1; k < len(ga.Key); k++ {
			if d := compareSQL(ga.Key[k], gc.Key[k]); d != 0 {
				return d < 0
			}
		}
		return false
	})
}
