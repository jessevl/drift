// @file backfill_gps.go
// @description The `media-gps` job: reads the GPS position (and place ref) of photos and videos that have no `meta.geo` yet, 1,000 items per run, each run queuing the next from the last id it saw.
// Used by: internal/server (registration and the one-time start).
//
// Extraction marks every image and video it has read with `meta.geo` = 1, which is also how this job recognises what is
// left: only items without the key are visited, so it is resumable and running it twice changes nothing.
package extract

import (
	"context"
	"encoding/json"
	"fmt"
	"io"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/blobs"
	"drift/internal/jobs"
	"drift/internal/places"
)

// GPSBackfillJobType is the job type name.
const GPSBackfillJobType = "media-gps"

// RegisterGPSBackfill adds the handler to the job manager (lowest priority, one at a time).
func (w *Worker) RegisterGPSBackfill(m *jobs.Manager) {
	m.Register(GPSBackfillJobType, func(ctx context.Context, job jobs.Job) error { return w.BackfillGPS(ctx, m, job) },
		jobs.Options{Concurrency: 1, MaxAttempts: 3, Priority: -16})
}

// EnqueueGPSBackfill queues the first run for a workspace.
func EnqueueGPSBackfill(ctx context.Context, m *jobs.Manager, workspace string) error {
	_, err := m.EnqueueSpec(ctx, jobs.Spec{Type: GPSBackfillJobType, Workspace: workspace})
	return err
}

// BackfillGPS handles one batch; job.Target is the last item id of the previous batch ("" at the start).
func (w *Worker) BackfillGPS(ctx context.Context, m *jobs.Manager, job jobs.Job) error {
	var rows []struct {
		ID   string `db:"id"`
		Mime string `db:"mime"`
		SHA  string `db:"sha"`
	}
	err := w.Store.App.DB().NewQuery(`SELECT i.id AS id, i.mime AS mime, COALESCE(b.sha256, '') AS sha
		FROM items i LEFT JOIN file_versions v ON v.id = i.currentVersion LEFT JOIN blobs b ON b.id = v.blob
		WHERE i.workspace = {:ws} AND i.type = 'file' AND (i.mime LIKE 'image/%' OR i.mime LIKE 'video/%') AND i.id > {:after}
			AND json_extract(CASE WHEN json_valid(i.meta) THEN i.meta ELSE '{}' END, '$.geo') IS NULL
		ORDER BY i.id LIMIT {:limit}`).
		Bind(dbx.Params{"ws": job.Workspace, "after": job.Target, "limit": BackfillBatch}).All(&rows)
	if err != nil {
		return fmt.Errorf("select photos for the gps backfill: %w", err)
	}
	for _, r := range rows {
		if err := ctx.Err(); err != nil {
			return err
		}
		pos, ok := w.readPosition(r.SHA, r.Mime)
		patch := map[string]any{"geo": 1, "place": nil}
		lat, lon := 0.0, 0.0
		if ok {
			lat, lon = pos.Lat, pos.Lon
			if ref, found := places.Locate(lat, lon); found {
				patch["place"] = ref
			}
		}
		b, _ := json.Marshal(patch)
		// `updated` stays: reading a position is not an edit.
		if _, err := w.Store.App.DB().NewQuery(`UPDATE items SET lat = {:lat}, lon = {:lon},
			meta = json_patch(json_remove(CASE WHEN json_valid(meta) THEN meta ELSE '{}' END, '$.place'), {:patch}) WHERE id = {:id}`).
			Bind(dbx.Params{"lat": lat, "lon": lon, "patch": string(b), "id": r.ID}).Execute(); err != nil {
			return fmt.Errorf("store the position of %s: %w", r.ID, err)
		}
	}
	if len(rows) == BackfillBatch {
		_, err := m.EnqueueSpec(ctx, jobs.Spec{Type: GPSBackfillJobType, Workspace: job.Workspace, Target: rows[len(rows)-1].ID})
		return err
	}
	if w.WorkspaceChanged != nil && len(rows) > 0 {
		w.WorkspaceChanged(job.Workspace)
	}
	return nil
}

// readPosition reads the head of a blob; an unreadable one has no position (one damaged file must not fail the batch).
func (w *Worker) readPosition(sha, mime string) (Position, bool) {
	if !blobs.SHAPattern.MatchString(sha) {
		return Position{}, false
	}
	if KindOf(mime) == KindVideo {
		r, _, err := w.Store.OpenSeeker(sha)
		if err != nil {
			return Position{}, false
		}
		defer r.Close()
		return VideoPosition(r)
	}
	r, _, _, err := w.Store.Open(sha)
	if err != nil {
		return Position{}, false
	}
	defer r.Close()
	head, _ := io.ReadAll(io.LimitReader(r, sniffBytes))
	return ImagePosition(head)
}
