// @file routes.go
// @description Route registration for the server: /api/config, /api/users/lookup, the workspace routes, and the SPA fallback.
// Ported from planneer@a73f6b2:backend/routes.go (RegisterRoutes, /api/config, handleUserLookup)
//
// /api/health is the kit middleware's (kitmw.Health, bound in server.go). Used by: Setup in server.go.
package server

import (
	"net"
	"net/http"
	"path/filepath"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/apis"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"

	"drift/internal/activity"
	"drift/internal/albums"
	"drift/internal/archive"
	"drift/internal/bases"
	"drift/internal/blobs"
	"drift/internal/config"
	"drift/internal/devices"
	"drift/internal/export"
	"drift/internal/filepreview"
	"drift/internal/imageedit"
	"drift/internal/items"
	"drift/internal/jobs"
	"drift/internal/linked"
	"drift/internal/memories"
	"drift/internal/notify"
	"drift/internal/office"
	"drift/internal/patch"
	"drift/internal/places"
	"drift/internal/realtime"
	"drift/internal/search"
	"drift/internal/setup"
	"drift/internal/sharing"
	smartengine "drift/internal/smart/engine"
	"drift/internal/suite"
	"drift/internal/suiterestore"
	"drift/internal/unsplash"
	"drift/internal/uploads"
	"drift/internal/versions"
	"drift/internal/webdav"
	"drift/internal/workspaces"
)

// cookieKeyFile is the share password cookie key inside pb_data; see sharing.New.
const cookieKeyFile = "share_cookie.key"

// lookupsPerMinute caps /api/users/lookup per user: invitations need a handful, enumeration needs thousands.
const lookupsPerMinute = 10

// registerRoutes binds every route the server owns, in the pattern each package follows:
// the package exposes RegisterRoutes(r) and this function is the single place that calls them.
// The SPA fallback is last; Go's mux prefers the more specific API routes regardless, but keeping it last documents the intent.
func registerRoutes(r *router.Router[*core.RequestEvent], app core.App, cfg config.Config, version string, store *blobs.Store, manager *jobs.Manager, up *uploads.Server, uploadSvc *uploads.Service, dav *webdav.Server, editor *office.Service, linkedSvc *linked.Service, managed *suite.Managed, static func(*core.RequestEvent) error) error {
	r.GET("/api/config", configHandler(app, cfg, version))
	setup.RegisterRoutes(r, cfg)

	lookup, err := persistentLimiter(app, "lookup", lookupsPerMinute, time.Minute)
	if err != nil {
		return err
	}
	r.POST("/api/users/lookup", userLookupHandler(lookup)).Bind(apis.RequireAuth("users"))

	workspaces.RegisterRoutes(r)
	items.RegisterRoutes(r)
	places.RegisterRoutes(r)
	registerPhotoRoutes(r, app)
	registerCompassRoutes(r, app)
	albums.RegisterRoutes(r)
	memories.RegisterRoutes(r)
	smartengine.RegisterRoutes(r)
	items.RegisterThumbnailRoute(r, store, analyzeEnqueuer(manager))
	items.RegisterMotionRoute(r, store)
	realtime.RegisterPresenceRoutes(r)
	activity.RegisterRoutes(r)
	blobs.RegisterRoutes(r, store)
	patch.RegisterRoutes(r)
	bases.RegisterRoutes(r)
	notify.RegisterRoutes(r)
	search.RegisterRoutes(r)
	export.RegisterRoutes(r, store)
	unsplash.RegisterRoutes(r, unsplash.New(cfg.UnsplashAccessKey))
	suite.RegisterRoutes(r, cfg.SuiteApps, managed)
	suiterestore.RegisterRoutes(r, managed, uploadSvc)
	up.RegisterRoutes(r)
	versions.RegisterRoutes(r)
	filepreview.RegisterRoutes(r, store)
	jobs.RegisterRoutes(r)
	archive.New(uploadSvc.App, store, uploadSvc).RegisterRoutes(r)
	(&imageedit.Service{App: uploadSvc.App, Store: store, Uploads: uploadSvc}).RegisterRoutes(r)
	dav.RegisterRoutes(r)
	linkedSvc.RegisterRoutes(r)
	editor.RegisterRoutes(r)
	webdav.RegisterPasswordRoutes(r, dav.Passwords())
	if err := registerDevices(r, app, cfg, version, dav.Passwords()); err != nil {
		return err
	}

	if err := registerSharing(r, app, store, up, uploadSvc); err != nil {
		return err
	}

	r.GET("/{path...}", static)
	return nil
}

// Rate limits of the public endpoints (per minute unless noted). They are generous for a person and fatal for a script.
const (
	publicPerMinute       = 600
	passwordPerFiveMinute = 8
	passwordLinkPerHour   = 60
	uploadPerMinute       = 120
	uploadLinkPerMinute   = 600
	submitPerMinute       = 10
	submitLinkPerMinute   = 120
)

// Rate limits of the device routes. The session limits are per address and per device id; a phone asks for a
// session when its token ran out, a few times a day, so these are far above use and far below guessing.
const (
	deviceSessionIPPerMinute  = 20
	deviceSessionIDPerFiveMin = 10
	deviceClaimIPPerMinute    = 10
	deviceGrantUserPerMinute  = 10
)

