// @file suite_accounts_test.go
// @description Migration 045: the hidden suite fields exist after it runs twice, yardSub is unique only when set, and two people cannot share a Yard id.
package migrations_test

import (
	"testing"

	"drift/internal/testutil"
	"drift/migrations"
)

func TestSuiteAccountsMigration(t *testing.T) {
	app := testutil.NewApp(t)
	for i := 0; i < 2; i++ {
		if err := migrations.RunSuiteAccounts(app); err != nil {
			t.Fatal(err)
		}
	}
	for coll, fields := range map[string][]string{"users": {"yardSub", "admin", "disabled"}, "workspaces": {"isHousehold"}} {
		col, err := app.FindCollectionByNameOrId(coll)
		if err != nil {
			t.Fatal(err)
		}
		for _, f := range fields {
			if field := col.Fields.GetByName(f); field == nil || !field.GetHidden() {
				t.Errorf("%s.%s missing or not hidden", coll, f)
			}
		}
	}
	a, b, c := testutil.CreateUser(t, app, "a@example.com"), testutil.CreateUser(t, app, "b@example.com"), testutil.CreateUser(t, app, "c@example.com")
	a.Set("yardSub", "same")
	if err := app.Save(a); err != nil {
		t.Fatal(err)
	}
	b.Set("yardSub", "same")
	if err := app.Save(b); err == nil {
		t.Error("two accounts share one Yard id")
	}
	// Unlinked accounts (empty yardSub) are many.
	if err := app.Save(c); err != nil {
		t.Errorf("an unlinked account was refused: %v", err)
	}
}
