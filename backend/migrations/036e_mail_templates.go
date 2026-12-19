// @file 036e_mail_templates.go
// @description Migration 036e: points the users collection's e-mail templates (verify e-mail, reset password, confirm new e-mail) at Drift's own routes instead of the PocketBase admin UI.
// Used by: the migration runner. Idempotent; there is no down migration.
//
// The links open /verify-email, /reset-password and /confirm-email-change with `?token=`; the routes read it with
// readLinkToken. `{APP_URL}` is PocketBase's application URL, which the operator sets with DRIFT_PUBLIC_URL (or in the
// admin UI). A template an operator already changed (it no longer links into `/_/#/auth/`) is left alone.
package migrations

import (
	"fmt"
	"strings"

	"ganigeorgiev.com/pocketbase/pocketbase/core"

	m "ganigeorgiev.com/pocketbase/pocketbase/migrations"
)

func init() {
	m.Register(RunMailTemplates, nil)
}

// defaultAdminLink marks a template that still has PocketBase's stock link.
const defaultAdminLink = "/_/#/auth/"

func mailBody(intro, route, button, ignore string) string {
	return `<p>Hello,</p>
<p>` + intro + `</p>
<p><a class="btn" href="{APP_URL}/` + route + `?token={TOKEN}" target="_blank" rel="noopener">` + button + `</a></p>
<p><i>` + ignore + `</i></p>
<p>Thanks,<br/>{APP_NAME}</p>`
}

// RunMailTemplates applies migration 036e; it is idempotent (the test runs it twice).
func RunMailTemplates(app core.App) error {
	users, err := app.FindCollectionByNameOrId("users")
	if err != nil {
		return err
	}
	changed := false
	set := func(t *core.EmailTemplate, subject, body string) {
		if strings.Contains(t.Body, defaultAdminLink) {
			t.Subject, t.Body = subject, body
			changed = true
		}
	}
	set(&users.VerificationTemplate, "Verify your {APP_NAME} e-mail address",
		mailBody("Welcome to {APP_NAME}. Confirm your e-mail address to finish setting up your account.", "verify-email", "Verify e-mail address", "If you did not create an account, you can ignore this message."))
	set(&users.ResetPasswordTemplate, "Reset your {APP_NAME} password",
		mailBody("Use the button below to choose a new password.", "reset-password", "Choose a new password", "If you did not ask to reset your password, you can ignore this message."))
	set(&users.ConfirmEmailChangeTemplate, "Confirm your new {APP_NAME} e-mail address",
		mailBody("Confirm that this is your new e-mail address. You will sign in again afterwards.", "confirm-email-change", "Confirm new e-mail address", "If you did not ask for this change, you can ignore this message."))
	if !changed {
		return nil
	}
	if err := app.Save(users); err != nil {
		return fmt.Errorf("set the e-mail templates: %w", err)
	}
	return nil
}
