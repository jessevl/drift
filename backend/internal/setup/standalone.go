// @file standalone.go
// @description The owner of a standalone Drift: with no owner, no DRIFT_SETUP_TOKEN and no DRIFT_ADMIN_EMAIL/PASSWORD, every start prints a one-time link (24 hours) whose page asks for e-mail, name and password and creates the owner.
// Used by: internal/server (OnServe), claim.go (show and accept).
//
// It reuses Yard's claim flow: a row in setup_claims with an empty userId stands for "the owner is not there yet".
// Sign-up never creates the owner (RegistrationClosed holds while there is none), so the link, or the environment,
// is the only way in. Each start replaces the earlier standalone links.
package setup

import (
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"ganigeorgiev.com/pocketbase/dbx"
	validation "ganigeorgiev.com/pocketbase/ozzo-validation/v4"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"

	"drift/internal/config"
)

// StandaloneLifetime is how long the printed owner link works.
const StandaloneLifetime = 24 * time.Hour

// standaloneUser is the userId of a standalone link row.
const standaloneUser = ""

// NeedsOwnerLink reports whether this start should print an owner link: no owner yet, and neither Yard's setup token
// nor the DRIFT_ADMIN_* variables will create one.
func NeedsOwnerLink(app core.App, cfg config.Config) bool {
	return cfg.SetupToken == "" && !HasOwner(app) && (cfg.AdminEmail == "" || cfg.AdminPassword == "")
}

// MintOwnerLink replaces the earlier standalone links with a fresh one and returns its page path ("/claim/<secret>").
func MintOwnerLink(app core.App) (string, error) {
	secret, err := randomSecret(32)
	if err != nil {
		return "", err
	}
	err = app.RunInTransaction(func(tx core.App) error {
		if _, err := tx.DB().NewQuery(`DELETE FROM setup_claims WHERE userId = {:u} AND usedAt = 0`).Bind(dbx.Params{"u": standaloneUser}).Execute(); err != nil {
			return fmt.Errorf("remove old owner links: %w", err)
		}
		return saveLink(tx, standaloneUser, secret, time.Now().Add(StandaloneLifetime))
	})
	if err != nil {
		return "", err
	}
	return "/claim/" + secret, nil
}

// createStandaloneOwner makes the owner (the create hook flags the first user and mirrors the superuser). It runs
// inside the accept transaction, which has checked that no owner exists.
func createStandaloneOwner(tx core.App, email, name, password string) (*core.Record, error) {
	email, name = strings.TrimSpace(email), strings.TrimSpace(name)
	if !validEmail(email) {
		return nil, fieldError("email", "A valid e-mail address of at most 254 characters.")
	}
	if name == "" {
		name, _, _ = strings.Cut(email, "@")
	}
	if utf8.RuneCountInString(name) > 80 {
		return nil, fieldError("name", "At most 80 characters.")
	}
	col, err := tx.FindCollectionByNameOrId("users")
	if err != nil {
		return nil, fmt.Errorf("find users collection: %w", err)
	}
	user := core.NewRecord(col)
	user.SetEmail(email)
	user.SetPassword(password)
	user.SetVerified(true)
	user.Set("name", name)
	if err := tx.Save(user); err != nil {
		var verrs validation.Errors
		if errors.As(err, &verrs) {
			return nil, fieldError("email", "That e-mail address cannot be used.")
		}
		return nil, router.NewApiError(http.StatusInternalServerError, "", fmt.Errorf("create owner: %w", err))
	}
	return user, nil
}
