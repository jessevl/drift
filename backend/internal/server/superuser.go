// @file superuser.go
// @description Home-only database admin: every PocketBase superuser sign-in and OTP request from a public address is refused (the request-wide half is in middleware.go). Also points PocketBase's application URL at DRIFT_PUBLIC_URL, and replaces PocketBase's installer so it never opens a browser.
//
// Used by: internal/server.
package server

import (
	"fmt"
	"slices"
	"strings"
	"time"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	kitmw "github.com/jessevl/frameer/go/middleware"
	"github.com/jessevl/frameer/go/netaddr"

	"drift/internal/config"
	"drift/internal/suite"
)

// bindSuperuserHomeOnly refuses every superuser sign-in (password, OTP, refresh, OAuth2) and OTP request from a public
// address. The client address is RealIP, which honours DRIFT_TRUSTED_PROXY_HEADERS. Drift never uses superuser auth
// over HTTP from outside.
func bindSuperuserHomeOnly(app core.App, managed *suite.Managed) {
	app.OnRecordAuthRequest(core.CollectionNameSuperusers).BindFunc(func(e *core.RecordAuthRequestEvent) error {
		if managed.PublicHost(e.App, e.Request) {
			return e.NotFoundError("", nil)
		}
		if !netaddr.IsPrivate(e.RealIP()) {
			return e.ForbiddenError(kitmw.AdminHomeOnly, nil)
		}
		return e.Next()
	})
	app.OnRecordRequestOTPRequest(core.CollectionNameSuperusers).BindFunc(func(e *core.RecordCreateOTPRequestEvent) error {
		if managed.PublicHost(e.App, e.Request) {
			return e.NotFoundError("", nil)
		}
		if !netaddr.IsPrivate(e.RealIP()) {
			return e.ForbiddenError(kitmw.AdminHomeOnly, nil)
		}
		return e.Next()
	})
}

// applyPublicURL points PocketBase's application URL at DRIFT_PUBLIC_URL, which the account e-mail templates use for
// their links, and names the application Drift instead of PocketBase's placeholder. It saves only on a change.
func applyPublicURL(app core.App, cfg config.Config) error {
	settings := app.Settings()
	changed := false
	if cfg.PublicURL != "" && settings.Meta.AppURL != cfg.PublicURL {
		settings.Meta.AppURL, changed = cfg.PublicURL, true
	}
	if headers := cfg.ProxyHeaders(); len(headers) > 0 && !slices.Equal(settings.TrustedProxy.Headers, headers) {
		settings.TrustedProxy.Headers, changed = headers, true
	}
	if settings.Meta.AppName == "Acme" {
		settings.Meta.AppName, changed = "Drift", true
	}
	if !changed {
		return nil
	}
	return app.Save(settings)
}

// printInstallerLink replaces PocketBase's default installer, which opens the installer page in a browser on
// every start until a superuser exists (every fresh dev or e2e data directory). It only logs the link.
func printInstallerLink(app core.App, systemSuperuser *core.Record, baseURL string) error {
	token, err := systemSuperuser.NewStaticAuthToken(30 * time.Minute)
	if err != nil {
		return fmt.Errorf("installer token: %w", err)
	}
	url := fmt.Sprintf("%s/_/#/pbinstall/%s", strings.TrimRight(baseURL, "/"), token)
	app.Logger().Info("No superuser yet (the owner's account is the superuser: open the owner link printed at start, or start with DRIFT_ADMIN_EMAIL and DRIFT_ADMIN_PASSWORD on an empty database); or open the installer link, or run `drift superuser upsert EMAIL PASS`", "url", url)
	return nil
}
