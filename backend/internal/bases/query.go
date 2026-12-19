// @file query.go
// @description The row read API: filtered, sorted, searched pages by keyset cursor, row counts, rows by id and the changed-since window sync uses.
// Used by: routes (query, count, rows, changes), tests and benchmarks.
//
// Paging walks by keyset: the cursor is the sort tuple of the last row plus its `order` and `id`, so a page costs
// the same at row 90,000 as at row 0. The one OFFSET is the jump a scrollbar drag makes into a large base (first page
// of a window only, at most MaxCount rows, walking the same index); the window then continues by cursor.
// The default order walks `idx_base_rows_order`; a tree window walks `idx_base_rows_tree` (tree.go).
// Sort keys tolerate NULL (empty cells sort first ascending, last descending) without COALESCE, so a hot expression
// index can serve the sort.
package bases

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"strings"
	"sync"
	"unicode/utf8"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

// Sort is one sort key.
type Sort struct {
	Field string `json:"field"`
	Dir   string `json:"dir"` // asc or desc
}

// QueryRequest is the body of POST /api/bases/{id}/query. A view's saved filter and sorts apply unless the body sets its own.
type QueryRequest struct {
	ViewID string            `json:"viewId,omitempty"`
	Filter *Filter           `json:"filter,omitempty"`
	Sorts  *[]Sort           `json:"sorts,omitempty"`
	Search string            `json:"search,omitempty"`
	After  []json.RawMessage `json:"after,omitempty"`
	// Offset skips that many rows of the order, for a view that jumps into a large base (scrollbar drag); after is the cursor for walking on from there. Ignored when After is set; at most MaxCount.
	Offset  int     `json:"offset,omitempty"`
	Limit   int     `json:"limit,omitempty"`
	Parent  *string `json:"parent,omitempty"` // "" for top-level rows only, an id for one row's children, absent for all
	Today   string  `json:"today,omitempty"`  // the client's local date, for relative date filters
	Trashed bool    `json:"trashed,omitempty"`
	HLC     bool    `json:"hlc,omitempty"`
	// GroupBy orders the rows by these group keys first (a grid grouped by them, windowgroups.go); GroupCounts asks
	// for the leaf groups and their counts with the page.
	GroupBy     []WindowGroupBy `json:"groupBy,omitempty"`
	GroupCounts bool            `json:"groupCounts,omitempty"`
	// Tree reads the rows depth-first (sub-rows after their parent, siblings in their manual order, tree.go) when the
	// base has sub-rows, and leaves out the sub-rows of the Collapsed rows; the result then carries Tree.
	Tree      bool     `json:"tree,omitempty"`
	Collapsed []string `json:"collapsed,omitempty"`

	// lit lists fields written in their literal form (those a covering chart index holds); set by the aggregate.
	lit map[string]bool
}

// QueryResult is a page of rows.
type QueryResult struct {
	Rows      []Row             `json:"rows"`
	Next      []json.RawMessage `json:"next"`
	RowsEpoch string            `json:"rowsEpoch"`
	// Groups are the leaf groups of a grouped window in its order, when the request asked for groupCounts; absent
	// when there are more than MaxWindowGroups (GroupsTruncated).
	Groups          []WindowGroup `json:"groups,omitempty"`
	GroupsTruncated bool          `json:"groupsTruncated,omitempty"`
	// Tree is set when the rows came in tree order: each row's depth and whether sub-rows follow it.
	Tree *TreePage `json:"tree,omitempty"`
}

type sortKey struct {
	expr string
	desc bool
}

// viewSettings is the part of a saved view the query reads.
type viewSettings struct {
	Filter *Filter `json:"filter"`
	Sorts  []Sort  `json:"sorts"`
}

// plan resolves the request against the view into a WHERE clause, the sort keys and the bound parameters.
type queryPlan struct {
	c     *compiler
	where string
	keys  []sortKey
	// indexedBy names the hot index that serves the first sort key. Without stats the planner would rather search by
	// base and sort in a temp b-tree, and a hot index exists precisely so that it does not.
	indexedBy string
	// levels are the group levels of a grouped window, whose keys lead the sort; joins are the json_each joins of its
	// list levels (a row in several groups is read once per group).
	levels []windowLevel
	joins  string
	// tree is set for a tree window (tree.go).
	tree *treePlan
}