// registerDevices binds the device routes with their persistent limiters.
func registerDevices(r *router.Router[*core.RequestEvent], app core.App, cfg config.Config, version string, passwords *webdav.Passwords) error {
	var lim devices.Limits
	for _, l := range []struct {
		dst    *devices.Limiter
		name   string
		limit  int
		window time.Duration
	}{
		{&lim.SessionIP, "device-session-ip", deviceSessionIPPerMinute, time.Minute},
		{&lim.SessionID, "device-session-id", deviceSessionIDPerFiveMin, 5 * time.Minute},
		{&lim.ClaimIP, "device-claim-ip", deviceClaimIPPerMinute, time.Minute},
		{&lim.GrantUser, "device-grant-user", deviceGrantUserPerMinute, time.Minute},
	} {
		rl, err := persistentLimiter(app, l.name, l.limit, l.window)
		if err != nil {
			return err
		}
		*l.dst = rl
	}
	svc := &devices.Service{Passwords: passwords, Limits: lim, PublicURL: cfg.PublicURL, Info: func(e *core.RequestEvent) (string, string) {
		return serverName(cfg, e.Request.Host), version
	}}
	svc.RegisterRoutes(r)
	return nil
}

// registerSharing binds the member and public endpoints of links, file requests and public forms.
func registerSharing(r *router.Router[*core.RequestEvent], app core.App, store *blobs.Store, up *uploads.Server, uploadSvc *uploads.Service) error {
	var limits sharing.Limits
	for _, l := range []struct {
		dst    *sharing.Limiter
		name   string
		limit  int
		window time.Duration
	}{
		{&limits.IP, "share-ip", publicPerMinute, time.Minute},
		{&limits.Password, "share-password", passwordPerFiveMinute, 5 * time.Minute},
		{&limits.PasswordLink, "share-password-link", passwordLinkPerHour, time.Hour},
		{&limits.Upload, "share-upload", uploadPerMinute, time.Minute},
		{&limits.UploadLink, "share-upload-link", uploadLinkPerMinute, time.Minute},
		{&limits.Submit, "form-submit", submitPerMinute, time.Minute},
		{&limits.SubmitLink, "form-submit-link", submitLinkPerMinute, time.Minute},
	} {
		rl, err := persistentLimiter(app, l.name, l.limit, l.window)
		if err != nil {
			return err
		}
		*l.dst = rl
	}
	svc, err := sharing.New(store, limits, filepath.Join(app.DataDir(), cookieKeyFile))
	if err != nil {
		return err
	}
	svc.Quota = uploadSvc.CheckQuota
	svc.RegisterRoutes(r)
	svc.RegisterPublicRoutes(r)
	return up.RegisterDropRoutes(r, svc.Drop(app))
}

// configHandler returns the public settings the frontend needs before anyone signs in.
func configHandler(app core.App, cfg config.Config, version string) func(*core.RequestEvent) error {
	return func(e *core.RequestEvent) error {
		return e.JSON(http.StatusOK, map[string]any{
			"version":          version,
			"serverName":       serverName(cfg, e.Request.Host),
			"registrationOpen": !setup.RegistrationClosed(app, cfg),
			// Whoever runs the server, for "Ask for an invite" on the sign-in page; empty when not configured.
			"contact": cfg.Contact,
			// Optional capabilities the server has enabled (for example "unsplash").
			"features": features(cfg),
		})
	}
}

// serverName is the configured DRIFT_SERVER_NAME, or the host the browser used with its port removed.
func serverName(cfg config.Config, host string) string {
	if cfg.ServerName != "" {
		return cfg.ServerName
	}
	if name, _, err := net.SplitHostPort(host); err == nil {
		return name
	}
	return host
}

// userLookupHandler finds a user by exact email, for workspace invitations.
func userLookupHandler(limiter *RateLimiter) func(*core.RequestEvent) error {
	return func(e *core.RequestEvent) error {
		if !limiter.Allow(e.Auth.Id) {
			return e.TooManyRequestsError("Too many lookups. Please try again in a minute.", nil)
		}

		var body struct {
			Email string `json:"email"`
		}
		if err := e.BindBody(&body); err != nil {
			return e.BadRequestError("Invalid request body", err)
		}
		if body.Email == "" {
			return e.BadRequestError("Email is required", nil)
		}

		var user struct {
			ID     string `db:"id" json:"id"`
			Email  string `db:"email" json:"email"`
			Name   string `db:"name" json:"name"`
			Avatar string `db:"avatar" json:"avatar"`
		}
		err := e.App.DB().
			NewQuery("SELECT id, email, name, avatar FROM users WHERE email = {:email} COLLATE NOCASE").
			Bind(dbx.Params{"email": body.Email}).
			One(&user)
		if err != nil {
			return e.NotFoundError("User not found with that email", nil)
		}
		return e.JSON(http.StatusOK, user)
	}
}

// features lists the optional capabilities this server has switched on.
func features(cfg config.Config) []string {
	list := []string{}
	if cfg.UnsplashAccessKey != "" {
		list = append(list, "unsplash")
	}
	return list
}
