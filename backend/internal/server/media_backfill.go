// @file media_backfill.go
// @description Starts the one-time backfills: `media-screenshots` (photos uploaded before the screenshot heuristic existed get marked) and `media-reprocess` (files uploaded before embedded thumbnails, EXIF facts and audio tags existed get them, and thumbnails from an older pipeline are redone).
// Used by: server.go (on serve).
//
// A marker row in PocketBase's `_params` table records that the backfill was queued; the job chain itself is durable
// (each batch queues the next), so a restart in the middle resumes it.
package server

import (
	"context"
	"log"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/extract"
	"drift/internal/jobs"
)

const (
	screenshotBackfillMarker = "drift_media_screenshots_v1"
	reprocessMarker          = "drift_media_reprocess_v4" // v2: the analyze steps and the group keys; v3: HEIF, AVIF and wide-gamut JPEG thumbnails (thumbs.PipelineVersion 2); v4: pictures and PDFs without any
)

// startReprocess queues the one-time `media-reprocess` run: files uploaded before embedded thumbnails and tags existed.
func startReprocess(app core.App, manager *jobs.Manager) {
	var queued int
	if err := app.DB().NewQuery("SELECT COUNT(*) FROM _params WHERE id = {:id}").Bind(dbx.Params{"id": reprocessMarker}).Row(&queued); err != nil || queued > 0 {
		return
	}
	var ids []string
	if err := app.DB().NewQuery("SELECT id FROM workspaces").Column(&ids); err != nil {
		log.Printf("[extract] reprocess: %v", err)
		return
	}
	for _, id := range ids {
		if err := extract.EnqueueReprocess(context.Background(), manager, id); err != nil {
			log.Printf("[extract] reprocess for %s: %v", id, err)
			return
		}
	}
	_, _ = app.DB().NewQuery("INSERT OR REPLACE INTO _params (id, value, created, updated) VALUES ({:id}, 'true', datetime('now'), datetime('now'))").
		Bind(dbx.Params{"id": reprocessMarker}).Execute()
}

func startScreenshotBackfill(app core.App, manager *jobs.Manager) {
	var queued int
	if err := app.DB().NewQuery("SELECT COUNT(*) FROM _params WHERE id = {:id}").Bind(dbx.Params{"id": screenshotBackfillMarker}).Row(&queued); err != nil || queued > 0 {
		return
	}
	var ids []string
	if err := app.DB().NewQuery("SELECT id FROM workspaces").Column(&ids); err != nil {
		log.Printf("[extract] screenshot backfill: %v", err)
		return
	}
	for _, id := range ids {
		if err := extract.EnqueueBackfill(context.Background(), manager, id); err != nil {
			log.Printf("[extract] screenshot backfill for %s: %v", id, err)
			return
		}
	}
	_, _ = app.DB().NewQuery("INSERT OR REPLACE INTO _params (id, value, created, updated) VALUES ({:id}, 'true', datetime('now'), datetime('now'))").
		Bind(dbx.Params{"id": screenshotBackfillMarker}).Execute()
}
