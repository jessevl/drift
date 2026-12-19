// @file plans_test.go
// @description Query-plan tests for the SQL the smart-folder compiler really emits: every seekable field alone and in the listed combinations must be answered through its index, never by a table scan, and the default sort must not need a sort pass where an index delivers the order.
package engine_test

import (
	"os"
	"regexp"
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/smart"
	"drift/internal/smart/engine"
	"drift/internal/testutil"
)

var scanWithoutIndex = regexp.MustCompile(`(?m)^SCAN (items|user_item_state|item_tags)( |$)`)

func TestCompiledQueriesUseIndexes(t *testing.T) {
	f := newFixture(t)
	h := f.ids["House"]
	byModified := func(doc string) string {
		return strings.Replace(doc, `"sortBy":"name","sortDir":"asc"`, `"sortBy":"modified","sortDir":"desc"`, 1)
	}
	cases := []struct {
		name   string
		doc    string
		index  string // must appear in the plan
		noSort bool   // the index delivers the order
	}{
		{"tag alone", mk(`"file"`, all(rule("tag", "has_any", `["tax"]`))), "idx_item_tags_tag", false},
		{"modified alone, newest first", byModified(mk(`"file"`, all(rule("modified", "in_last", `{"n":30,"unit":"days"}`)))), "idx_items_updated", true},
		{"no rule, newest first", byModified(mk(`"file"`, all())), "idx_items_updated", true},
		{"location alone", mk(`"file"`, all(rule("location", "in", `{"folder":"`+h+`","subtree":true}`))), "idx_items_path", false},
		{"size alone", mk(`"file"`, all(rule("size", "greater_than", `104857600`))), "idx_items_size_files", false},
		{"taken alone", mk(`"photo"`, all(rule("taken", "in_last", `{"n":30,"unit":"days"}`))), "idx_items_media_local", false},
		{"taken sort, newest first", strings.Replace(mk(`"photo"`, all(rule("taken", "in_last", `{"n":30,"unit":"days"}`))), `"sortBy":"name","sortDir":"asc"`, `"sortBy":"taken","sortDir":"desc"`, 1), "idx_items_media_local", false},
		{"place near", mk(`"photo"`, all(rule("place", "near", `{"lat":38.72,"lon":-9.14,"radiusKm":30}`))), "idx_items_gps", false},
		{"name contains (trigram)", mk(`"file"`, all(rule("name", "contains", `"invoice"`))), "items_name_fts", false},
		{"text contains (content search)", mk(`"file"`, all(rule("text", "contains", `"invoice"`))), "items_fts", false},
		{"starred", mk(`"file"`, all(rule("starred", "is", `true`))), "idx_uis_starred", false},
		{"opened within", mk(`"file"`, all(rule("opened", "within", `{"n":7,"unit":"days"}`))), "idx_uis_recent", false},

		{"tag + modified", byModified(mk(`"file"`, all(rule("tag", "has_any", `["tax"]`), rule("modified", "in_last", `{"n":30,"unit":"days"}`)))), "idx_", false},
		{"location + kind", mk(`"file"`, all(rule("location", "in", `{"folder":"`+h+`","subtree":true}`), rule("kind", "is", `["pdf"]`))), "idx_items_path", false},
		{"tag + kind", mk(`"file"`, all(rule("tag", "has_any", `["tax"]`), rule("kind", "is", `["pdf"]`))), "idx_item_tags_tag", false},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			doc, err := smart.Parse([]byte(c.doc))
			if err != nil {
				t.Fatal(err)
			}
			ctx := engine.NewContext(f.app, f.ws.Id, f.u1.Id, now)
			plans, err := engine.ExplainFirstPage(ctx, doc, func(sql string, params map[string]any) (string, error) {
				return testutil.ExplainPlan(t, f.app, sql, dbx.Params(params)), nil
			})
			if err != nil {
				t.Fatal(err)
			}
			found := false
			for _, p := range plans {
				found = true
				if os.Getenv("DRIFT_PRINT_PLANS") != "" {
					t.Logf("%s:\n%s", c.name, p.Plan)
				}
				if !strings.Contains(p.Plan, c.index) {
					t.Errorf("expected %s in the plan:\n%s", c.index, p.Plan)
				}
				if scanWithoutIndex.MatchString(p.Plan) {
					t.Errorf("plan contains a table scan:\n%s", p.Plan)
				}
				if c.noSort && strings.Contains(p.Plan, "TEMP B-TREE") {
					t.Errorf("plan needs a sort pass, the index should deliver the order:\n%s", p.Plan)
				}
			}
			if !found {
				t.Fatal("no arm")
			}
		})
	}
}
