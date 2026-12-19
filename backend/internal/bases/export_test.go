// @file export_test.go
// @description Test-only handles on internals: the hot-index job body, the SQL of a sorted page, a median seek and the last-order lookup for plan tests, the index registry's cache, and the tree keys of a base.
package bases

import (
	"fmt"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

// CreateHotIndexForTest runs the hot-index job for a "<base>:<field>" target.
func CreateHotIndexForTest(app core.App, target string) error { return createHotIndex(app, target) }

// SortedPageSQLForTest returns the statement and parameters of a first page sorted by one field, descending.
func SortedPageSQLForTest(app core.App, b *Base, field string) (string, dbx.Params) {
	sorts := []Sort{{Field: field, Dir: "desc"}}
	sql, params, _, _, err := pageSQL(app, b, "", QueryRequest{Sorts: &sorts})
	if err != nil {
		panic(err)
	}
	return sql, params
}

// PageSQLForTest returns the page statement and parameters of a request.
func PageSQLForTest(app core.App, b *Base, req QueryRequest) (string, dbx.Params) {
	sql, params, _, _, err := pageSQL(app, b, "", req)
	if err != nil {
		panic(err)
	}
	return sql, params
}

// OrderBetweenForTest, OrderAfterForTest and OrderSeriesForTest expose the order key helpers.
func OrderBetweenForTest(a, b string) string      { return orderBetween(a, b) }
func OrderAfterForTest(a string) string           { return orderAfter(a) }
func OrderSeriesForTest(a string, n int) []string { return orderSeries(a, n) }

// MedianSeekSQLForTest returns the statement that seeks the middle of one group for the first median of a request, with
// the group's key, count and offset bound, and whether a covering chart index serves it.
func MedianSeekSQLForTest(app core.App, b *Base, req AggregateRequest, key []any) (string, dbx.Params, bool) {
	q, err := buildAggregate(app, b, "", req)
	if err != nil {
		panic(err)
	}
	fd, _ := b.Doc.field(req.Measure[q.medians[0]].Field)
	sql, params := q.seekSQL(b, fd)
	for k, v := range key {
		params[fmt.Sprintf("mk%d", k)] = v
	}
	params["mn"], params["mo"] = 2, 0
	return sql, params, q.cover != nil && q.cover.ordersFirst(fd.ID)
}

// LastOrderSQLForTest is the statement that finds the order key a new row is appended after.
const LastOrderSQLForTest = lastOrderSQL

// ForgetIndexUsageForTest drops the in-process copy of the index registry, as a restart does.
func ForgetIndexUsageForTest() {
	usageMu.Lock()
	usages = map[string]*usage{}
	usageMu.Unlock()
	hotMu.Lock()
	hotCache = map[string]hotEntry{}
	hotMu.Unlock()
}

// SampleCutForTest exposes the id cut of a scatter sample.
func SampleCutForTest(rows int64, limit int) (string, bool) { return sampleCut(rows, limit) }

// AggregateUncachedForTest runs an aggregate without the result cache.
func AggregateUncachedForTest(app core.App, b *Base, me string, req AggregateRequest) (*AggregateResult, error) {
	return aggregateUncached(app, b, me, req)
}

// IndexStateForTest reads the registry row of an index target: its use count and state.
func IndexStateForTest(app core.App, base, target string) (int, string) {
	var row struct {
		Uses  int    `db:"uses"`
		State string `db:"state"`
	}
	_ = app.DB().NewQuery("SELECT uses, state FROM base_index_usage WHERE base = {:b} AND target = {:t}").Bind(dbx.Params{"b": base, "t": target}).One(&row)
	return row.Uses, row.State
}

// RunIndexJobForTest runs the index job body as the job manager does, recording a failure.
func RunIndexJobForTest(app core.App, target string) error { return runIndexJob(app, target) }

// PivotSQLForTest runs a pivot's pass 1 and returns pass 2's statement and parameters, for query-plan tests.
func PivotSQLForTest(app core.App, b *Base, me string, req PivotRequest) (string, dbx.Params, error) {
	p, err := preparePivot(app, b, me, req)
	if err != nil {
		return "", nil, err
	}
	return p.statement(p.sets()), p.c.params, nil
}

// PivotUncachedForTest runs a pivot without the result cache.
func PivotUncachedForTest(app core.App, b *Base, me string, req PivotRequest) (*PivotResult, error) {
	return pivotUncached(app, b, me, req)
}

// RebuildTreeKeysForTest writes the tree key of every row of a base (a benchmark that set parents with SQL).
func RebuildTreeKeysForTest(app core.App, base string) error { return rebuildTreeKeys(app.DB(), base) }

// ForgetCountsForTest empties the row count and window group caches, so a timing measures the statement.
func ForgetCountsForTest() {
	countMu.Lock()
	countCache = map[string]int64{}
	countMu.Unlock()
	groupCountMu.Lock()
	groupCountCache = map[string]windowGroupsResult{}
	groupCountMu.Unlock()
}

// TreeAncestorsSQLForTest returns the statement that reads which of two ancestors a tree request shows, and its parameters.
func TreeAncestorsSQLForTest(app core.App, b *Base, req QueryRequest) (string, dbx.Params) {
	plan, err := req.plan(app, b, "")
	if err != nil || plan.tree == nil {
		panic(fmt.Sprint("not a tree plan: ", err))
	}
	params := plan.paramsCopy()
	params["ta"] = `["a","b"]`
	return shownAncestorsFrom + plan.tree.where, params
}
