// @file smartrows.go
// @description Smart folders over records: a rule tree on record fields named by field name ("Assignee", "Due"), evaluated with bound SQL over the rows of every base in scope, with the field ids resolved per base, and merged into one list.
// Used by: internal/smart/engine (documents that show records). Contract in docs/api/smart.md.
//
// The engine turns a smart-folder document into a SmartRowQuery: relative dates are already resolved to days in the
// viewer's time zone, and "me" is the viewer. Here each base in scope (at most MaxSmartBases, the most recently changed
// first) gets its own statement over `base_rows`: a rule whose field the base lacks is false there, and a base where
// the whole tree folds to false is not queried at all. Statements run under the caller's context (a statement timeout);
// when it runs out the answer is partial. There is no keyset paging and no delta-kept count: a records smart folder
// answers with its first page (at most MaxSmartRows) and counts by running the same statements with a cap.
package bases

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"sort"
	"strings"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

// Bounds of one records smart folder.
const (
	MaxSmartBases = 50
	MaxSmartRows  = 1000
)

// SmartCond is one condition on records. Kind is name, created, modified, base, person, date, option, checkbox or
// text; Column names the base field (for person, date, option, checkbox and text).
type SmartCond struct {
	Kind   string
	Column string
	// Op is is, is_not, empty, contains, starts_with, checked, unchecked or range.
	Op     string
	Values []string
	// From and To bound a range: [From, To). Days (YYYY-MM-DD) for date fields, database times for created and modified.
	From, To string
}

// SmartNode is a group (Any or all of Children) or, when Cond is set, a condition.
type SmartNode struct {
	Any      bool
	Children []SmartNode
	Cond     *SmartCond
}

// SmartRowQuery is a records smart folder for one viewer.
type SmartRowQuery struct {
	Workspace string
	Me        string
	// ScopeFrom and ScopeTo keep the bases whose path lies in the range; with ScopeDirect, only the ones whose parent is
	// ScopeParent ('' for the workspace root).
	ScopeFrom, ScopeTo, ScopeParent string
	ScopeDirect                     bool
	Root                            SmartNode
	// Sort is modified, created, name or date (the field SortColumn names); Desc reverses it.
	Sort, SortColumn string
	Desc             bool
	Limit            int
}

// SmartRow is a record that matched.
type SmartRow struct {
	ID       string `json:"id"`
	Base     string `json:"base"`
	BaseName string `json:"baseName"`
	Title    string `json:"title"`
	// Date is the value of the sort's date field, when the folder sorts by one.
	Date    string `json:"date,omitempty"`
	Updated string `json:"updated"`

	key string
}

// SmartRowsResult is the answer: the rows, whether the bases or a base's rows were cut (Capped) and whether the
// statement timeout cut the work short (Partial).
type SmartRowsResult struct {
	Rows    []SmartRow
	Capped  bool
	Partial bool
}

// SmartRows evaluates a records smart folder.
func SmartRows(ctx context.Context, app core.App, q SmartRowQuery) (SmartRowsResult, error) {
	res := SmartRowsResult{Rows: []SmartRow{}}
	if q.Limit <= 0 || q.Limit > MaxSmartRows {
		q.Limit = MaxSmartRows
	}
	ids, err := smartBases(ctx, app, q)
	if err != nil {
		return res, err
	}
	if len(ids) > MaxSmartBases {
		ids, res.Capped = ids[:MaxSmartBases], true
	}
	var all []SmartRow
	for _, id := range ids {
		b, err := LoadBase(app.DB(), id)
		if err != nil {
			continue
		}
		rows, full, err := smartBaseRows(ctx, app, b, q)
		if err != nil {
			if errors.Is(err, context.DeadlineExceeded) || errors.Is(err, context.Canceled) || strings.Contains(err.Error(), "interrupted") {
				res.Partial = true
				break
			}
			return res, err
		}
		res.Capped = res.Capped || full
		all = append(all, rows...)
	}
	sort.SliceStable(all, func(i, j int) bool {
		a, b := all[i], all[j]
		if (a.key == "") != (b.key == "") {
			return b.key == "" // records without a key come last either way
		}
		if a.key != b.key {
			return (a.key < b.key) != q.Desc
		}
		return a.ID < b.ID
	})
	if len(all) > q.Limit {
		all, res.Capped = all[:q.Limit], true
	}
	res.Rows = append(res.Rows, all...)
	return res, nil
}

