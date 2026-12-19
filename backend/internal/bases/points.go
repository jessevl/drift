// @file points.go
// @description Scatter chart points: two number fields (and optionally a group and a size field) of the matching rows, capped, from POST /api/bases/{id}/aggregate.
// Used by: aggregate.go (the `points` request), the scatter chart of step 31e.
//
// A scatter shows rows, not groups, so it cannot use GROUP BY. The cap keeps the payload and the SVG small; row ids are
// random, so the first rows by id are a fair sample. `truncated` tells the chart to say that it shows a sample. In a
// big base only rows whose id sorts below a cut are read: the cut keeps about 1.5 times the cap of the base's rows, so
// the two numbers are read from a few thousand rows instead of every row before the sort by id. When fewer rows than
// the cap pass the cut (a filter that keeps few rows), the statement runs again without it; either way the answer is
// the first rows by id.
package bases

import (
	"fmt"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

// MaxPoints is the most points one scatter request returns.
const MaxPoints = 2000

// PointsSpec asks for [x, y, group, size] tuples instead of groups.
type PointsSpec struct {
	X     string `json:"x"`
	Y     string `json:"y"`
	Group string `json:"group,omitempty"`
	Size  string `json:"size,omitempty"`
}

func (c *compiler) numericExpr(b *Base, id, what string) (string, error) {
	fd, ok := b.Doc.field(id)
	if !ok {
		return "", badRequest("unknown %s field", what)
	}
	if rt := b.Doc.resultType(fd); rt != "" {
		if rt != "number" {
			return "", badRequest("%s needs a number field", what)
		}
		x := c.valueExpr(fd)
		return "(CASE WHEN typeof(" + x + ") IN ('integer', 'real') THEN " + x + " END)", nil // an error cell is no point
	}
	if !fd.Type.numeric() {
		return "", badRequest("%s needs a number field", what)
	}
	return c.valueExpr(fd), nil
}

// aggregatePoints returns up to MaxPoints rows that have both numbers.
func aggregatePoints(app core.App, b *Base, me string, req AggregateRequest, limit int) (*AggregateResult, error) {
	q := QueryRequest{ViewID: req.ViewID, Filter: req.Filter, Search: req.Search, Today: req.Today, Parent: req.Parent}
	plan, err := q.plan(app, b, me)
	if err != nil {
		return nil, err
	}
	c, p := plan.c, req.Points
	x, err := c.numericExpr(b, p.X, "x")
	if err != nil {
		return nil, err
	}
	y, err := c.numericExpr(b, p.Y, "y")
	if err != nil {
		return nil, err
	}
	sel := x + " AS x, " + y + " AS y, NULL AS g, NULL AS s"
	if p.Group != "" {
		fd, ok := b.Doc.field(p.Group)
		if !ok || fd.multiple() {
			return nil, badRequest("group needs a field with one value")
		}
		sel = x + " AS x, " + y + " AS y, " + c.valueExpr(fd) + " AS g, NULL AS s"
	}
	if p.Size != "" {
		s, err := c.numericExpr(b, p.Size, "size")
		if err != nil {
			return nil, err
		}
		sel = sel[:len(sel)-len("NULL AS s")] + s + " AS s"
	}
	c.params["limit"] = limit + 1
	where := plan.where + " AND " + x + " IS NOT NULL AND " + y + " IS NOT NULL"
	if cut, ok := sampleCut(b.RowCount, limit); ok {
		c.params["cut"] = cut
		res, err := readPoints(app, b, "SELECT "+sel+" FROM base_rows AS r WHERE r.id < {:cut} AND "+where+" ORDER BY r.id LIMIT {:limit}", c.params, limit)
		if err != nil || res.Truncated {
			return res, err
		}
	}
	return readPoints(app, b, "SELECT "+sel+" FROM base_rows AS r WHERE "+where+" ORDER BY r.id LIMIT {:limit}", c.params, limit)
}

// idDigits are the characters of generated row ids, in order.
const idDigits = "0123456789abcdefghijklmnopqrstuvwxyz"

// sampleCut is an id prefix below which about 1.5 times limit of a base's rows fall (ids are random); false for a
// base small enough to read whole.
func sampleCut(rows int64, limit int) (string, bool) {
	if rows <= int64(3*limit) {
		return "", false
	}
	space := len(idDigits) * len(idDigits) * len(idDigits)
	n := int(float64(space) * 1.5 * float64(limit) / float64(rows))
	if n < 1 {
		n = 1
	}
	return string([]byte{idDigits[n/(36*36)%36], idDigits[n/36%36], idDigits[n%36]}), true
}

func readPoints(app core.App, b *Base, sql string, params dbx.Params, limit int) (*AggregateResult, error) {
	rows, err := app.DB().NewQuery(sql).Bind(params).Rows()
	if err != nil {
		return nil, fmt.Errorf("points of %s: %w", b.ID, err)
	}
	defer rows.Close()
	res := &AggregateResult{Groups: []Group{}, Points: [][]any{}, RowsEpoch: epochOf(b.ID)}
	for rows.Next() {
		var px, py float64
		var g, s any
		if err := rows.Scan(&px, &py, &g, &s); err != nil {
			return nil, fmt.Errorf("scan point of %s: %w", b.ID, err)
		}
		if len(res.Points) == limit {
			res.Truncated = true
			break
		}
		if bs, ok := g.([]byte); ok {
			g = string(bs)
		}
		if n, ok := s.(int64); ok {
			s = float64(n)
		}
		res.Points = append(res.Points, []any{px, py, g, s})
	}
	return res, rows.Err()
}
