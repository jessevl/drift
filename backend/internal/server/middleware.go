// @file middleware.go
// @description Global middleware: admin UI restriction and the home-only database admin, auth-endpoint rate limiting and security headers.
// Ported from planneer@a73f6b2:backend/main.go (security middleware block, extractIP)
//
// The client IP comes from PocketBase's RealIP (it honours the configured trusted
// proxy headers, so the limiter works behind a reverse proxy); the CSP
// lists only the origins Drift needs; HSTS is left to the reverse proxy; the PocketBase admin UI is exempt
// from the CSP because it ships inline scripts.
// Used by: internal/server.
//
// The admin UI and password-reset paths, the auth actions, the superuser guard, the shared headers and /api/health are
// the kit's (frameer/go/middleware); the CSP, the limiter and the order of the checks are Drift's.
package server

import (
	"net/http"
	"strings"
	"time"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	kitmw "github.com/jessevl/frameer/go/middleware"

	"drift/internal/config"
	"drift/internal/suite"
)

// contentSecurityPolicy is written for a Vite build: all scripts and styles come from the same origin.
// script-src adds 'wasm-unsafe-eval' only: it lets WebAssembly compile (the in-browser office editor's engines) and does not allow eval() of strings.
// 'unsafe-inline' for styles is required by React's style attributes. frame-src allows blob: for in-app previews.
// img-src names one outside host, tile.openstreetmap.org, for the map's OpenStreetMap background. It is not tied to the
// Settings choice: the service worker serves the app's page from its cache with the headers it was cached with, so a
// policy that followed a setting would go stale. The "Outline only" choice simply never asks for it.
// connect-src allows data: and blob: because the app reads bytes it already holds through fetch: a whiteboard turns a pasted
// image's data URL into an asset, and an image not yet uploaded is read back from its blob URL. Neither reaches the network.
const contentSecurityPolicy = "default-src 'self'; " +
	"script-src 'self' 'wasm-unsafe-eval'; " +
	"style-src 'self' 'unsafe-inline'; " +
	"img-src 'self' data: blob: https://tile.openstreetmap.org; " +
	"font-src 'self' data:; " +
	"connect-src 'self' data: blob:; " +
	"media-src 'self' blob:; " +
	"worker-src 'self' blob:; " +
	"frame-src 'self' blob:; " +
	"frame-ancestors 'self'; " +
	"base-uri 'self'; " +
	"form-action 'self'; " +
	"object-src 'none'"

const permissionsPolicy = "camera=(), microphone=(self), geolocation=(), interest-cohort=()"

// authAttemptsPerMinute caps sensitive auth requests per client IP.
const authAttemptsPerMinute = 5

// isRateLimitedAuthPath matches POST /api/collections/{collection}/{action} for the kit's four auth actions, for every
// auth collection (superuser logins included), and POST /api/claim/{token}/accept, which sets a password.
func isRateLimitedAuthPath(method, urlPath string) bool {
	if method != http.MethodPost {
		return false
	}
	if strings.HasPrefix(urlPath, "/api/claim/") && strings.HasSuffix(urlPath, "/accept") {
		return true
	}
	if urlPath == "/api/suite/signin" {
		return true // signing in with Yard is limited like password sign-in
	}
	return kitmw.IsAuthAction(urlPath)
}

// securityMiddleware applies the admin UI restriction, auth rate limiting, and the security headers.
func securityMiddleware(app core.App, cfg config.Config, authLimiter *RateLimiter, managed *suite.Managed) func(*core.RequestEvent) error {
	return func(e *core.RequestEvent) error {
		urlPath := e.Request.URL.Path
		adminUI := kitmw.IsAdminUIPath(urlPath)

		// On a public name (Yard's gate) the dashboard and superuser tokens do not exist, for every client address;
		// a token minted at home must not work outside, and the dashboard is never shown to a public address.
		if err := kitmw.GuardSuperuser(e, adminUI, func(r *http.Request) bool { return managed.PublicHost(app, r) }); err != nil {
			return err
		}
		if adminUI && !cfg.AllowAdminUI && !app.IsDev() {
			return e.ForbiddenError("The admin UI is disabled. Set DRIFT_ALLOW_ADMIN_UI=true to enable it.", nil)
		}

		// PocketBase's reset by e-mail: a self-hosted install has no mail server, so passwords are reset by Yard or by
		// DRIFT_RESET_ADMIN_PASSWORD only.
		if kitmw.IsPasswordResetPath(e.Request.Method, urlPath) {
			return e.NotFoundError("", nil)
		}

		if isRateLimitedAuthPath(e.Request.Method, urlPath) && !authLimiter.Allow(e.RealIP()) {
			return e.TooManyRequestsError("Too many authentication attempts. Please try again in a minute.", nil)
		}

		h := e.Response.Header()
		kitmw.SecurityHeaders(h, permissionsPolicy)
		if !adminUI {
			h.Set("Content-Security-Policy", contentSecurityPolicy)
		}
		// Keep reverse proxies from buffering the realtime event stream.
		kitmw.RealtimeHeaders(e)

		return e.Next()
	}
}

// newAuthLimiter returns the per-IP limiter for sensitive auth requests.
func newAuthLimiter(app core.App) (*RateLimiter, error) {
	return persistentLimiter(app, "auth", authAttemptsPerMinute, time.Minute)
}