// smartBases lists the live bases in scope, most recently changed first (one more than the cap, to tell it was hit).
func smartBases(ctx context.Context, app core.App, q SmartRowQuery) ([]string, error) {
	params := dbx.Params{"ws": q.Workspace, "n": MaxSmartBases + 1}
	where := "workspace = {:ws} AND type = 'base' AND deleted = '' AND hidden = 0"
	if q.ScopeDirect {
		where += " AND parent = {:parent}"
		params["parent"] = q.ScopeParent
	} else if q.ScopeFrom != "" {
		where += " AND path >= {:from} AND path < {:to}"
		params["from"], params["to"] = q.ScopeFrom, q.ScopeTo
	}
	// A top-level "base is" rule picks the bases directly, so a chosen base is never left out by the cap.
	if !q.Root.Any {
		for _, c := range q.Root.Children {
			if c.Cond != nil && c.Cond.Kind == "base" && c.Cond.Op == "is" && len(c.Cond.Values) > 0 {
				marks := make([]string, len(c.Cond.Values))
				for i, v := range c.Cond.Values {
					key := fmt.Sprintf("b%d", i)
					params[key] = v
					marks[i] = "{:" + key + "}"
				}
				where += " AND id IN (" + strings.Join(marks, ",") + ")"
				break
			}
		}
	}
	var ids []string
	err := app.DB().NewQuery("SELECT id FROM items WHERE " + where + " ORDER BY updated DESC, id LIMIT {:n}").Bind(params).WithContext(ctx).Column(&ids)
	if err != nil {
		return nil, fmt.Errorf("list the bases of a smart folder: %w", err)
	}
	return ids, nil
}

// smartBaseRows runs the query on one base. full reports that the base had more matches than the limit.
func smartBaseRows(ctx context.Context, app core.App, b *Base, q SmartRowQuery) ([]SmartRow, bool, error) {
	c := newCompiler(b.Doc, "", q.Me, nil)
	cond, constant, err := c.smartNode(b, q.Root)
	if err != nil {
		return nil, false, err
	}
	if constant == 0 {
		return nil, false, nil
	}
	key := "r.updated"
	switch q.Sort {
	case "created":
		key = "r.created"
	case "name":
		if p := b.primaryField(); p.ID != "" {
			key = "lower(" + c.valueExpr(p) + ")"
		}
	case "date":
		if f, ok := fieldNamed(b.Doc, q.SortColumn, "date"); ok {
			key = "substr(" + c.valueExpr(f) + ", 1, 10)"
		} else {
			key = "NULL"
		}
	}
	dir := ""
	if q.Desc {
		dir = " DESC"
	}
	params := c.params
	params["smartBase"], params["smartLimit"] = b.ID, q.Limit+1
	var found []struct {
		ID      string      `db:"id"`
		Key     nullableKey `db:"k"`
		Updated string      `db:"updated"`
	}
	err = app.DB().NewQuery("SELECT r.id, " + key + " AS k, r.updated FROM base_rows r WHERE r.base = {:smartBase} AND r.deleted = '' AND " + cond +
		" ORDER BY (" + key + ") IS NULL, " + key + dir + ", r.id LIMIT {:smartLimit}").Bind(params).WithContext(ctx).All(&found)
	if err != nil {
		return nil, false, fmt.Errorf("evaluate a smart folder on base %s: %w", b.ID, err)
	}
	full := len(found) > q.Limit
	if full {
		found = found[:q.Limit]
	}
	ids := make([]string, len(found))
	for i, f := range found {
		ids[i] = f.ID
	}
	titles := map[string]string{}
	for start := 0; start < len(ids); start += 200 {
		for k, v := range RowTitles(app, b, ids[start:min(start+200, len(ids))]) {
			titles[k] = v
		}
	}
	out := make([]SmartRow, len(found))
	for i, f := range found {
		out[i] = SmartRow{ID: f.ID, Base: b.ID, BaseName: itemTitle(b.Name), Title: titles[f.ID], Updated: f.Updated, key: f.Key.String()}
		if q.Sort == "date" {
			out[i].Date = f.Key.String()
		}
	}
	return out, full, nil
}

// nullableKey reads a sort key that may be NULL or a number.
type nullableKey struct{ v any }

func (n *nullableKey) Scan(v any) error { n.v = v; return nil }

func (n nullableKey) String() string {
	switch x := n.v.(type) {
	case nil:
		return ""
	case []byte:
		return string(x)
	case string:
		return x
	}
	return fmt.Sprint(n.v)
}

// fieldNamed finds the live field of the family with the name (ignoring case), first in field order.
func fieldNamed(doc *Doc, name, family string) (FieldDef, bool) {
	name = strings.TrimSpace(name)
	ids := append(append([]string{}, doc.FieldOrder...), sortedKeys(doc.Fields)...)
	for _, id := range ids {
		f, ok := doc.field(id)
		if ok && strings.EqualFold(f.Name, name) && inFamily(f, family) {
			return f, true
		}
	}
	return FieldDef{}, false
}

func sortedKeys(m map[string]FieldDef) []string {
	out := make([]string, 0, len(m))
	for k := range m {
		out = append(out, k)
	}
	sort.Strings(out)
	return out
}

func inFamily(f FieldDef, family string) bool {
	switch family {
	case "person":
		return f.Type == TypeMember || f.Type == TypeCreatedBy || f.Type == TypeLastEditedBy
	case "date":
		return f.Type == TypeDate || f.Type == TypeCreatedTime || f.Type == TypeLastEditedTime
	case "option":
		return f.Type == TypeSelect || f.Type == TypeStatus || f.Type == TypeMultiSelect
	case "checkbox":
		return f.Type == TypeCheckbox
	case "text":
		return f.Type.textual()
	}
	return false
}