// resolve is the filter and the sorts a request runs with: its own, or its view's where it sets none.
func (r *QueryRequest) resolve(b *Base) (*Filter, []Sort, error) {
	filter, sorts := r.Filter, []Sort(nil)
	if r.ViewID != "" {
		raw, ok := b.Doc.view(r.ViewID)
		if !ok {
			return nil, nil, badRequest("unknown view")
		}
		var v viewSettings
		_ = json.Unmarshal(raw, &v)
		if filter == nil {
			filter = v.Filter
		}
		sorts = v.Sorts
	}
	if r.Sorts != nil {
		sorts = *r.Sorts
	}
	return filter, sorts, nil
}

func (r *QueryRequest) plan(app core.App, b *Base, me string) (*queryPlan, error) {
	filter, sorts, err := r.resolve(b)
	if err != nil {
		return nil, err
	}
	c := newCompiler(b.Doc, r.Today, me, hotFields(app, b.ID))
	c.lit = r.lit
	baseRef := c.bind(b.ID)
	if len(c.hot) > 0 && itemIDPattern.MatchString(b.ID) {
		baseRef = "'" + b.ID + "'" // a partial index on this base only matches a literal, and the id is a validated item id
	}
	where := "r.base = " + baseRef
	if r.Trashed {
		where += " AND r.deleted != ''"
	} else {
		where += " AND r.deleted = ''"
	}
	cond, err := c.compile(filter, 0)
	if err != nil {
		return nil, err
	}
	if cond != "1" {
		where += " AND " + cond
	}
	if s := strings.ToLower(strings.TrimSpace(r.Search)); s != "" {
		if len(s) > 200 {
			return nil, badRequest("the search text is too long")
		}
		if utf8.RuneCountInString(s) >= 3 {
			// The trigram index matches any substring of three or more characters (migration 034a); the text is quoted
			// as one phrase, so FTS syntax in it is just text. The base id is a column of the index (migration 044a), so
			// only this base's rows match, however common the text is in other bases.
			match := `base : "` + strings.ReplaceAll(b.ID, `"`, ``) + `" AND search : "` + strings.ReplaceAll(s, `"`, `""`) + `"`
			where += " AND r.rowid IN (SELECT rowid FROM base_rows_fts WHERE base_rows_fts MATCH " + c.bind(match) + ")"
		} else {
			where += " AND instr(r.search, " + c.bind(s) + ") > 0" // two characters or fewer have no trigram
		}
	}
	if r.Parent != nil {
		if *r.Parent == "" {
			where += " AND r.parentRow = ''"
		} else {
			// `parentRow != ''` is what lets the planner use the partial index idx_base_rows_parent.
			where += " AND r.parentRow != '' AND r.parentRow = " + c.bind(*r.Parent)
		}
	}

	if len(sorts) > 4 {
		return nil, badRequest("sort by at most 4 fields")
	}
	levels, err := c.windowLevels(r.GroupBy)
	if err != nil {
		return nil, err
	}
	keys := windowSortKeys(levels)
	for _, s := range sorts {
		fd, ok := b.Doc.field(s.Field)
		if !ok {
			return nil, badRequest("unknown field in sort")
		}
		keys = append(keys, sortKey{expr: c.sortExpr(fd), desc: s.Dir == "desc"})
	}
	// Ties break on order, id in the direction of the first sort, so one index (key, order, id) serves both directions.
	tieDesc := len(sorts) > 0 && sorts[0].Dir == "desc"
	keys = append(keys, sortKey{expr: "r.`order`", desc: tieDesc}, sortKey{expr: "r.id", desc: tieDesc})
	joins := ""
	for _, l := range levels {
		if l.join != "" {
			// A row's place in a list group: the element's position keeps every (group, row) pair apart.
			joins += l.join
			keys = append(keys, sortKey{expr: l.elem})
		}
	}
	used := make([]string, 0, len(sorts)+len(r.GroupBy))
	for _, g := range r.GroupBy {
		used = append(used, g.Field)
	}
	for _, s := range sorts {
		used = append(used, s.Field)
	}
	if r.Tree && !r.Trashed {
		if len(levels) > 0 {
			return nil, badRequest("a tree window cannot be grouped")
		}
		if tree, err := c.treeQueryPlan(app, b, where, r.Collapsed); err != nil || tree != nil {
			if tree != nil {
				noteUse(app, b, filterFields(filter))
			}
			return tree, err
		}
	}
	noteUse(app, b, append(used, filterFields(filter)...))
	plan := &queryPlan{c: c, where: where, keys: keys, levels: levels, joins: joins}
	if len(sorts) > 0 && len(levels) == 0 && c.hot[sorts[0].Field] && !r.Trashed && itemIDPattern.MatchString(b.ID) && fieldIDPattern.MatchString(sorts[0].Field) {
		plan.indexedBy = " INDEXED BY " + hotIndexName(b.ID, sorts[0].Field)
	}
	return plan, nil
}

