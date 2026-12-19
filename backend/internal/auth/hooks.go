// @file hooks.go
// @description Auth hooks: the registration restriction that closes self-service signups.
// Ported from planneer@a73f6b2:backend/hooks.go:registerRegistrationRestrictionHook
//
// Used by: internal/server.
package auth

import (
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/config"
	"drift/internal/setup"
)

// RegisterHooks binds the auth hooks to app.
func RegisterHooks(app core.App, cfg config.Config) {
	registerRegistrationRestrictionHook(app, cfg)
}

// registerRegistrationRestrictionHook rejects user creation requests when registration is closed: by
// DRIFT_REGISTRATION_CLOSED (closed unless set to false), while the server has no owner, or, under Yard (DRIFT_SETUP_TOKEN set), until the setup claim is spent.
// Superusers (admin UI, scripts) can still create users, and server-side saves are not requests so they pass
// (the claim itself is one).
func registerRegistrationRestrictionHook(app core.App, cfg config.Config) {
	app.OnRecordCreateRequest("users").BindFunc(func(e *core.RecordRequestEvent) error {
		if e.HasSuperuserAuth() || !setup.RegistrationClosed(e.App, cfg) {
			return e.Next()
		}
		return e.ForbiddenError("Registration is closed on this server. Ask the administrator for an account.", nil)
	})
}
