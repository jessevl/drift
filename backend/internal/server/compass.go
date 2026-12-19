// @file compass.go
// @description Wires Compass, the suite's AI companion service, into the server: the service (address from DRIFT_COMPASS_URL / DRIFT_COMPASS_TOKEN or Settings › Compass), its background job and night run, its endpoints, the wake-ups after edits (a page or a name that changed is read again once it rests), the search copies dropped after a trash, restore or purge, and the capabilities read at start.
// Used by: photos.go (registerCompass, before People, which finds faces through it), server.go (startCompass), routes.go.
package server

import (
	"context"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"

	"drift/internal/blobs"
	"drift/internal/compass"
	"drift/internal/config"
	"drift/internal/items"
	"drift/internal/jobs"
)

// registerCompass creates the service and registers its job, schedule and hooks. Call before the job manager starts.
func registerCompass(app core.App, cfg config.Config, manager *jobs.Manager, store *blobs.Store) *compass.Service {
	ai := compass.New(app, manager, store, cfg.CompassURL, cfg.CompassToken)
	ai.RegisterJobs(manager)
	ai.Schedule()
	wake := func(e *core.RecordEvent) error {
		ai.Wake(e.Record.GetString("workspace"))
		return e.Next()
	}
	app.OnRecordAfterCreateSuccess("items").BindFunc(wake)
	app.OnRecordAfterUpdateSuccess("items").BindFunc(wake)
	// The Photos timeline adds the photos a recent picture search found to its word matches.
	items.PictureMatches = ai.PictureMatches
	// Trashed, restored and purged items leave or rejoin search by meaning and by picture at once.
	items.SearchStale = ai.StaleWorkspace
	return ai
}

// startCompass reads the settings and the capabilities once the server serves.
func startCompass(app core.App) {
	if ai := compass.Get(app); ai != nil {
		ai.Start(context.Background())
	}
}

// registerCompassRoutes binds the AI endpoints.
func registerCompassRoutes(r *router.Router[*core.RequestEvent], app core.App) {
	if ai := compass.Get(app); ai != nil {
		ai.RegisterRoutes(r)
	}
}