// filterFields lists the fields a filter tree mentions.
func filterFields(f *Filter) []string {
	if f == nil {
		return nil
	}
	var out []string
	if f.Field != "" {
		out = append(out, f.Field)
	}
	for i := range f.All {
		out = append(out, filterFields(&f.All[i])...)
	}
	for i := range f.Any {
		out = append(out, filterFields(&f.Any[i])...)
	}
	return out
}

// sortExpr is the sort key of a field: option order for selects, case-insensitive text, plain values otherwise.
func (c *compiler) sortExpr(fd FieldDef) string {
	x := c.valueExpr(fd)
	switch fd.Type {
	case TypeSelect, TypeStatus:
		opts := fd.options()
		if len(opts) == 0 || len(opts) > 200 {
			return x
		}
		var b strings.Builder
		b.WriteString("CASE " + x)
		for i, o := range opts {
			b.WriteString(" WHEN " + c.bind(o.ID) + " THEN " + fmt.Sprint(i))
		}
		b.WriteString(" END")
		return b.String()
	case TypeMultiSelect:
		opts := fd.options()
		if len(opts) == 0 || len(opts) > 200 {
			return x
		}
		first := "json_extract(r.data, " + c.bind(`$."`+fd.ID+`"[0]`) + ")"
		var b strings.Builder
		b.WriteString("CASE " + first)
		for i, o := range opts {
			b.WriteString(" WHEN " + c.bind(o.ID) + " THEN " + fmt.Sprint(i))
		}
		b.WriteString(" END")
		return b.String()
	}
	if fd.Type.textual() {
		return "(" + x + " COLLATE NOCASE)"
	}
	return x
}

func (p *queryPlan) orderBy() string {
	parts := make([]string, len(p.keys))
	for i, k := range p.keys {
		dir := " ASC"
		if k.desc {
			dir = " DESC"
		}
		parts[i] = k.expr + dir
	}
	return strings.Join(parts, ", ")
}

// after builds the keyset condition for a cursor with one value per sort key.
func (p *queryPlan) after(cursor []json.RawMessage) (string, error) {
	if len(cursor) == 0 {
		return "", nil
	}
	if len(cursor) != len(p.keys) {
		return "", badRequest("the cursor does not match the sort")
	}
	vals := make([]any, len(cursor))
	for i, raw := range cursor {
		if isNull(raw) {
			continue
		}
		var v any
		if err := json.Unmarshal(raw, &v); err != nil {
			return "", badRequest("invalid cursor")
		}
		vals[i] = v
	}
	// The default order is one index range: (order, id) > (?, ?).
	if len(p.keys) == 2 && !p.keys[0].desc && vals[0] != nil && vals[1] != nil {
		return "(" + p.keys[0].expr + ", " + p.keys[1].expr + ") > (" + p.c.bind(vals[0]) + ", " + p.c.bind(vals[1]) + ")", nil
	}
	var build func(i int) string
	build = func(i int) string {
		k := p.keys[i]
		v := vals[i]
		var strictly, equal string
		switch {
		case !k.desc && v == nil:
			strictly, equal = k.expr+" IS NOT NULL", k.expr+" IS NULL"
		case !k.desc:
			ph := p.c.bind(v)
			strictly, equal = k.expr+" > "+ph, k.expr+" = "+ph
		case v == nil:
			strictly, equal = "0", k.expr+" IS NULL"
		default:
			ph := p.c.bind(v)
			strictly, equal = "("+k.expr+" < "+ph+" OR "+k.expr+" IS NULL)", k.expr+" = "+ph
		}
		if i == len(p.keys)-1 {
			return "(" + strictly + ")"
		}
		return "(" + strictly + " OR (" + equal + " AND " + build(i+1) + "))"
	}
	return build(0), nil
}

