// @file pivot.go
// @description Pivot tables of a base: rows × columns of grouped keys, up to four measures, totals and subtotals, the top keys of each dimension with the rest folded into "Other", at most 10,000 cells.
// Used by: routes (POST /api/bases/{id}/pivot), the aggregate's "Other" bucket (aggregate.go), the pivot view, dashboard blocks and embeds.
//
// Two passes on the aggregate engine's building blocks (groupKey, measureExpr, coverFor). Pass 1 picks, per dimension,
// the first N keys in the dimension's order (by key or by total) with one GROUP BY on that dimension; when the shape's
// covering chart index exists it reads the index only. Pass 2 groups by the leaf keys, a key past the first N folded
// into "Other" with a CASE, and computes every total and subtotal as its own grouping set in one UNION ALL, so an
// average, a median, a unique count or a multi-select column is measured over its rows, never summed from the cells.
// Medians come from a pass of their own over the same sets (pivotmedian.go). Results are cached per rows epoch.
package bases

import (
	"fmt"
	"slices"
	"sort"
	"strings"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

// Pivot limits.
const (
	MaxPivotMeasures = 4
	MaxPivotCells    = 10_000
	MaxPivotKeys     = 200
	defaultPivotRows = 50
	defaultPivotCols = 20
)

// otherKey stands for the folded keys inside the statements; no cell holds it.
const otherKey = "\x00\x01other"

// PivotDim is one row or column dimension: a field, a date bucket, how many keys show before "Other", and their order
// (key: the field's own order, options by position; total: by the first measure).
type PivotDim struct {
	Field  string `json:"field"`
	Bucket string `json:"bucket,omitempty"`
	Limit  int    `json:"limit,omitempty"`
	Sort   string `json:"sort,omitempty"`
	Dir    string `json:"dir,omitempty"`
}

// PivotTotals chooses the totals: Rows a total per row (the right column), Cols a total per column (the bottom row),
// Grand the corner, Subtotals one per key of every outer dimension.
type PivotTotals struct {
	Rows      bool `json:"rows"`
	Cols      bool `json:"cols"`
	Grand     bool `json:"grand"`
	Subtotals bool `json:"subtotals"`
}

// PivotRequest is the body of POST /api/bases/{id}/pivot.
type PivotRequest struct {
	Rows     []PivotDim   `json:"rows"`
	Cols     []PivotDim   `json:"cols"`
	Measures []Measure    `json:"measures"`
	Filter   *Filter      `json:"filter,omitempty"`
	Search   string       `json:"search,omitempty"`
	ViewID   string       `json:"viewId,omitempty"`
	Totals   *PivotTotals `json:"totals,omitempty"`
	Today    string       `json:"today,omitempty"`
}

// PivotKey is one key of a dimension: its value (null for "no value"), a label for ids (options, members, related
// rows, items), and Other for the folded keys.
type PivotKey struct {
	Value any    `json:"value"`
	Label string `json:"label,omitempty"`
	Other bool   `json:"other,omitempty"`
}

// PivotDimResult is a dimension of the answer with its keys in order ("Other" last).
type PivotDimResult struct {
	Field     string     `json:"field"`
	Bucket    string     `json:"bucket,omitempty"`
	Keys      []PivotKey `json:"keys"`
	Truncated bool       `json:"truncated"`
}

// PivotTotal is a total or subtotal: the key indices of its row and column prefixes (shorter than the dimensions),
// one value per measure and the number of rows.
type PivotTotal struct {
	Row    []int      `json:"row"`
	Col    []int      `json:"col"`
	Values []*float64 `json:"values"`
	Count  int64      `json:"count"`
}

// PivotTruncation says what was cut: keys folded into "Other" in the rows or the columns, or rows past the cell cap.
type PivotTruncation struct {
	Rows  bool `json:"rows"`
	Cols  bool `json:"cols"`
	Cells bool `json:"cells"`
}

// PivotResult is the answer: the dimensions, the leaf row and column tuples (key indices), the dense cells
// values[measure][row][column] (null where no row falls), their row counts, the totals and what was cut.
type PivotResult struct {
	RowDims   []PivotDimResult `json:"rowDims"`
	ColDims   []PivotDimResult `json:"colDims"`
	Rows      [][]int          `json:"rows"`
	Cols      [][]int          `json:"cols"`
	Values    [][][]*float64   `json:"values"`
	Counts    [][]int64        `json:"counts"`
	Totals    []PivotTotal     `json:"totals"`
	Truncated PivotTruncation  `json:"truncated"`
	RowsEpoch string           `json:"rowsEpoch"`
}

// Pivot answers a pivot request, from the cache while the base's rows are unchanged.
func Pivot(app core.App, b *Base, me string, req PivotRequest) (*PivotResult, error) {
	if err := req.validate(b); err != nil {
		return nil, err
	}
	key := resultKey(b, me, "p", req)
	if res, ok := cacheGet(key); ok {
		if b.RowCount >= hotThreshold {
			coverFor(app, b, AggregateRequest{GroupBy: pivotGroups(req), Measure: req.Measures}, nil) // a cached answer is a use too
		}
		return res.(*PivotResult), nil
	}
	res, err := pivotUncached(app, b, me, req)
	if err != nil {
		return nil, err
	}
	if res.RowsEpoch != epochOf(b.ID) || key != resultKey(b, me, "p", req) {
		return res, nil
	}
	cachePut(key, res)
	return res, nil
}

// pivotGroups is the request's dimensions as group-by entries, rows first: the shape of its covering index.
func pivotGroups(req PivotRequest) []GroupSpec {
	out := make([]GroupSpec, 0, len(req.Rows)+len(req.Cols))
	for _, d := range append(append([]PivotDim{}, req.Rows...), req.Cols...) {
		out = append(out, GroupSpec{Field: d.Field, Bucket: d.Bucket})
	}
	return out
}

// pivotDim is a dimension compiled: its field, key expression, json_each join (list fields) and the kept keys.
type pivotDim struct {
	PivotDim
	fd        FieldDef
	key, join string
	list      bool
	keys      []any // pass 1's keys in order
	truncated bool
	index     map[string]int
}

// validate checks the request's shape and fills in the defaults (on copies of its dimensions, so the caller's
// request is not changed).
func (req *PivotRequest) validate(b *Base) error {
	req.Rows, req.Cols, req.Measures = slices.Clone(req.Rows), slices.Clone(req.Cols), slices.Clone(req.Measures)
	if len(req.Rows)+len(req.Cols) == 0 {
		return badRequest("a pivot needs a row or a column")
	}
	if len(req.Rows)+len(req.Cols) > MaxGroupBys {
		return badRequest("a pivot has at most %d rows and columns together", MaxGroupBys)
	}
	if len(req.Measures) == 0 {
		req.Measures = []Measure{{Agg: "count"}}
	}
	if len(req.Measures) > MaxPivotMeasures {
		return badRequest("at most %d values", MaxPivotMeasures)
	}
	seen := map[string]bool{}
	for i, dims := range [][]PivotDim{req.Rows, req.Cols} {
		for j := range dims {
			d := &dims[j]
			fd, ok := b.Doc.field(d.Field)
			if !ok || fd.Type == TypeAttachment {
				return badRequest("unknown field in a pivot dimension")
			}
			if !dateKey(b.Doc, fd) {
				d.Bucket = ""
			} else if d.Bucket == "" {
				d.Bucket = "month"
			}
			if seen[d.Field+"."+d.Bucket] {
				return badRequest("a field is a pivot dimension once")
			}
			seen[d.Field+"."+d.Bucket] = true
			if d.Limit <= 0 {
				d.Limit = []int{defaultPivotRows, defaultPivotCols}[i]
			}
			d.Limit = min(d.Limit, MaxPivotKeys)
			if d.Sort != "total" {
				d.Sort = "key"
			}
			if d.Dir != "desc" {
				d.Dir = "asc"
			}
		}
	}
	return nil
}

// pivotUncached runs both passes.
func pivotUncached(app core.App, b *Base, me string, req PivotRequest) (*PivotResult, error) {
	p, err := preparePivot(app, b, me, req)
	if err != nil {
		return nil, err
	}
	res, err := p.group(app)
	if err != nil {
		return nil, err
	}
	if err := p.label(app, res); err != nil {
		return nil, err
	}
	return res, nil
}

// preparePivot compiles a request and runs pass 1 (the kept keys of every dimension).
func preparePivot(app core.App, b *Base, me string, req PivotRequest) (*pivotPlan, error) {
	if err := req.validate(b); err != nil {
		return nil, err
	}
	q := QueryRequest{ViewID: req.ViewID, Filter: req.Filter, Search: req.Search, Today: req.Today}
	filter, _, err := q.resolve(b)
	if err != nil {
		return nil, err
	}
	ci, lit := coverFor(app, b, AggregateRequest{GroupBy: pivotGroups(req), Measure: req.Measures, Search: req.Search}, filter)
	q.lit = lit
	plan, err := q.plan(app, b, me)
	if err != nil {
		return nil, err
	}
	p := &pivotPlan{b: b, c: plan.c, where: plan.where, from: "base_rows AS r", req: req, cover: ci}
	if ci != nil {
		p.from += " INDEXED BY " + ci.name
	}
	// The row scan reads each key and value once, into the columns the groups read (an aggregate over the scan
	// directly would read a key that is not the index's first column from the row's JSON, not from the index).
	var inner []string
	for i, d := range append(append([]PivotDim{}, req.Rows...), req.Cols...) {
		fd, _ := b.Doc.field(d.Field)
		key, join, err := p.c.groupKey(fd, d.Bucket, i)
		if err != nil {
			return nil, err
		}
		pd := &pivotDim{PivotDim: d, fd: fd, key: fmt.Sprintf("t.c%d", i)}
		if join != "" {
			pd.list, pd.key, pd.join = true, fmt.Sprintf("j%d.value", i), fmt.Sprintf(" LEFT JOIN json_each(t.l%d) AS j%d", i, i)
			inner = append(inner, fmt.Sprintf("%s AS l%d", p.listCell(fd), i))
		} else {
			inner = append(inner, fmt.Sprintf("%s AS c%d", key, i)) // not k<i>: GROUP BY k<i> would read this column, not the folded key
		}
		p.dims = append(p.dims, pd)
	}
	cols := map[string]string{}
	for _, m := range req.Measures {
		if fd, ok := b.Doc.field(m.Field); ok && m.Agg != "count" && cols[fd.ID] == "" {
			inner = append(inner, fmt.Sprintf("%s AS v%d", p.c.valueExpr(fd), len(cols)))
			cols[fd.ID] = fmt.Sprintf("t.v%d", len(cols))
		}
	}
	p.cte = "WITH t AS MATERIALIZED (SELECT " + strings.Join(inner, ", ") + " FROM " + p.from + " WHERE " + p.where + ") "
	p.c.cols = cols
	for _, m := range req.Measures {
		x, err := p.c.measureExpr(m, b)
		if err != nil {
			return nil, err
		}
		p.measures = append(p.measures, x)
	}
	for _, d := range p.dims {
		if err := p.topKeys(app, d); err != nil {
			return nil, err
		}
	}
	return p, nil
}

// pivotPlan is a pivot request compiled against a base.
type pivotPlan struct {
	b     *Base
	c     *compiler
	where string
	from  string
	req   PivotRequest
	cover *coverIndex
	dims  []*pivotDim // rows, then columns
	// measures are the SQL of the measures over the scan's columns (a median's is its count of numbers).
	measures []string
	// cte is the row scan every statement groups: `WITH t AS MATERIALIZED (...)`, a column per key and value.
	cte string
}

// listCell is a list cell as JSON text for json_each (a single value reads as itself).
func (p *pivotPlan) listCell(fd FieldDef) string {
	if fd.Type.computed() {
		return "(r.calc -> " + p.c.path(fd.ID) + ")"
	}
	return "(r.data -> " + p.c.path(fd.ID) + ")"
}

// orderExpr orders a dimension's keys by the field's own order: options by position, text ignoring case.
func (p *pivotPlan) orderExpr(d *pivotDim, k string) string {
	switch d.fd.Type {
	case TypeSelect, TypeStatus, TypeMultiSelect:
		opts := d.fd.options()
		if len(opts) > 0 && len(opts) <= MaxPivotKeys {
			var sb strings.Builder
			sb.WriteString("CASE " + k)
			for i, o := range opts {
				sb.WriteString(" WHEN " + p.c.bind(o.ID) + " THEN " + fmt.Sprint(i))
			}
			sb.WriteString(fmt.Sprintf(" ELSE %d END, %s", len(opts), k))
			return sb.String()
		}
	}
	if d.fd.Type.textual() || p.b.Doc.resultType(d.fd) == "text" {
		return k + " COLLATE NOCASE"
	}
	return k
}

// topKeys is pass 1 for one dimension: its first Limit keys in order, and whether more exist. Empty keys sort last.
func (p *pivotPlan) topKeys(app core.App, d *pivotDim) error {
	value := "COUNT(*)"
	if p.req.Measures[0].Agg != "median" {
		value = p.measures[0]
	}
	dir := strings.ToUpper(d.Dir)
	order := "(k IS NULL), " + p.orderExpr(d, "k") + " " + dir
	if d.Sort == "total" {
		order = "v " + dir + ", (k IS NULL), " + p.orderExpr(d, "k")
	}
	p.c.params["plimit"] = d.Limit + 1
	sql := p.cte + "SELECT " + d.key + " AS k, " + value + " AS v FROM t" + d.join + " GROUP BY k ORDER BY " + order + " LIMIT {:plimit}"
	rows, err := app.DB().NewQuery(sql).Bind(p.c.params).Rows()
	if err != nil {
		return fmt.Errorf("pivot keys of %s in %s: %w", d.Field, p.b.ID, err)
	}
	defer rows.Close()
	for rows.Next() {
		var k, v any
		if err := rows.Scan(&k, &v); err != nil {
			return fmt.Errorf("scan pivot keys of %s: %w", p.b.ID, err)
		}
		if bs, ok := k.([]byte); ok {
			k = string(bs)
		}
		if len(d.keys) == d.Limit {
			d.truncated = true
			break
		}
		d.keys = append(d.keys, k)
	}
	if err := rows.Err(); err != nil {
		return err
	}
	d.index = make(map[string]int, len(d.keys)+1)
	for i, k := range d.keys {
		d.index[groupKeyString([]any{k})] = i
	}
	return nil
}

// folded is a dimension's key in pass 2: the key itself, or "Other" past the first keys.
func (p *pivotPlan) folded(d *pivotDim) string {
	if !d.truncated {
		return d.key
	}
	return "(CASE WHEN " + p.kept(d, d.key) + " THEN " + d.key + " ELSE " + p.c.bind(otherKey) + " END)"
}

// kept is the condition that a key expression is one of the dimension's kept keys (an empty key is kept when it is one).
func (p *pivotPlan) kept(d *pivotDim, x string) string {
	var marks []string
	null := false
	for _, k := range d.keys {
		if k == nil {
			null = true
			continue
		}
		marks = append(marks, p.c.bind(k))
	}
	cond := "0"
	if len(marks) > 0 {
		cond = x + " IN (" + strings.Join(marks, ", ") + ")"
	}
	if null {
		cond = "(" + x + " IS NULL OR " + cond + ")"
	}
	return cond
}

// joinOf is a list dimension's json_each join. Folded, it keeps the kept elements and only the first of the others,
// so a row whose several elements all fold into "Other" counts once there.
func (p *pivotPlan) joinOf(d *pivotDim, i int) string {
	if !d.truncated {
		return d.join
	}
	alias := fmt.Sprintf("j%d", i)
	first := fmt.Sprintf("(SELECT MIN(e.key) FROM json_each(t.l%d) AS e WHERE NOT ", i) + p.kept(d, "e.value") + ")"
	return d.join + " ON (" + p.kept(d, alias+".value") + " OR " + alias + ".key = " + first + ")"
}

// pivotSet is one grouping set: how many row and column dimensions it keeps (the leaf keeps them all).
type pivotSet struct{ rows, cols int }

// sets lists the grouping sets of the requested totals, the leaf first.
func (p *pivotPlan) sets() []pivotSet {
	R, C := len(p.req.Rows), len(p.req.Cols)
	t := PivotTotals{}
	if p.req.Totals != nil {
		t = *p.req.Totals
	}
	levels := func(n int, sub, total bool) []int {
		out := []int{n}
		if sub {
			for l := n - 1; l >= 1; l-- {
				out = append(out, l)
			}
		}
		if total && n > 0 {
			out = append(out, 0)
		}
		return out
	}
	var out []pivotSet
	for _, r := range levels(R, t.Subtotals, t.Cols) {
		for _, c := range levels(C, t.Subtotals, t.Rows) {
			if r == 0 && c == 0 {
				continue
			}
			out = append(out, pivotSet{r, c})
		}
	}
	if t.Grand {
		out = append(out, pivotSet{0, 0})
	}
	return out
}

// has reports whether a set keeps dimension i (rows first, then columns).
func (p *pivotPlan) has(s pivotSet, i int) bool {
	R := len(p.req.Rows)
	if i < R {
		return i < s.rows
	}
	return i-R < s.cols
}

// setSQL is the SELECT of one grouping set: its number, the folded keys it keeps (NULL for the others), the row
// count and the measures (a median's place holds its count of numbers until pivotmedian.go fills it).
func (p *pivotPlan) setSQL(n int, s pivotSet, measures []string) string {
	cols := []string{fmt.Sprintf("%d AS g", n)}
	var groups []string
	joins := ""
	for i, d := range p.dims {
		if !p.has(s, i) {
			cols = append(cols, fmt.Sprintf("NULL AS k%d", i))
			continue
		}
		cols = append(cols, fmt.Sprintf("%s AS k%d", p.folded(d), i))
		groups = append(groups, fmt.Sprintf("k%d", i))
		if d.list {
			joins += p.joinOf(d, i)
		}
	}
	cols = append(cols, "COUNT(*) AS n")
	for i, m := range measures {
		cols = append(cols, fmt.Sprintf("COALESCE(%s, 0) AS m%d", m, i))
	}
	sql := "SELECT " + strings.Join(cols, ", ") + " FROM t" + joins
	if len(groups) > 0 {
		sql += " GROUP BY " + strings.Join(groups, ", ")
	}
	return sql
}

// cell is one scanned group of a set.
type pivotCell struct {
	set    int
	keys   []int // key index per dimension the set keeps (-1 for the others)
	count  int64
	values []float64
}

// statement is pass 2's SQL: every grouping set, in one UNION ALL.
func (p *pivotPlan) statement(sets []pivotSet) string {
	parts := make([]string, len(sets))
	for i, s := range sets {
		parts[i] = p.setSQL(i, s, p.measures)
	}
	return p.cte + strings.Join(parts, " UNION ALL ")
}

// group is pass 2: every set in one statement, the medians, then the dense answer.
func (p *pivotPlan) group(app core.App) (*PivotResult, error) {
	measures := p.measures
	sets := p.sets()
	rows, err := app.DB().NewQuery(p.statement(sets)).Bind(p.c.params).Rows()
	if err != nil {
		return nil, fmt.Errorf("pivot of %s: %w", p.b.ID, err)
	}
	var cells []*pivotCell
	byKey := map[string]*pivotCell{}
	vals := make([]any, 2+len(p.dims)+len(measures))
	dest := make([]any, len(vals))
	for i := range vals {
		dest[i] = &vals[i]
	}
	for rows.Next() {
		if err := rows.Scan(dest...); err != nil {
			rows.Close()
			return nil, fmt.Errorf("scan pivot of %s: %w", p.b.ID, err)
		}
		cell := &pivotCell{set: int(asInt(vals[0])), keys: make([]int, len(p.dims)), count: asInt(vals[1+len(p.dims)]), values: make([]float64, len(measures))}
		for i, d := range p.dims {
			cell.keys[i] = -1
			if p.has(sets[cell.set], i) {
				cell.keys[i] = d.indexOf(vals[1+i])
			}
		}
		for i := range measures {
			cell.values[i] = asFloat(vals[2+len(p.dims)+i])
		}
		cells = append(cells, cell)
		byKey[cell.id()] = cell
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if err := p.fillMedians(app, sets, byKey); err != nil {
		return nil, err
	}
	return p.assemble(cells), nil
}

// id identifies a cell by its set and key indices.
func (c *pivotCell) id() string { return fmt.Sprint(c.set, c.keys) }

// indexOf is the index of a scanned key: a kept key, "Other" (after the kept ones), or a key pass 1 did not see (a
// write between the passes), which is added at the end.
func (d *pivotDim) indexOf(v any) int {
	if bs, ok := v.([]byte); ok {
		v = string(bs)
	}
	if s, ok := v.(string); ok && s == otherKey {
		return len(d.keys)
	}
	k := groupKeyString([]any{v})
	if i, ok := d.index[k]; ok {
		return i
	}
	d.keys = append(d.keys, v)
	d.index[k] = len(d.keys) - 1
	return len(d.keys) - 1
}

func asInt(v any) int64 {
	switch n := v.(type) {
	case int64:
		return n
	case float64:
		return int64(n)
	}
	return 0
}

func asFloat(v any) float64 {
	switch n := v.(type) {
	case int64:
		return float64(n)
	case float64:
		return n
	}
	return 0
}

// assemble orders the leaf tuples, caps the cells and writes the dense answer and the totals.
func (p *pivotPlan) assemble(cells []*pivotCell) *PivotResult {
	R := len(p.req.Rows)
	res := &PivotResult{Rows: [][]int{}, Cols: [][]int{}, Totals: []PivotTotal{}, RowsEpoch: epochOf(p.b.ID)}
	for i, d := range p.dims {
		dr := PivotDimResult{Field: d.Field, Bucket: d.Bucket, Keys: make([]PivotKey, 0, len(d.keys)+1), Truncated: d.truncated}
		for _, k := range d.keys {
			dr.Keys = append(dr.Keys, PivotKey{Value: k})
		}
		if d.truncated {
			dr.Keys = append(dr.Keys, PivotKey{Other: true})
		}
		if i < R {
			res.RowDims = append(res.RowDims, dr)
			res.Truncated.Rows = res.Truncated.Rows || d.truncated
		} else {
			res.ColDims = append(res.ColDims, dr)
			res.Truncated.Cols = res.Truncated.Cols || d.truncated
		}
	}
	if res.RowDims == nil {
		res.RowDims = []PivotDimResult{}
	}
	if res.ColDims == nil {
		res.ColDims = []PivotDimResult{}
	}
	rowAt, colAt := map[string]int{}, map[string]int{}
	for _, c := range cells {
		if c.set != 0 {
			continue
		}
		r, col := c.keys[:R], c.keys[R:]
		if _, ok := rowAt[fmt.Sprint(r)]; !ok {
			rowAt[fmt.Sprint(r)] = len(res.Rows)
			res.Rows = append(res.Rows, r)
		}
		if _, ok := colAt[fmt.Sprint(col)]; !ok {
			colAt[fmt.Sprint(col)] = len(res.Cols)
			res.Cols = append(res.Cols, col)
		}
	}
	sortTuples(res.Rows)
	sortTuples(res.Cols)
	if len(res.Cols) > MaxPivotCells {
		res.Cols, res.Truncated.Cells = res.Cols[:MaxPivotCells], true
	}
	if len(res.Cols) > 0 && len(res.Rows)*len(res.Cols) > MaxPivotCells {
		res.Rows, res.Truncated.Cells = res.Rows[:MaxPivotCells/len(res.Cols)], true
	}
	clear(rowAt)
	clear(colAt)
	for i, r := range res.Rows {
		rowAt[fmt.Sprint(r)] = i
	}
	for i, c := range res.Cols {
		colAt[fmt.Sprint(c)] = i
	}
	res.Values = make([][][]*float64, len(p.req.Measures))
	for m := range res.Values {
		res.Values[m] = make([][]*float64, len(res.Rows))
		for r := range res.Rows {
			res.Values[m][r] = make([]*float64, len(res.Cols))
		}
	}
	res.Counts = make([][]int64, len(res.Rows))
	for r := range res.Rows {
		res.Counts[r] = make([]int64, len(res.Cols))
	}
	for _, c := range cells {
		if c.set != 0 {
			res.Totals = append(res.Totals, p.total(c, R))
			continue
		}
		r, okR := rowAt[fmt.Sprint(c.keys[:R])]
		col, okC := colAt[fmt.Sprint(c.keys[R:])]
		if !okR || !okC {
			continue
		}
		res.Counts[r][col] = c.count
		for m, v := range c.values {
			res.Values[m][r][col] = &v
		}
	}
	return res
}

// total is a non-leaf cell as a total: the key prefixes it keeps.
func (p *pivotPlan) total(c *pivotCell, R int) PivotTotal {
	t := PivotTotal{Row: []int{}, Col: []int{}, Count: c.count, Values: make([]*float64, len(c.values))}
	for i, k := range c.keys {
		if k < 0 {
			continue
		}
		if i < R {
			t.Row = append(t.Row, k)
		} else {
			t.Col = append(t.Col, k)
		}
	}
	for m, v := range c.values {
		t.Values[m] = &v
	}
	return t
}

// sortTuples orders key tuples by each dimension's key order (pass 1's order, "Other" last).
func sortTuples(ts [][]int) {
	sort.SliceStable(ts, func(a, b int) bool { return slices.Compare(ts[a], ts[b]) < 0 })
}
