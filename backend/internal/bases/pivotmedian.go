// @file pivotmedian.go
// @description Exact medians of a pivot's cells, totals and subtotals: one statement over the grouping sets reads the numbers with their folded keys and the middle ones are picked in Go.
// Used by: pivot.go (group).
//
// A median cannot be added up from the cells, so every set reads its own numbers, as the grouping statement measures
// its own rows. It groups the pivot's row scan (the scan reads the covering chart index when the shape has one). Only numbers count; text and
// blanks are skipped, as in the aggregate's medians (median.go).
package bases

import (
	"fmt"
	"sort"
	"strings"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

// fillMedians replaces each median's number count in the cells with the median of the cell's numbers.
func (p *pivotPlan) fillMedians(app core.App, sets []pivotSet, cells map[string]*pivotCell) error {
	for mi, m := range p.req.Measures {
		if m.Agg != "median" {
			continue
		}
		fd, ok := p.b.Doc.field(m.Field)
		if !ok {
			return badRequest("unknown field in measure")
		}
		x := p.c.valueExpr(fd)
		parts := make([]string, len(sets))
		for n, s := range sets {
			cols := []string{fmt.Sprintf("%d AS g", n)}
			joins := ""
			for i, d := range p.dims {
				if !p.has(s, i) {
					cols = append(cols, fmt.Sprintf("NULL AS k%d", i))
					continue
				}
				cols = append(cols, fmt.Sprintf("%s AS k%d", p.folded(d), i))
				if d.list {
					joins += p.joinOf(d, i)
				}
			}
			cols = append(cols, x+" AS v")
			parts[n] = "SELECT " + strings.Join(cols, ", ") + " FROM t" + joins + " WHERE " + numberTest(x)
		}
		rows, err := app.DB().NewQuery(p.cte + strings.Join(parts, " UNION ALL ")).Bind(p.c.params).Rows()
		if err != nil {
			return fmt.Errorf("pivot median of %s in %s: %w", fd.ID, p.b.ID, err)
		}
		numbers := map[*pivotCell][]float64{}
		vals := make([]any, 2+len(p.dims))
		dest := make([]any, len(vals))
		for i := range vals {
			dest[i] = &vals[i]
		}
		for rows.Next() {
			if err := rows.Scan(dest...); err != nil {
				rows.Close()
				return fmt.Errorf("scan pivot median of %s: %w", p.b.ID, err)
			}
			probe := &pivotCell{set: int(asInt(vals[0])), keys: make([]int, len(p.dims))}
			for i, d := range p.dims {
				probe.keys[i] = -1
				if p.has(sets[probe.set], i) {
					probe.keys[i] = d.indexOf(vals[1+i])
				}
			}
			if cell := cells[probe.id()]; cell != nil {
				numbers[cell] = append(numbers[cell], asFloat(vals[1+len(p.dims)]))
			}
		}
		rows.Close()
		if err := rows.Err(); err != nil {
			return err
		}
		for _, cell := range cells {
			vs := numbers[cell]
			if len(vs) == 0 {
				cell.values[mi] = 0
				continue
			}
			sort.Float64s(vs)
			cell.values[mi] = average(vs[(len(vs)-1)/2 : len(vs)/2+1])
		}
	}
	return nil
}
