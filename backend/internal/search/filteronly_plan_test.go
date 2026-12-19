// @file filteronly_plan_test.go
// @description Query-plan tests of the wordless search: the filtered items listing walks idx_items_updated and the due tasks walk idx_tasks_dueDate.
package search

import (
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/pocketbase/tests"

	"drift/internal/items"
	"drift/internal/testutil"
	"drift/internal/workspaces"
)

func TestWordlessQueriesUseIndexes(t *testing.T) {
	s := testutil.NewServer(t, func(app *tests.TestApp) {
		workspaces.RegisterHooks(app)
		items.RegisterHooks(app)
	})
	f := newFilter(Params{Workspace: "ws", Limit: 20, Filters: items.ListFilters{Kinds: []string{"pdf"}, By: []string{"u"}}}, nil)
	plan := testutil.ExplainPlan(t, s.App, `SELECT `+resultColumns+` FROM items i WHERE `+f.sql+` ORDER BY i.updated DESC, i.id DESC LIMIT {:limit}`, f.params)
	if !strings.Contains(plan, "idx_items_updated") || strings.Contains(plan, "TEMP B-TREE") {
		t.Errorf("the filtered listing must walk idx_items_updated without a sort:\n%s", plan)
	}

	plan = testutil.ExplainPlan(t, s.App, `SELECT t.id FROM tasks t JOIN items l ON l.id = t.list
		WHERE t.workspace = {:ws} AND l.deleted = '' AND t.completed = 0 AND t.dueDate >= {:a} AND t.dueDate <= {:b}
		ORDER BY t.dueDate, t.id LIMIT 20`, map[string]any{"ws": "ws", "a": "2026-01-01", "b": "2026-01-08"})
	if !strings.Contains(plan, "idx_tasks_dueDate") {
		t.Errorf("the due tasks must use idx_tasks_dueDate:\n%s", plan)
	}
}
