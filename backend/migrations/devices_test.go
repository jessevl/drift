// @file devices_test.go
// @description Migration 046: the device fields and the grants collection exist after it runs twice, an old app password becomes `dav`, and the grant lookups use their indexes.
package migrations_test

import (
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/testutil"
	"drift/migrations"
)

func TestDevicesMigration(t *testing.T) {
	app := testutil.NewApp(t)
	user := testutil.CreateUser(t, app, "a@example.com")
	// A password made before the migration has no kind.
	if _, err := app.DB().NewQuery(`INSERT INTO app_passwords (id, user, name, hash, kind) VALUES ('old1', {:u}, 'Laptop', 'x', '')`).Bind(dbx.Params{"u": user.Id}).Execute(); err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 2; i++ {
		if err := migrations.RunDevices(app); err != nil {
			t.Fatal(err)
		}
	}
	pw, err := app.FindCollectionByNameOrId("app_passwords")
	if err != nil {
		t.Fatal(err)
	}
	for _, f := range []string{"kind", "platform", "model", "grantId", "lastUsed"} {
		if pw.Fields.GetByName(f) == nil {
			t.Errorf("app_passwords.%s missing", f)
		}
	}
	var kind string
	if err := app.DB().NewQuery("SELECT kind FROM app_passwords WHERE id = 'old1'").Row(&kind); err != nil || kind != "dav" {
		t.Errorf("old password kind = %q (%v), want dav", kind, err)
	}
	grants, err := app.FindCollectionByNameOrId("device_grants")
	if err != nil {
		t.Fatal(err)
	}
	for _, f := range []string{"user", "name", "codeHash", "challenge", "expires", "created"} {
		if grants.Fields.GetByName(f) == nil {
			t.Errorf("device_grants.%s missing", f)
		}
	}
	for _, rule := range []*string{grants.ListRule, grants.ViewRule, grants.CreateRule, grants.UpdateRule, grants.DeleteRule, pw.ListRule, pw.ViewRule} {
		if rule != nil {
			t.Error("a device collection has an API rule: only the server may reach it")
		}
	}
}

func TestDeviceGrantQueriesUseTheirIndexes(t *testing.T) {
	app := testutil.NewApp(t)
	for query, index := range map[string]string{
		"SELECT id, user, name, challenge, expires FROM device_grants WHERE codeHash = {:h}": "idx_device_grants_code",
		"SELECT id FROM device_grants WHERE user = {:u} ORDER BY created DESC":               "idx_device_grants_user",
		"SELECT id, kind FROM app_passwords WHERE user = {:u}":                               "idx_app_passwords_user",
	} {
		plan := testutil.ExplainPlan(t, app, query, dbx.Params{"h": "x", "u": "y"})
		if !strings.Contains(plan, index) {
			t.Errorf("%q does not use %s:\n%s", query, index, plan)
		}
	}
}
