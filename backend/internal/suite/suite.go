// @file suite.go
// @description The suite apps installed next to Drift, for the rail's app switcher: DRIFT_SUITE_APPS ("Name=https://address" pairs, comma-separated, written by Yard) parsed and served at GET /api/suite/apps to signed-in people.
// Used by: internal/server (RegisterRoutes). Contract in docs/api/suite.md.
package suite

import (
	"net/http"
	"net/url"
	"strings"

	"ganigeorgiev.com/pocketbase/pocketbase/apis"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"
)

// App is one installed suite app. ID is the lowercased name.
type App struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	URL  string `json:"url"`
}

// Parse reads "Name=https://address" pairs separated by commas. Malformed pairs, empty names and addresses that are
// not http(s) with a host are skipped; the address is kept as written.
func Parse(raw string) []App {
	apps := []App{}
	for _, pair := range strings.Split(raw, ",") {
		name, address, ok := strings.Cut(pair, "=")
		name, address = strings.TrimSpace(name), strings.TrimSpace(address)
		if !ok || name == "" {
			continue
		}
		u, err := url.Parse(address)
		if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
			continue
		}
		apps = append(apps, App{ID: strings.ToLower(name), Name: name, URL: address})
	}
	return apps
}

// RegisterRoutes binds GET /api/suite/apps for signed-in users (raw is DRIFT_SUITE_APPS) and the account routes of
// the suite contract (m is nil when standalone, and then they answer as if absent).
func RegisterRoutes(r *router.Router[*core.RequestEvent], raw string, m *Managed) {
	apps := Parse(raw)
	r.GET("/api/suite/apps", func(e *core.RequestEvent) error {
		return e.JSON(http.StatusOK, map[string]any{"apps": apps})
	}).Bind(apis.RequireAuth("users"))
	registerAccountRoutes(r, m)
}
