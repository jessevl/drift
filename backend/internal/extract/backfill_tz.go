// @file backfill_tz.go
// @description The `media-tz` job: learns the UTC offset of photos and videos extracted before migration 040a (header bytes only, like media-gps), 1,000 items per run, each run queuing the next from the last id it saw.
// Used by: internal/server (registration and the one-time start).
//
// Extraction marks every image and video it has read with `meta.tz` = 1, which is also how this job recognises what is
// left, so it is resumable and running it twice changes nothing. A photo whose offset is found gets `takenOffset` and, when
// the offset was derived (so `takenAt` was a wall clock labelled UTC), the true UTC instant in `takenAt`. The local time
// `takenLocal` is generated, and the month counters move by the deltas of their triggers: -1 on the old month, +1 on the new.
package extract

import (
	"context"
	"fmt"
	"io"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/blobs"
	"drift/internal/jobs"
)

// TZBackfillJobType is the job type name.
const TZBackfillJobType = "media-tz"

// RegisterTZBackfill adds the handler to the job manager (lowest priority, one at a time).
func (w *Worker) RegisterTZBackfill(m *jobs.Manager) {
	m.Register(TZBackfillJobType, func(ctx context.Context, job jobs.Job) error { return w.BackfillTZ(ctx, m, job) },
		jobs.Options{Concurrency: 1, MaxAttempts: 3, Priority: -17})
}

// EnqueueTZBackfill queues the first run for a workspace.
func EnqueueTZBackfill(ctx context.Context, m *jobs.Manager, workspace string) error {
	_, err := m.EnqueueSpec(ctx, jobs.Spec{Type: TZBackfillJobType, Workspace: workspace})
	return err
}

// BackfillTZ handles one batch; job.Target is the last item id of the previous batch ("" at the start).
func (w *Worker) BackfillTZ(ctx context.Context, m *jobs.Manager, job jobs.Job) error {
	var rows []struct {
		ID   string `db:"id"`
		Mime string `db:"mime"`
		SHA  string `db:"sha"`
	}
	err := w.Store.App.DB().NewQuery(`SELECT i.id AS id, i.mime AS mime, COALESCE(b.sha256, '') AS sha
		FROM items i LEFT JOIN file_versions v ON v.id = i.currentVersion LEFT JOIN blobs b ON b.id = v.blob
		WHERE i.workspace = {:ws} AND i.type = 'file' AND (i.mime LIKE 'image/%' OR i.mime LIKE 'video/%') AND i.id > {:after}
			AND json_extract(CASE WHEN json_valid(i.meta) THEN i.meta ELSE '{}' END, '$.tz') IS NULL
		ORDER BY i.id LIMIT {:limit}`).
		Bind(dbx.Params{"ws": job.Workspace, "after": job.Target, "limit": BackfillBatch}).All(&rows)
	if err != nil {
		return fmt.Errorf("select photos for the time-zone backfill: %w", err)
	}
	for _, r := range rows {
		if err := ctx.Err(); err != nil {
			return err
		}
		taken := w.readTaken(r.SHA, r.Mime)
		// `updated` stays: learning an offset is not an edit. Without an offset only the marker is written.
		var err error
		if taken.HasOffset {
			_, err = w.Store.App.DB().NewQuery(`UPDATE items SET takenAt = {:at}, takenOffset = {:offset},
				meta = json_patch(CASE WHEN json_valid(meta) THEN meta ELSE '{}' END, '{"tz":1}') WHERE id = {:id}`).
				Bind(dbx.Params{"at": taken.At.UTC().Format("2006-01-02 15:04:05.000Z"), "offset": taken.Offset, "id": r.ID}).Execute()
		} else {
			_, err = w.Store.App.DB().NewQuery(`UPDATE items SET meta = json_patch(CASE WHEN json_valid(meta) THEN meta ELSE '{}' END, '{"tz":1}') WHERE id = {:id}`).
				Bind(dbx.Params{"id": r.ID}).Execute()
		}
		if err != nil {
			return fmt.Errorf("store the offset of %s: %w", r.ID, err)
		}
	}
	if len(rows) == BackfillBatch {
		_, err := m.EnqueueSpec(ctx, jobs.Spec{Type: TZBackfillJobType, Workspace: job.Workspace, Target: rows[len(rows)-1].ID})
		return err
	}
	if w.WorkspaceChanged != nil && len(rows) > 0 {
		w.WorkspaceChanged(job.Workspace)
	}
	return nil
}

// readTaken reads the head of a blob; an unreadable one has no offset (one damaged file must not fail the batch).
func (w *Worker) readTaken(sha, mime string) Taken {
	if !blobs.SHAPattern.MatchString(sha) {
		return Taken{}
	}
	if KindOf(mime) == KindVideo {
		r, _, err := w.Store.OpenSeeker(sha)
		if err != nil {
			return Taken{}
		}
		defer r.Close()
		t, _ := VideoTaken(r)
		return t
	}
	r, _, _, err := w.Store.Open(sha)
	if err != nil {
		return Taken{}
	}
	defer r.Close()
	head, _ := io.ReadAll(io.LimitReader(r, sniffBytes))
	return ImageTaken(head)
}
