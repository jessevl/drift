// @file membership_plan_test.go
// @description Query-plan test: the RequireMember lookup must use the unique (user, workspace) index.
package workspaces

import (
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/testutil"
)

// RequireMember runs on every workspace request, so a table scan here would slow every endpoint.
func TestMembershipQueryUsesIndex(t *testing.T) {
	app := testutil.NewApp(t)

	var plan []struct {
		Detail string `db:"detail"`
	}
	err := app.DB().NewQuery("EXPLAIN QUERY PLAN " + membershipSQL).
		Bind(dbx.Params{"user": "u", "workspace": "w"}).All(&plan)
	if err != nil {
		t.Fatal(err)
	}

	var details []string
	for _, row := range plan {
		details = append(details, row.Detail)
	}
	got := strings.Join(details, "; ")
	if !strings.Contains(got, "idx_unique_membership") || strings.Contains(got, "SCAN") {
		t.Fatalf("expected a SEARCH using idx_unique_membership, got: %s", got)
	}
}
