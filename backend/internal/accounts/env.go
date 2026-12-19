// @file env.go
// @description Start-time account work from the environment: DRIFT_ADMIN_* creates the owner on an empty server, DRIFT_RESET_ADMIN_* sets a password.
// Used by: internal/server (OnServe, after the migrations ran).
package accounts

import (
	"fmt"
	"log/slog"
	"strings"
	"time"
	"unicode/utf8"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/config"
)

// minPasswordLen matches the users collection's own password rule.
const minPasswordLen = 8

// maxPasswordBytes is PocketBase's limit: its password field refuses more than 71 bytes (bcrypt keeps 72, the field
// leaves one spare). A longer value would fail the save, and an error from the OnServe hook stops Drift from starting.
const maxPasswordBytes = 71

// CreateOwnerFromEnv creates the owner (verified, named after the part of the e-mail before the @) when
// DRIFT_ADMIN_EMAIL and DRIFT_ADMIN_PASSWORD are both set, the database has no users and no setup token is set (under
// Yard the claim creates the owner). The mirror hook creates the superuser. On a database with users it does nothing.
func CreateOwnerFromEnv(app core.App, cfg config.Config, log *slog.Logger) error {
	if cfg.AdminEmail == "" || cfg.AdminPassword == "" {
		return nil
	}
	if cfg.SetupToken != "" {
		log.Info("DRIFT_ADMIN_EMAIL and DRIFT_ADMIN_PASSWORD are ignored: DRIFT_SETUP_TOKEN is set, so Yard's setup creates the owner")
		return nil
	}
	var one int
	if app.DB().NewQuery(`SELECT 1 FROM users LIMIT 1`).Row(&one) == nil {
		return nil
	}
	col, err := app.FindCollectionByNameOrId("users")
	if err != nil {
		return fmt.Errorf("find users collection: %w", err)
	}
	user := core.NewRecord(col)
	user.SetEmail(cfg.AdminEmail)
	user.SetPassword(cfg.AdminPassword)
	user.SetVerified(true)
	name, _, _ := strings.Cut(cfg.AdminEmail, "@")
	user.Set("name", name)
	if err := app.Save(user); err != nil {
		return fmt.Errorf("create owner %s: %w", cfg.AdminEmail, err)
	}
	log.Info("Created the owner from DRIFT_ADMIN_EMAIL", "email", cfg.AdminEmail)
	return nil
}

// ResetPassword sets the password of the user DRIFT_RESET_ADMIN_EMAIL names, or of the owner, when
// DRIFT_RESET_ADMIN_PASSWORD is set. Managed by Yard it sets the password of the database admin instead (creating
// that superuser when needed); nobody's app password. The save ends the account's sessions and the mirror hook moves the superuser.
// An open setup claim of that user counts as spent, so the link can no longer set a password. It works with or
// without a setup token. The password is never logged.
func ResetPassword(app core.App, cfg config.Config, log *slog.Logger, managed bool) error {
	if cfg.ResetAdminPassword == "" {
		return nil
	}
	if utf8.RuneCountInString(cfg.ResetAdminPassword) < minPasswordLen {
		log.Error("DRIFT_RESET_ADMIN_PASSWORD is shorter than 8 characters; no password was changed")
		return nil
	}
	if len(cfg.ResetAdminPassword) > maxPasswordBytes {
		log.Error("DRIFT_RESET_ADMIN_PASSWORD is longer than 71 bytes, the most a password can be; no password was changed")
		return nil
	}
	if managed {
		email, err := SetDBAdmin(app, cfg.ResetAdminPassword)
		if err != nil {
			return fmt.Errorf("reset database admin password: %w", err)
		}
		log.Warn(fmt.Sprintf("DRIFT_RESET_ADMIN_PASSWORD set the password of the database admin %s; remove it from the environment now", email))
		return nil
	}
	var user *core.Record
	var err error
	if cfg.ResetAdminEmail != "" {
		user, err = app.FindAuthRecordByEmail("users", cfg.ResetAdminEmail)
		if err != nil {
			log.Error("DRIFT_RESET_ADMIN_PASSWORD changed nothing: no user has the e-mail of DRIFT_RESET_ADMIN_EMAIL", "email", cfg.ResetAdminEmail)
			return nil
		}
	} else if user, err = FindOwner(app); err != nil {
		log.Error("DRIFT_RESET_ADMIN_PASSWORD changed nothing: this server has no owner yet")
		return nil
	}
	user.SetPassword(cfg.ResetAdminPassword)
	if err := app.RunInTransaction(func(tx core.App) error {
		if err := tx.Save(user); err != nil {
			return fmt.Errorf("save password: %w", err)
		}
		_, err := tx.DB().NewQuery(`UPDATE setup_claims SET usedAt = {:t} WHERE userId = {:u} AND usedAt = 0`).
			Bind(dbx.Params{"t": time.Now().Unix(), "u": user.Id}).Execute()
		return err
	}); err != nil {
		return fmt.Errorf("reset password of %s: %w", user.Email(), err)
	}
	log.Warn(fmt.Sprintf("DRIFT_RESET_ADMIN_PASSWORD set the password of %s; remove it from the environment now", user.Email()))
	return nil
}