// pageColumns are the columns a page returns, with the table alias; the sort key values for the cursor follow them.
// The cell clocks (about twice the size of the data) are read only when the client asks for them, and the search text
// never: a page sorted without an index carries every selected column through its sort, and decoding the clocks of
// rows nobody syncs was most of the cost of walking a base page by page.
func pageColumns(withHLC bool) string {
	hlc := "''"
	if withHLC {
		hlc = "COALESCE(r.hlc, '')"
	}
	return "r.id, r.`order`, r.parentRow, COALESCE(r.data, '') AS data, COALESCE(r.calc, '') AS calc, " + hlc + " AS hlc, COALESCE(r.seq, 0) AS seq, COALESCE(r.bytes, 0) AS bytes, r.created, r.updated, COALESCE(r.createdBy, '') AS createdBy, COALESCE(r.updatedBy, '') AS updatedBy, COALESCE(r.deleted, '') AS deleted"
}

// pageSQL builds the page statement and its bound parameters.
func pageSQL(app core.App, b *Base, me string, req QueryRequest) (sql string, params dbx.Params, plan *queryPlan, limit int, err error) {
	limit = req.Limit
	if limit <= 0 || limit > MaxPageRows {
		limit = 200
	}
	if req.Offset < 0 || req.Offset > MaxCount {
		return "", nil, nil, 0, badRequest("offset out of range")
	}
	plan, err = req.plan(app, b, me)
	if err != nil {
		return "", nil, nil, 0, err
	}
	where := plan.where
	cond, err := plan.after(req.After)
	if err != nil {
		return "", nil, nil, 0, err
	}
	if cond != "" {
		where += " AND " + cond
	}
	keys := ""
	for i, k := range plan.keys {
		keys += fmt.Sprintf(", %s AS _k%d", k.expr, i)
	}
	plan.c.params["limit"] = limit + 1
	tail := " LIMIT {:limit}"
	if req.Offset > 0 && len(req.After) == 0 {
		plan.c.params["offset"] = req.Offset
		tail += " OFFSET {:offset}"
	}
	if len(plan.levels) > 0 {
		return groupedPageSQL(plan, pageColumns(req.HLC), keys, where, tail), plan.c.params, plan, limit, nil
	}
	return "SELECT " + pageColumns(req.HLC) + keys + " FROM base_rows AS r" + plan.indexedBy + plan.joins + " WHERE " + where + " ORDER BY " + plan.orderBy() + tail, plan.c.params, plan, limit, nil
}

// PageSQL returns the statement and bound parameters Query would run, for plan tests and benchmarks.
func PageSQL(app core.App, b *Base, req QueryRequest) (string, dbx.Params) {
	sql, params, _, _, err := pageSQL(app, b, "", req)
	if err != nil {
		panic(err)
	}
	return sql, params
}

