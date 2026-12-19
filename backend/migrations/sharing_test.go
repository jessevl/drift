// @file sharing_test.go
// @description Migration 011: shares and file_requests exist with their unique token-hash indexes and closed API rules, the activity select knows the new actions, also when the migration runs twice.
package migrations_test

import (
	"slices"
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/testutil"
	"drift/migrations"
)

func TestSharingMigration(t *testing.T) {
	app := testutil.NewApp(t)
	for i := 0; i < 2; i++ {
		if err := migrations.RunSharing(app); err != nil {
			t.Fatal(err)
		}
	}
	for _, name := range []string{"shares", "file_requests"} {
		c, err := app.FindCollectionByNameOrId(name)
		if err != nil {
			t.Fatal(err)
		}
		if c.ListRule != nil || c.ViewRule != nil || c.CreateRule != nil || c.UpdateRule != nil || c.DeleteRule != nil {
			t.Errorf("%s has open API rules", name)
		}
		if c.Fields.GetByName("tokenHash") == nil || c.Fields.GetByName("token") != nil {
			t.Errorf("%s must hold tokenHash and no raw token", name)
		}
	}
	for _, idx := range []string{"idx_shares_token", "idx_file_requests_token"} {
		var sql string
		if err := app.DB().NewQuery("SELECT sql FROM sqlite_master WHERE name = {:n}").Bind(dbx.Params{"n": idx}).Row(&sql); err != nil {
			t.Fatal(err)
		}
		if !strings.HasPrefix(sql, "CREATE UNIQUE") {
			t.Errorf("%s is not unique: %s", idx, sql)
		}
	}
	activity, err := app.FindCollectionByNameOrId("activity")
	if err != nil {
		t.Fatal(err)
	}
	values := activity.Fields.GetByName("action").(*core.SelectField).Values
	for _, want := range []string{"link_opened", "file_request_received", "shared", "downloaded_via_link"} {
		if !slices.Contains(values, want) {
			t.Errorf("activity actions lack %q", want)
		}
	}
}
