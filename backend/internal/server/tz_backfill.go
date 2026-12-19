// @file tz_backfill.go
// @description Starts the one-time `media-tz` backfill so photos uploaded before migration 040a get their UTC offset.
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

const tzBackfillMarker = "drift_media_tz_v1"

func startTZBackfill(app core.App, manager *jobs.Manager) {
	var queued int
	if err := app.DB().NewQuery("SELECT COUNT(*) FROM _params WHERE id = {:id}").Bind(dbx.Params{"id": tzBackfillMarker}).Row(&queued); err != nil || queued > 0 {
		return
	}
	var ids []string
	if err := app.DB().NewQuery("SELECT id FROM workspaces").Column(&ids); err != nil {
		log.Printf("[extract] time-zone backfill: %v", err)
		return
	}
	for _, id := range ids {
		if err := extract.EnqueueTZBackfill(context.Background(), manager, id); err != nil {
			log.Printf("[extract] time-zone backfill for %s: %v", id, err)
			return
		}
	}
	_, _ = app.DB().NewQuery("INSERT OR REPLACE INTO _params (id, value, created, updated) VALUES ({:id}, 'true', datetime('now'), datetime('now'))").
		Bind(dbx.Params{"id": tzBackfillMarker}).Execute()
}
