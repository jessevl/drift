// @file export_test.go
// @description Exposes the compiled first-page query of each arm, so the plan tests and the benchmarks can EXPLAIN the SQL the compiler really emits.
// Used by: plans_test.go and internal/bench.
package engine

import "drift/internal/smart"

// ArmPlan is the query plan of one arm's first page.
type ArmPlan struct {
	Name string
	SQL  string
	Plan string
}

// ExplainFirstPage compiles the document and explains the first-page query of every arm.
func ExplainFirstPage(ctx Context, doc smart.Doc, explain func(sql string, params map[string]any) (string, error)) ([]ArmPlan, error) {
	c, err := Compile(doc, ctx)
	if err != nil {
		return nil, err
	}
	var out []ArmPlan
	for _, a := range c.arms {
		sql, params := c.sort.selectSQL(a, position{}, 51)
		plan, err := explain(sql, params)
		if err != nil {
			return nil, err
		}
		out = append(out, ArmPlan{Name: a.name, SQL: sql, Plan: plan})
	}
	return out, nil
}
