// @file config.go
// @description Runtime configuration read from DRIFT_* environment variables.
// Ported from planneer@a73f6b2:backend/config/app_config.go
//
// There is no package-level singleton: Load returns a value that callers pass down, so tests never share state.
// Used by: cmd/drift, internal/server, internal/auth.
package config

import (
	"errors"
	"regexp"
	"strconv"
	"strings"
	"time"
)

var suiteSecretPattern = regexp.MustCompile(`^[0-9a-fA-F]{64}$`)

// Config holds every setting read from the environment.
type Config struct {
	// Dev enables development behaviour: automigrate and an open admin UI.
	Dev bool
	// RegistrationClosed blocks self-service signups (DRIFT_REGISTRATION_CLOSED, closed unless set to false); superusers can still create users.
	RegistrationClosed bool
	// ServerName is how the sign-in screen names this server (DRIFT_SERVER_NAME); empty uses the host the browser asked for.
	ServerName string
	// PublicURL is the address people reach Drift at (DRIFT_PUBLIC_URL, no trailing slash). The links in account e-mails
	// (verify, reset password, confirm a new address) start with it; empty keeps PocketBase's own setting.
	PublicURL string
	// SetupToken is DRIFT_SETUP_TOKEN, the one-time token of Yard's setup claim (64 hex characters). Never logged. Empty:
	// nothing about the claim exists and registration is as DRIFT_REGISTRATION_CLOSED says.
	SetupToken string
	// TrustedProxyHeaders is DRIFT_TRUSTED_PROXY_HEADERS (e.g. X-Forwarded-For), comma-separated: the headers PocketBase
	// reads the client address from. Kept as the raw string so Config stays comparable; see ProxyHeaders. Empty keeps
	// PocketBase's own setting.
	TrustedProxyHeaders string
	// Contact is how people reach whoever runs this server (DRIFT_CONTACT: an e-mail address or a line of text); the
	// sign-in page shows it under "Ask for an invite". Empty shows nothing.
	Contact string
	// AllowAdminUI exposes the PocketBase admin UI (/_/) outside dev mode.
	AllowAdminUI bool
	// AdminEmail and AdminPassword (DRIFT_ADMIN_EMAIL, DRIFT_ADMIN_PASSWORD) create the owner, and through it the
	// superuser, when both are set, the database has no users and no setup token is set.
	AdminEmail    string
	AdminPassword string
	// ResetAdminPassword (DRIFT_RESET_ADMIN_PASSWORD, not trimmed, at least 8 characters) sets the password of the
	// account named by ResetAdminEmail (DRIFT_RESET_ADMIN_EMAIL), or of the owner, at start. Yard sets both for its
	// "Reset the admin password"; the variable is removed again afterwards.
	ResetAdminPassword string
	ResetAdminEmail    string
	// FrontendDir overrides where the built SPA is served from.
	FrontendDir string
	// JobWorkers caps how many background jobs run at once (default 2).
	JobWorkers int
	// DefaultQuotaBytes is the storage limit of each workspace (DRIFT_DEFAULT_QUOTA_GB, fractions allowed); 0 means
	// unlimited. A workspace's own quotaBytes overrides it.
	DefaultQuotaBytes int64
	// S3Redirect sends file downloads to pre-signed S3 URLs when the app stores files on S3 (DRIFT_S3_REDIRECT=1).
	S3Redirect bool
	// WebDAVRate is the sustained requests per second one app password may send to /dav (DRIFT_WEBDAV_RATE); 0 means the WebDAV default of 200.
	WebDAVRate int
	// WebDAVLog prints a line per WebDAV request (DRIFT_WEBDAV_LOG=1); it is off by default.
	WebDAVLog bool
	// DocSnapshotIdle shortens how long after the last edit a page snapshot is taken (DRIFT_DOC_SNAPSHOT_IDLE, a Go
	// duration such as "2s"). Test-only: the default is 5 minutes and 0 keeps it.
	DocSnapshotIdle time.Duration
	// Linked is DRIFT_LINKED, the folders mounted read-only into the container that Drive shows as linked folders:
	// comma-separated <name>:/linked/<name> pairs. Kept raw so Config stays comparable; linked.Parse reads it.
	Linked string
	// SuiteApps is DRIFT_SUITE_APPS, the suite apps Yard installed: comma-separated Name=https://address pairs for the app
	// switcher. Kept raw so Config stays comparable; suite.Parse reads it.
	SuiteApps string
	// YardURL (DRIFT_YARD_URL, no trailing slash) and SuiteSecret (DRIFT_SUITE_SECRET, 64 hex) together make Drift
	// managed by Yard: people come from Yard and sign in with it. Either alone leaves Drift standalone.
	YardURL     string
	SuiteSecret string
	// Demo creates a demo user with starter content and resets it every night (DRIFT_DEMO=1).
	Demo bool
	// UnsplashAccessKey enables searching Unsplash for page covers; empty leaves the feature off.
	UnsplashAccessKey string
	// PacksDir (DRIFT_PACKS_DIR) is a directory of pack files placed by hand for servers without internet access; the
	// pack install copies and verifies them instead of downloading. PacksURL (DRIFT_PACKS_URL) replaces the base of every
	// pack download (a mirror laid out as <base>/<pack>/<version>/<file>). Both empty: upstream addresses.
	PacksDir string
	PacksURL string
	// CompassURL (DRIFT_COMPASS_URL) and CompassToken (DRIFT_COMPASS_TOKEN) point at Compass, the suite's AI companion
	// service (Yard fills them). Set, they win over Settings › Compass and are shown locked; empty, Drift has no AI
	// features unless the server owner enters an address there.
	CompassURL   string
	CompassToken string
	// DemoPassword is the demo user's password (default seed.DefaultDemoPassword when empty).
	DemoPassword string
	// IgnoredEnv names the variables that are set but not read (the document server's), comma-separated;
	// the server logs them once at start. A string keeps Config comparable.
	IgnoredEnv string
}

