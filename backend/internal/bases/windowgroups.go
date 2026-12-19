// @file windowgroups.go
// @description Grouped windows of a big base: a window request with `groupBy` orders its rows by the group keys first (then the view's sorts), and `groupCounts` returns the leaf groups in that order with their row counts.
// Used by: query (QueryRequest.plan and Query); the grid of a base read in windows, which lays out its group headers from the counts and jumps to any line of a grouped view.
//
// The grid of a base over 5,000 rows holds a window of the rows, not all of them. To draw the group headers of every
// row, and to jump to a position far down a grouped grid, it needs the groups of the whole view and their sizes, in
// the order the window walks: then line N of the grid is a known group header or the k-th row of the order, which an
// OFFSET page reads. Each level orders by a sort key (an option's position for a select or status, the key itself
// otherwise) and then by the key, so rows of one group are contiguous and the groups come in the order of the window.
// Keys are the aggregate's group keys (aggregate.go, groupKey) with the empty text folded into NULL and a checkbox read
// as 1 or 0, so they match the client's groups (the empty key and "false" hold empty cells). A list field (a multi-select, a
// relation, a list formula) puts a row in the group of each of its elements, as the device does: the window reads the
// rows joined with json_each over the list (as the aggregate's groupKey does), so it orders and counts (group, row)
// pairs, the element's position in the list keeps two pairs of one row apart, and an offset is a stable line. The
// same row shown in two groups is one row to the client (an edit updates both). Attachments are refused. Counts are
// cached per rows epoch, like row counts.
package bases