// Query runs a page query.
func Query(app core.App, b *Base, me string, req QueryRequest) (*QueryResult, error) {
	sql, params, plan, limit, err := pageSQL(app, b, me, req)
	if err != nil {
		return nil, err
	}
	res := &QueryResult{Rows: []Row{}, RowsEpoch: epochOf(b.ID)}
	if req.GroupCounts && len(plan.levels) > 0 {
		// Read before the page: the counts bind their own copy of the parameters.
		counts := &queryPlan{c: &compiler{params: dbx.Params{}}, where: plan.where, levels: plan.levels, joins: plan.joins}
		for k, v := range params {
			counts.c.params[k] = v
		}
		if res.Groups, res.GroupsTruncated, err = windowGroups(app, b, counts); err != nil {
			return nil, err
		}
	}
	rows, err := app.DB().NewQuery(sql).Bind(params).Rows()
	if err != nil {
		return nil, fmt.Errorf("query rows of %s: %w", b.ID, err)
	}
	defer rows.Close()

	var lastKeys []any
	var treeKeys []string // a tree page's keys, and the key of the row after it
	nextKey := ""
	for rows.Next() {
		var d dbRow
		keys := make([]any, len(plan.keys))
		dest := []any{&d.ID, &d.Order, &d.ParentRow, &d.Data, &d.Calc, &d.HLC, &d.Seq, &d.Bytes, &d.Created, &d.Updated, &d.CreatedBy, &d.UpdatedBy, &d.Deleted}
		for i := range keys {
			dest = append(dest, &keys[i])
		}
		if err := rows.Scan(dest...); err != nil {
			return nil, fmt.Errorf("scan row of %s: %w", b.ID, err)
		}
		if len(res.Rows) == limit { // the extra row only says that another page follows
			res.Next = cursorOf(lastKeys)
			if plan.tree != nil {
				nextKey = scannedText(keys[0])
			}
			break
		}
		res.Rows = append(res.Rows, d.rec(b.Workspace, b.ID).export(req.HLC))
		lastKeys = keys
		if plan.tree != nil {
			treeKeys = append(treeKeys, scannedText(keys[0]))
		}
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	rows.Close()
	if plan.tree != nil {
		if res.Tree, err = plan.treePage(app, treeKeys, nextKey); err != nil {
			return nil, err
		}
	}
	return res, nil
}

// scannedText reads a text value scanned into an any.
func scannedText(k any) string {
	switch v := k.(type) {
	case []byte:
		return string(v)
	case string:
		return v
	}
	return ""
}

func cursorOf(keys []any) []json.RawMessage {
	out := make([]json.RawMessage, len(keys))
	for i, k := range keys {
		if bs, ok := k.([]byte); ok {
			k = string(bs)
		}
		raw, err := json.Marshal(k)
		if err != nil {
			raw = json.RawMessage("null")
		}
		out[i] = raw
	}
	return out
}

// countCache keeps counts by (base, epoch, query signature); a write moves the epoch, so entries go stale by themselves.
var (
	countMu    sync.Mutex
	countCache = map[string]int64{}
)

// MaxCount is where counting stops; the UI shows "100k+".
const MaxCount = 100_001

// Count returns the number of rows that match, capped at MaxCount.
func Count(app core.App, b *Base, me string, req QueryRequest) (int64, error) {
	plan, err := req.plan(app, b, me)
	if err != nil {
		return 0, err
	}
	sig := sha256.Sum256([]byte(plan.where + fmt.Sprint(plan.c.params)))
	key := b.ID + "|" + epochOf(b.ID) + "|" + hex.EncodeToString(sig[:8])
	countMu.Lock()
	if n, ok := countCache[key]; ok {
		countMu.Unlock()
		return n, nil
	}
	countMu.Unlock()

	plan.c.params["cap"] = MaxCount
	var n int64
	if err := app.DB().NewQuery("SELECT COUNT(*) FROM (SELECT 1 FROM base_rows AS r WHERE " + plan.where + " LIMIT {:cap})").Bind(plan.c.params).Row(&n); err != nil {
		return 0, fmt.Errorf("count rows of %s: %w", b.ID, err)
	}
	countMu.Lock()
	if len(countCache) > 2000 {
		countCache = map[string]int64{}
	}
	countCache[key] = n
	countMu.Unlock()
	return n, nil
}

// ByIDs returns rows by id (live or trashed), at most 200.
func ByIDs(app core.App, b *Base, ids []string, withHLC bool) ([]Row, error) {
	if len(ids) > 200 {
		return nil, badRequest("at most 200 rows per request")
	}
	valid := ids[:0:0]
	for _, id := range ids {
		if itemIDPattern.MatchString(id) {
			valid = append(valid, id)
		}
	}
	loaded, err := loadRows(app.DB(), b.Workspace, b.ID, valid)
	if err != nil {
		return nil, err
	}
	out := make([]Row, 0, len(valid))
	for _, id := range valid {
		if r := loaded[id]; r != nil {
			out = append(out, r.export(withHLC))
		}
	}
	return out, nil
}

// ChangesResult is a window of rows changed since a cursor, including trashed ones, with their clocks.
type ChangesResult struct {
	Rows []Row `json:"rows"`
	// Next continues the window ({updated, id}); empty when the window is complete.
	Next      []string `json:"next"`
	RowsEpoch string   `json:"rowsEpoch"`
	Now       string   `json:"now"`
}

// Changes lists rows changed after (since, after-id) by keyset on (updated, id): the sync client's changed-since window.
func Changes(app core.App, b *Base, since, afterID string, limit int) (*ChangesResult, error) {
	if limit <= 0 || limit > MaxPageRows {
		limit = 200
	}
	params := dbx.Params{"base": b.ID, "since": since, "after": afterID, "limit": limit + 1}
	var rows []dbRow
	err := app.DB().NewQuery("SELECT " + rowColumns + " FROM base_rows WHERE base = {:base} AND (updated, id) > ({:since}, {:after}) ORDER BY updated, id LIMIT {:limit}").Bind(params).All(&rows)
	if err != nil {
		return nil, fmt.Errorf("read changes of %s: %w", b.ID, err)
	}
	res := &ChangesResult{Rows: []Row{}, Next: []string{}, RowsEpoch: epochOf(b.ID), Now: dbTime(clock())}
	for i, d := range rows {
		if i == limit {
			last := res.Rows[len(res.Rows)-1]
			res.Next = []string{last.Updated, last.ID}
			break
		}
		res.Rows = append(res.Rows, d.rec(b.Workspace, b.ID).export(true))
	}
	return res, nil
}