// ProxyHeaders is TrustedProxyHeaders as a list, blanks dropped.
func (c Config) ProxyHeaders() []string {
	var out []string
	for _, p := range strings.Split(c.TrustedProxyHeaders, ",") {
		if p = strings.TrimSpace(p); p != "" {
			out = append(out, p)
		}
	}
	return out
}

// Load reads the configuration through getenv (os.Getenv in production).
// Boolean variables accept the values understood by strconv.ParseBool; anything else is false.
func Load(getenv func(string) string) Config {
	return Config{
		Dev:                 envBool(getenv, "DRIFT_DEV"),
		RegistrationClosed:  envBoolDefault(getenv, "DRIFT_REGISTRATION_CLOSED", true),
		ServerName:          strings.TrimSpace(getenv("DRIFT_SERVER_NAME")),
		PublicURL:           strings.TrimRight(strings.TrimSpace(getenv("DRIFT_PUBLIC_URL")), "/"),
		SetupToken:          strings.TrimSpace(getenv("DRIFT_SETUP_TOKEN")),
		TrustedProxyHeaders: strings.TrimSpace(getenv("DRIFT_TRUSTED_PROXY_HEADERS")),
		Contact:             strings.TrimSpace(getenv("DRIFT_CONTACT")),
		AllowAdminUI:        envBool(getenv, "DRIFT_ALLOW_ADMIN_UI"),
		AdminEmail:          strings.TrimSpace(getenv("DRIFT_ADMIN_EMAIL")),
		AdminPassword:       getenv("DRIFT_ADMIN_PASSWORD"),
		ResetAdminPassword:  getenv("DRIFT_RESET_ADMIN_PASSWORD"),
		ResetAdminEmail:     strings.TrimSpace(getenv("DRIFT_RESET_ADMIN_EMAIL")),
		FrontendDir:         strings.TrimSpace(getenv("DRIFT_FRONTEND_DIR")),
		JobWorkers:          envInt(getenv, "DRIFT_JOB_WORKERS", 2),
		DefaultQuotaBytes:   envGigabytes(getenv, "DRIFT_DEFAULT_QUOTA_GB"),
		S3Redirect:          envBool(getenv, "DRIFT_S3_REDIRECT"),
		WebDAVRate:          envInt(getenv, "DRIFT_WEBDAV_RATE", 0),
		WebDAVLog:           envBool(getenv, "DRIFT_WEBDAV_LOG"),
		DocSnapshotIdle:     envDuration(getenv, "DRIFT_DOC_SNAPSHOT_IDLE"),
		Linked:              strings.TrimSpace(getenv("DRIFT_LINKED")),
		SuiteApps:           strings.TrimSpace(getenv("DRIFT_SUITE_APPS")),
		YardURL:             strings.TrimRight(strings.TrimSpace(getenv("DRIFT_YARD_URL")), "/"),
		SuiteSecret:         strings.TrimSpace(getenv("DRIFT_SUITE_SECRET")),
		Demo:                envBool(getenv, "DRIFT_DEMO"),
		DemoPassword:        getenv("DRIFT_DEMO_PASSWORD"),
		UnsplashAccessKey:   strings.TrimSpace(getenv("DRIFT_UNSPLASH_ACCESS_KEY")),
		PacksDir:            strings.TrimSpace(getenv("DRIFT_PACKS_DIR")),
		PacksURL:            strings.TrimRight(strings.TrimSpace(getenv("DRIFT_PACKS_URL")), "/"),
		CompassURL:          strings.TrimRight(strings.TrimSpace(getenv("DRIFT_COMPASS_URL")), "/"),
		CompassToken:        strings.TrimSpace(getenv("DRIFT_COMPASS_TOKEN")),
		IgnoredEnv:          ignoredEnv(getenv),
	}
}