import (
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"strings"
	"sync"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

// WindowGroupBy is one group level of a window: its rows come ordered by its key, in its direction.
type WindowGroupBy struct {
	Field  string `json:"field"`
	Bucket string `json:"bucket,omitempty"` // dates: day, week, month, quarter, year
	Dir    string `json:"dir,omitempty"`    // asc (default) or desc
}

// WindowGroup is one leaf group of a grouped window: its key per level (null for the empty group) and its rows.
type WindowGroup struct {
	Key   []any `json:"key"`
	Count int64 `json:"count"`
}

// MaxWindowGroups is the most leaf groups a window lays out from the server; above it the client reads from the top.
const MaxWindowGroups = 2000

// windowLevel is the SQL of one group level: its key and the expression that orders it.
type windowLevel struct {
	key, sort string
	desc      bool
	// join and elem are a list level's json_each join and the element's position in the list.
	join, elem string
}

// windowLevels compiles the group levels of a window request.
func (c *compiler) windowLevels(groups []WindowGroupBy) ([]windowLevel, error) {
	if len(groups) > MaxGroupBys {
		return nil, badRequest("group by at most %d fields", MaxGroupBys)
	}
	out := make([]windowLevel, 0, len(groups))
	for i, g := range groups {
		fd, ok := c.doc.field(g.Field)
		if !ok {
			return nil, badRequest("unknown field in group by")
		}
		if fd.Type == TypeAttachment {
			return nil, badRequest("a window cannot be ordered by the groups of an attachment field")
		}
		key, join, err := c.groupKey(fd, g.Bucket, i)
		if err != nil {
			return nil, err
		}
		if fd.Type == TypeCheckbox {
			key = "(CASE WHEN " + key + " = 1 THEN 1 ELSE 0 END)"
		} else {
			key = "NULLIF(" + key + ", '')"
		}
		level := windowLevel{key: key, sort: key, desc: g.Dir == "desc", join: join}
		if join != "" {
			level.elem = fmt.Sprintf("j%d.key", i)
		}
		if opts := fd.options(); (fd.Type == TypeSelect || fd.Type == TypeStatus || fd.Type == TypeMultiSelect) && len(opts) > 0 && len(opts) <= 200 {
			var sb strings.Builder
			sb.WriteString("CASE " + key)
			for n, o := range opts {
				sb.WriteString(" WHEN " + c.bind(o.ID) + " THEN " + fmt.Sprint(n))
			}
			sb.WriteString(" END")
			level.sort = sb.String()
		}
		out = append(out, level)
	}
	return out, nil
}

// sortKeys are the leading sort keys of a grouped window: per level its order, then its key (when they differ).
func windowSortKeys(levels []windowLevel) []sortKey {
	var out []sortKey
	for _, l := range levels {
		out = append(out, sortKey{expr: l.sort, desc: l.desc})
		if l.sort != l.key {
			out = append(out, sortKey{expr: l.key, desc: l.desc})
		}
	}
	return out
}

// groupedPageSQL is the page statement of a grouped window. It sorts every matching row (every (group, row) pair of a
// list group), which no index holds, so the sort carries only the rowid and the keys, and the page's rows are read by
// rowid afterwards: carrying every column through the sort cost about a third more at 100k rows.
func groupedPageSQL(plan *queryPlan, cols, keys, where, tail string) string {
	order := make([]string, len(plan.keys))
	outer := ""
	for i, k := range plan.keys {
		order[i] = fmt.Sprintf("p._k%d", i)
		outer += ", " + order[i]
		if k.desc {
			order[i] += " DESC"
		}
	}
	return "SELECT " + cols + outer + " FROM (SELECT r.rowid AS _rid" + keys + " FROM base_rows AS r" + plan.joins + " WHERE " + where + " ORDER BY " + plan.orderBy() + tail +
		") AS p CROSS JOIN base_rows AS r ON r.rowid = p._rid ORDER BY " + strings.Join(order, ", ")
}

var (
	groupCountMu    sync.Mutex
	groupCountCache = map[string]windowGroupsResult{}
)

type windowGroupsResult struct {
	groups    []WindowGroup
	truncated bool
}

// windowGroupsSQL is the statement that counts the rows of each leaf group of a grouped window, in the window's order
// (a list level counts a row once per element).
func windowGroupsSQL(plan *queryPlan) string {
	levels := plan.levels
	sel := make([]string, 0, len(levels)+1)
	group := make([]string, 0, len(levels))
	for i, l := range levels {
		sel = append(sel, fmt.Sprintf("%s AS g%d", l.key, i))
		group = append(group, fmt.Sprintf("g%d", i))
	}
	sel = append(sel, "COUNT(*)")
	order := make([]string, 0, 2*len(levels))
	for _, k := range windowSortKeys(levels) {
		dir := " ASC"
		if k.desc {
			dir = " DESC"
		}
		order = append(order, k.expr+dir)
	}
	plan.c.params["groupCap"] = MaxWindowGroups + 1
	return "SELECT " + strings.Join(sel, ", ") + " FROM base_rows AS r" + plan.joins + " WHERE " + plan.where + " GROUP BY " + strings.Join(group, ", ") + " ORDER BY " + strings.Join(order, ", ") + " LIMIT {:groupCap}"
}

// windowGroups counts the rows of each leaf group of a grouped window, in the window's order. Truncated (and no
// groups) when there are more than MaxWindowGroups.
func windowGroups(app core.App, b *Base, plan *queryPlan) ([]WindowGroup, bool, error) {
	levels := plan.levels
	sql := windowGroupsSQL(plan)
	sig := sha256.Sum256([]byte(sql + fmt.Sprint(plan.c.params)))
	key := b.ID + "|" + epochOf(b.ID) + "|" + hex.EncodeToString(sig[:8])
	groupCountMu.Lock()
	if hit, ok := groupCountCache[key]; ok {
		groupCountMu.Unlock()
		return hit.groups, hit.truncated, nil
	}
	groupCountMu.Unlock()

	rows, err := app.DB().NewQuery(sql).Bind(plan.c.params).Rows()
	if err != nil {
		return nil, false, fmt.Errorf("count the groups of %s: %w", b.ID, err)
	}
	defer rows.Close()
	out := []WindowGroup{}
	truncated := false
	for rows.Next() {
		keys := make([]any, len(levels))
		dest := make([]any, 0, len(keys)+1)
		for i := range keys {
			dest = append(dest, &keys[i])
		}
		var n int64
		dest = append(dest, &n)
		if err := rows.Scan(dest...); err != nil {
			return nil, false, fmt.Errorf("scan a group of %s: %w", b.ID, err)
		}
		if len(out) == MaxWindowGroups {
			out, truncated = nil, true
			break
		}
		for i, k := range keys {
			if bs, ok := k.([]byte); ok {
				keys[i] = string(bs)
			}
		}
		out = append(out, WindowGroup{Key: keys, Count: n})
	}
	if err := rows.Err(); err != nil {
		return nil, false, err
	}
	groupCountMu.Lock()
	if len(groupCountCache) > 500 {
		groupCountCache = map[string]windowGroupsResult{}
	}
	groupCountCache[key] = windowGroupsResult{groups: out, truncated: truncated}
	groupCountMu.Unlock()
	return out, truncated, nil
}

// WindowGroupsSQL returns the statement and parameters of the group counts of a grouped window, for query-plan tests.
func WindowGroupsSQL(app core.App, b *Base, req QueryRequest) (string, dbx.Params, error) {
	plan, err := req.plan(app, b, "")
	if err != nil {
		return "", nil, err
	}
	if len(plan.levels) == 0 {
		return "", nil, badRequest("no groups")
	}
	return windowGroupsSQL(plan), plan.c.params, nil
}
