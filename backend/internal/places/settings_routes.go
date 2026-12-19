// @file settings_routes.go
// @description GET/PUT /api/photos/settings: the server-wide Photos settings of Settings › Photos: the optional street-name service (tier 3) and the map's background. Anyone signed in reads the part the map needs; only the server owner reads the service address or changes anything.
// Used by: internal/server (RegisterRoutes), Settings › Photos, the map view.
package places

import (
	"drift/internal/accounts"
	"encoding/json"
	"net/http"

	"ganigeorgiev.com/pocketbase/pocketbase/apis"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"

	"drift/internal/jobs"
)

const basemapParam = "drift_map_basemap"

// Map background modes: OpenStreetMap's raster tiles (the default) or the bundled outline (no network).
const (
	BasemapOSM     = "osm"
	BasemapOutline = "outline"
)

// Basemap is the map background setting.
type Basemap struct {
	Mode string `json:"mode"`
}

// LoadBasemap reads the setting; the default, and what an unknown value reads as, is OpenStreetMap.
func LoadBasemap(app core.App) Basemap {
	var b Basemap
	_ = json.Unmarshal([]byte(Param(app, basemapParam)), &b)
	if b.Mode != BasemapOutline {
		b.Mode = BasemapOSM
	}
	return b
}

func (b Basemap) validate() (Basemap, error) {
	if b.Mode != BasemapOSM && b.Mode != BasemapOutline {
		return b, router.NewBadRequestError("mode must be osm or outline", nil)
	}
	return b, nil
}

// RegisterSettingsRoutes binds the settings endpoints.
func RegisterSettingsRoutes(r *router.Router[*core.RequestEvent]) {
	r.GET("/api/photos/settings", getSettings).Bind(apis.RequireAuth("users"))
	r.PUT("/api/photos/settings", putSettings).Bind(apis.RequireAuth("users"))
}

func settingsBody(e *core.RequestEvent) map[string]any {
	cfg := LoadServiceConfig(e.App)
	owner := accounts.IsAdmin(e.Auth)
	service := map[string]any{"enabled": cfg.Enabled()}
	if owner {
		service["url"], service["kind"] = cfg.URL, cfg.Kind
		var n int
		_ = e.App.DB().NewQuery("SELECT COUNT(*) FROM geo_cache").Row(&n)
		service["cachedCells"] = n
	}
	return map[string]any{"canManage": owner, "service": service, "basemap": LoadBasemap(e.App)}
}

func getSettings(e *core.RequestEvent) error {
	e.Response.Header().Set("Cache-Control", "no-store")
	return e.JSON(http.StatusOK, settingsBody(e))
}

func putSettings(e *core.RequestEvent) error {
	if !accounts.IsAdmin(e.Auth) {
		return router.NewForbiddenError("Only the server owner can change these settings", nil)
	}
	var in struct {
		Service *ServiceConfig `json:"service"`
		Basemap *Basemap       `json:"basemap"`
	}
	if err := e.BindBody(&in); err != nil {
		return router.NewBadRequestError("Invalid body", err)
	}
	if in.Basemap != nil {
		b, err := in.Basemap.validate()
		if err != nil {
			return err
		}
		raw, _ := json.Marshal(b)
		if err := SetParam(e.App, basemapParam, string(raw)); err != nil {
			return err
		}
	}
	if in.Service != nil {
		c, err := in.Service.Validate()
		if err != nil {
			return router.NewBadRequestError(err.Error(), nil)
		}
		prev := LoadServiceConfig(e.App)
		if _, err := SaveServiceConfig(e.App, c); err != nil {
			return err
		}
		if m := jobs.Get(e.App); m != nil && prev != c {
			// Refs gain (or lose) their cache cell, and the new service is asked for the cells it has not seen.
			if err := EnqueueRelabel(e.Request.Context(), e.App, m); err != nil {
				return err
			}
			if c.Enabled() {
				if err := EnqueueService(e.Request.Context(), m); err != nil {
					return err
				}
			}
		}
	}
	return e.JSON(http.StatusOK, settingsBody(e))
}