// Managed reports whether Yard manages this Drift: both DRIFT_YARD_URL and DRIFT_SUITE_SECRET are set.
func (c Config) Managed() bool { return c.YardURL != "" && c.SuiteSecret != "" }

// removedEnv are variables of a document server (Euro-Office or ONLYOFFICE over WOPI), which Drift does not use: Office
// files open in the built-in editor. An install that passes them starts as usual; the server says once that they are ignored.
var removedEnv = []string{"DRIFT_OFFICE_URL", "DRIFT_OFFICE_PUBLIC_URL", "DRIFT_WOPI_HOST_URL", "DRIFT_OFFICE_SECRET",
	"DRIFT_OFFICE_MAX_MB", "DRIFT_OFFICE_ALLOWED_IPS", "DRIFT_OFFICE_SKIP_PROOF"}

// ignoredEnv lists the removed variables that are set, comma-separated.
func ignoredEnv(getenv func(string) string) string {
	var set []string
	for _, key := range removedEnv {
		if strings.TrimSpace(getenv(key)) != "" {
			set = append(set, key)
		}
	}
	return strings.Join(set, ",")
}

// envInt reads a positive integer, falling back to def for missing, malformed or non-positive values.
func envInt(getenv func(string) string, key string, def int) int {
	n, err := strconv.Atoi(strings.TrimSpace(getenv(key)))
	if err != nil || n < 1 {
		return def
	}
	return n
}

// envDuration reads a Go duration ("2s"); missing, malformed or non-positive values are 0.
func envDuration(getenv func(string) string, key string) time.Duration {
	d, err := time.ParseDuration(strings.TrimSpace(getenv(key)))
	if err != nil || d <= 0 {
		return 0
	}
	return d
}

func envBoolDefault(getenv func(string) string, key string, def bool) bool {
	v, err := strconv.ParseBool(strings.TrimSpace(getenv(key)))
	if err != nil {
		return def
	}
	return v
}

func envBool(getenv func(string) string, key string) bool {
	v, err := strconv.ParseBool(strings.TrimSpace(getenv(key)))
	return err == nil && v
}

// envGigabytes reads a size in gigabytes (1 GB = 2^30 bytes) as bytes; missing, malformed or non-positive values are 0.
func envGigabytes(getenv func(string) string, key string) int64 {
	gb, err := strconv.ParseFloat(strings.TrimSpace(getenv(key)), 64)
	if err != nil || gb <= 0 || gb > 1<<30 {
		return 0
	}
	return int64(gb * (1 << 30))
}

// Validate refuses a half-set or malformed Yard configuration, so a mistake never leaves the app standalone with
// password sign-in: DRIFT_SUITE_SECRET, when set, must be 64 hex characters, and DRIFT_YARD_URL needs it.
func (c Config) Validate() error {
	if c.SuiteSecret != "" && !suiteSecretPattern.MatchString(c.SuiteSecret) {
		return errors.New("DRIFT_SUITE_SECRET must be 64 hex characters (32 random bytes)")
	}
	if c.YardURL != "" && c.SuiteSecret == "" {
		return errors.New("DRIFT_YARD_URL is set but DRIFT_SUITE_SECRET is not: set both to be managed by Yard, or neither")
	}
	return nil
}
