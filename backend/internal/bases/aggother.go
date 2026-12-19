// @file aggother.go
// @description The "Other" group of an aggregate: when a chart's groups pass its limit, the first keys of each dimension stay and the rest fold into one "Other" key, measured exactly, instead of being dropped.
// Used by: aggregate.go (aggregateUncached) for requests with `other`.
//
// The groups are a pivot of the same rows (pivot.go): the axis is the row dimension (Limit keys, in the chart's
// order), the series the column dimension (SeriesLimit keys, the biggest first). Every (axis, series) pair that has
// rows comes back, so a chart never draws a dropped pair as 0. Only a request over the limit pays for the pivot.
package bases

import "ganigeorgiev.com/pocketbase/pocketbase/core"

// defaultSeriesLimit is how many series keys a folded chart keeps before "Other".
const defaultSeriesLimit = 20

// foldsOther reports whether a request asks for, and can have, an "Other" group.
func foldsOther(req AggregateRequest) bool {
	return req.Other && req.Points == nil && req.Parent == nil && len(req.GroupBy) >= 1 && len(req.GroupBy) <= 2
}

// foldedAggregate answers an aggregate whose groups pass the limit with the first keys and "Other".
func foldedAggregate(app core.App, b *Base, me string, req AggregateRequest) (*AggregateResult, error) {
	limit := req.Limit
	if limit <= 0 || limit > MaxGroups {
		limit = MaxGroups
	}
	sort := "key"
	if req.Sort == "value" {
		sort = "total"
	}
	dim := func(g GroupSpec, limit int, sort, dir string) PivotDim {
		bucket := g.Bucket
		if bucket == "" {
			bucket = "day" // the aggregate's default bucket (the pivot's is a month)
		}
		return PivotDim{Field: g.Field, Bucket: bucket, Limit: limit, Sort: sort, Dir: dir}
	}
	pr := PivotRequest{Rows: []PivotDim{dim(req.GroupBy[0], limit, sort, req.Dir)}, Measures: req.Measure, Filter: req.Filter, Search: req.Search, ViewID: req.ViewID, Today: req.Today}
	if len(req.GroupBy) == 2 {
		series := req.SeriesLimit
		if series <= 0 || series > MaxPivotKeys {
			series = defaultSeriesLimit
		}
		pr.Cols = []PivotDim{dim(req.GroupBy[1], series, "total", "desc")}
	}
	p, err := pivotUncached(app, b, me, pr)
	if err != nil {
		return nil, err
	}
	res := &AggregateResult{Groups: []Group{}, Truncated: p.Truncated.Rows || p.Truncated.Cols || p.Truncated.Cells, RowsEpoch: p.RowsEpoch}
	dims := append(append([]PivotDimResult{}, p.RowDims...), p.ColDims...)
	for r, rk := range p.Rows {
		for c, ck := range p.Cols {
			if p.Counts[r][c] == 0 {
				continue
			}
			g := Group{Count: p.Counts[r][c], Values: make([]float64, len(req.Measure))}
			var other []bool
			folded := false
			for i, k := range append(append([]int{}, rk...), ck...) {
				key := dims[i].Keys[k]
				g.Key = append(g.Key, key.Value)
				other = append(other, key.Other)
				folded = folded || key.Other
			}
			if folded {
				g.Other = other
			}
			for m := range g.Values {
				if v := p.Values[m][r][c]; v != nil {
					g.Values[m] = *v
				}
			}
			res.Groups = append(res.Groups, g)
		}
	}
	return res, nil
}