// smartNode compiles a node for one base. constant is 0 or 1 when the node is false or true whatever the row, -1
// otherwise, so groups fold and a base that cannot match is skipped.
func (c *compiler) smartNode(b *Base, n SmartNode) (string, int, error) {
	if n.Cond != nil {
		return c.smartCond(b, *n.Cond)
	}
	var parts []string
	for _, child := range n.Children {
		sqlPart, constant, err := c.smartNode(b, child)
		if err != nil {
			return "", 0, err
		}
		switch {
		case constant == 1 && n.Any, constant == 0 && !n.Any:
			return boolSQL(constant), constant, nil // decides the group
		case constant >= 0:
			continue // neutral in this group
		}
		parts = append(parts, sqlPart)
	}
	if len(parts) == 0 {
		if n.Any && len(n.Children) > 0 {
			return "0", 0, nil
		}
		return "1", 1, nil
	}
	join := " AND "
	if n.Any {
		join = " OR "
	}
	return "(" + strings.Join(parts, join) + ")", -1, nil
}

func boolSQL(v int) string {
	if v == 1 {
		return "1"
	}
	return "0"
}

func (c *compiler) smartCond(b *Base, s SmartCond) (string, int, error) {
	switch s.Kind {
	case "base":
		in := false
		for _, v := range s.Values {
			in = in || v == b.ID
		}
		if in == (s.Op == "is") {
			return "1", 1, nil
		}
		return "0", 0, nil
	case "created", "modified":
		col := "r.created"
		if s.Kind == "modified" {
			col = "r.updated"
		}
		return c.rangeSQL(col, s), -1, nil
	case "name":
		p := b.primaryField()
		if p.ID == "" {
			return "0", 0, nil
		}
		op := map[string]string{"contains": "contains", "starts_with": "startsWith", "is": "is"}[s.Op]
		sqlPart, err := c.textOp(p, &Filter{Op: op, Value: jsonString(first(s.Values))})
		return sqlPart, -1, err
	}
	f, ok := fieldNamed(b.Doc, s.Column, s.Kind)
	if !ok {
		return "0", 0, nil // the base has no such field: the rule cannot hold there
	}
	switch s.Kind {
	case "checkbox":
		sqlPart, err := c.checkboxOp(f, s.Op)
		return sqlPart, -1, err
	case "text":
		if s.Op == "empty" {
			return c.emptyCond(c.valueExpr(f)), -1, nil
		}
		sqlPart, err := c.textOp(f, &Filter{Op: "contains", Value: jsonString(first(s.Values))})
		return sqlPart, -1, err
	case "date":
		if s.Op == "empty" {
			x := "substr(" + c.valueExpr(f) + ", 1, 10)"
			return "(" + x + " IS NULL OR " + x + " = '')", -1, nil
		}
		return c.rangeSQL("substr("+c.valueExpr(f)+", 1, 10)", s), -1, nil
	case "person":
		values := make([]string, len(s.Values))
		for i, v := range s.Values {
			values[i] = v
			if v == "me" {
				values[i] = c.me
			}
		}
		return c.choiceOrList(f, s.Op, values)
	case "option":
		var picked []string
		for _, o := range f.options() {
			if strings.EqualFold(o.Name, strings.TrimSpace(first(s.Values))) {
				picked = append(picked, o.ID)
			}
		}
		if s.Op != "empty" && len(picked) == 0 {
			if s.Op == "is" {
				return "0", 0, nil
			}
			return "1", 1, nil
		}
		return c.choiceOrList(f, s.Op, picked)
	}
	return "", 0, badRequest("unknown record condition %q", s.Kind)
}

// choiceOrList applies is, is_not or empty to a single-value or a list field.
func (c *compiler) choiceOrList(f FieldDef, op string, values []string) (string, int, error) {
	raw, _ := json.Marshal(values)
	var filter Filter
	switch {
	case op == "empty":
		filter = Filter{Op: "isEmpty"}
	case f.multiple() && op == "is":
		filter = Filter{Op: "hasAny", Value: raw}
	case f.multiple():
		filter = Filter{Op: "hasNone", Value: raw}
	case op == "is":
		filter = Filter{Op: "isAny", Value: raw}
	default:
		filter = Filter{Op: "isNone", Value: raw}
	}
	var sqlPart string
	var err error
	if f.multiple() {
		sqlPart, err = c.listOp(f, &filter)
	} else {
		sqlPart, err = c.choiceOp(f, &filter)
	}
	return sqlPart, -1, err
}

// rangeSQL bounds an expression by [From, To); an open end is left out.
func (c *compiler) rangeSQL(x string, s SmartCond) string {
	var parts []string
	if s.From != "" {
		parts = append(parts, x+" >= "+c.bind(s.From))
	}
	if s.To != "" {
		parts = append(parts, x+" < "+c.bind(s.To))
	}
	if len(parts) == 0 {
		return "(" + x + " IS NOT NULL AND " + x + " != '')"
	}
	return "(" + strings.Join(parts, " AND ") + ")"
}

func first(values []string) string {
	if len(values) == 0 {
		return ""
	}
	return values[0]
}

func jsonString(s string) json.RawMessage {
	b, _ := json.Marshal(s)
	return b
}
