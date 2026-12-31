// @file dates_backfill.go
// @description Starts the one-time `media-dates` backfill, so photos that sit on their upload day move to the date their metadata or name carries.
// Used by: server.go (on serve). Same marker scheme as media_backfill.go: queued once, the job chain itself is durable.
package server

import (
	"context"
	"log"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/extract"
	"drift/internal/jobs"
)

const datesBackfillMarker = "drift_media_dates_v1"

func startDatesBackfill(app core.App, manager *jobs.Manager) {
	var queued int
	if err := app.DB().NewQuery("SELECT COUNT(*) FROM _params WHERE id = {:id}").Bind(dbx.Params{"id": datesBackfillMarker}).Row(&queued); err != nil || queued > 0 {
		return
	}
	var ids []string
	if err := app.DB().NewQuery("SELECT id FROM workspaces").Column(&ids); err != nil {
		log.Printf("[extract] dates backfill: %v", err)
		return
	}
	for _, id := range ids {
		if err := extract.EnqueueDatesBackfill(context.Background(), manager, id); err != nil {
			log.Printf("[extract] dates backfill for %s: %v", id, err)
			return
		}
	}
	_, _ = app.DB().NewQuery("INSERT OR REPLACE INTO _params (id, value, created, updated) VALUES ({:id}, 'true', datetime('now'), datetime('now'))").
		Bind(dbx.Params{"id": datesBackfillMarker}).Execute()
}
