// @file tags_plan_test.go
// @description Query-plan test of the tag search: it walks the item_tags index by workspace and tag range and reaches each item by its primary key, never scanning items.
package search

import (
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/pocketbase/tests"

	"drift/internal/items"
	"drift/internal/testutil"
	"drift/internal/workspaces"
)

func TestTagSearchUsesTheTagIndex(t *testing.T) {
	s := testutil.NewServer(t, func(app *tests.TestApp) {
		workspaces.RegisterHooks(app)
		items.RegisterHooks(app)
	})
	// With and without a scope: a scope must not turn it into a walk of the folder's subtree (idx_items_path).
	for _, scope := range []*scopeRange{nil, {from: "/a/", to: "/a/\U0010FFFF"}} {
		f := newFilter(Params{Workspace: "ws", Limit: 20}, scope)
		plan := testutil.ExplainPlan(t, s.App, tagQuery(f), tagParams(f, "recipe"))
		if !strings.Contains(plan, "idx_item_tags_tag") || strings.Contains(plan, "SCAN") || strings.Contains(plan, "idx_items_path") {
			t.Errorf("the tag search (scope %v) must walk idx_item_tags_tag and look items up by key:\n%s", scope, plan)
		}
	}
}
