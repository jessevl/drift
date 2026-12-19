// @file mail_templates_test.go
// @description Tests migration 036e: the account e-mails link to Drift's routes, an operator's own template is kept, and a second run changes nothing.
package migrations_test

import (
	"strings"
	"testing"

	"drift/internal/testutil"
	"drift/migrations"
)

func TestMailTemplatesLinkToDriftRoutes(t *testing.T) {
	app := testutil.NewApp(t)
	users, err := app.FindCollectionByNameOrId("users")
	if err != nil {
		t.Fatal(err)
	}
	for name, c := range map[string]struct{ body, route string }{
		"verification":       {users.VerificationTemplate.Body, "/verify-email?token={TOKEN}"},
		"reset password":     {users.ResetPasswordTemplate.Body, "/reset-password?token={TOKEN}"},
		"confirm new e-mail": {users.ConfirmEmailChangeTemplate.Body, "/confirm-email-change?token={TOKEN}"},
	} {
		if !strings.Contains(c.body, "{APP_URL}"+c.route) || strings.Contains(c.body, "/_/#/") {
			t.Errorf("%s template: %s", name, c.body)
		}
	}
}

func TestMailTemplatesKeepAnOperatorsOwn(t *testing.T) {
	app := testutil.NewApp(t)
	users, _ := app.FindCollectionByNameOrId("users")
	users.ResetPasswordTemplate.Body = "<p>Custom {TOKEN}</p>"
	if err := app.Save(users); err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 2; i++ {
		if err := migrations.RunMailTemplates(app); err != nil {
			t.Fatal(err)
		}
	}
	users, _ = app.FindCollectionByNameOrId("users")
	if users.ResetPasswordTemplate.Body != "<p>Custom {TOKEN}</p>" {
		t.Errorf("an edited template was overwritten: %s", users.ResetPasswordTemplate.Body)
	}
}
