// @file backfill_dates.go
// @description The `media-dates` job: gives photos and videos that sit on the day they were uploaded the date their metadata or their name carries, 1,000 items per run, each run queuing the next from the last id it saw.
// Used by: internal/server (registration and the one-time start); internal/uploads shares UndatedSQL.
//
// Only items whose date is still the upload time are looked at, so a date from anywhere else is never touched and a
// second run finds only what has no date to find.
package extract

import (
	"context"
	"fmt"
	"io"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/blobs"
	"drift/internal/jobs"
)

// DatesBackfillJobType is the job type name.
const DatesBackfillJobType = "media-dates"

// UndatedSQL is the condition of an item whose capture date is only the time it was uploaded: both are written in one
// save, moments apart, and a date with a known offset came from the file.
const UndatedSQL = `takenOffset IS NULL AND takenAt != '' AND ABS(julianday(takenAt) - julianday(created)) * 86400 < 10`

// RegisterDatesBackfill adds the handler to the job manager (lowest priority, one at a time).
func (w *Worker) RegisterDatesBackfill(m *jobs.Manager) {
	m.Register(DatesBackfillJobType, func(ctx context.Context, job jobs.Job) error { return w.BackfillDates(ctx, m, job) },
		jobs.Options{Concurrency: 1, MaxAttempts: 3, Priority: -17})
}

// EnqueueDatesBackfill queues the first run for a workspace.
func EnqueueDatesBackfill(ctx context.Context, m *jobs.Manager, workspace string) error {
	_, err := m.EnqueueSpec(ctx, jobs.Spec{Type: DatesBackfillJobType, Workspace: workspace})
	return err
}

// BackfillDates handles one batch; job.Target is the last item id of the previous batch ("" at the start).
func (w *Worker) BackfillDates(ctx context.Context, m *jobs.Manager, job jobs.Job) error {
	var rows []struct {
		ID   string `db:"id"`
		Name string `db:"name"`
		Mime string `db:"mime"`
		SHA  string `db:"sha"`
	}
	err := w.Store.App.DB().NewQuery(`SELECT i.id AS id, i.name AS name, i.mime AS mime, COALESCE(b.sha256, '') AS sha
		FROM (SELECT id, name, mime, currentVersion FROM items
			WHERE workspace = {:ws} AND type = 'file' AND (mime LIKE 'image/%' OR mime LIKE 'video/%') AND id > {:after} AND ` + UndatedSQL + `
			ORDER BY id LIMIT {:limit}) i
		LEFT JOIN file_versions v ON v.id = i.currentVersion LEFT JOIN blobs b ON b.id = v.blob ORDER BY i.id`).
		Bind(dbx.Params{"ws": job.Workspace, "after": job.Target, "limit": BackfillBatch}).All(&rows)
	if err != nil {
		return fmt.Errorf("select photos without a date: %w", err)
	}
	changed := false
	for _, r := range rows {
		if err := ctx.Err(); err != nil {
			return err
		}
		taken := w.fileTaken(r.SHA, r.Mime)
		if taken.At.IsZero() {
			taken.At = dateFromName(r.Name, time.Time{})
		}
		if taken.At.IsZero() {
			continue
		}
		var offset any // NULL: unknown
		if taken.HasOffset {
			offset = taken.Offset
		}
		// `updated` stays: learning a date is not an edit.
		if _, err := w.Store.App.DB().NewQuery(`UPDATE items SET takenAt = {:at}, takenOffset = {:offset} WHERE id = {:id} AND ` + UndatedSQL).
			Bind(dbx.Params{"at": taken.At.UTC().Format(takenLayout), "offset": offset, "id": r.ID}).Execute(); err != nil {
			return fmt.Errorf("store the date of %s: %w", r.ID, err)
		}
		w.refreshWords(r.ID)
		if w.Changed != nil && r.SHA != "" {
			w.Changed(r.SHA)
		}
		changed = true
	}
	if changed && w.WorkspaceChanged != nil {
		w.WorkspaceChanged(job.Workspace)
	}
	if len(rows) == BackfillBatch {
		_, err := m.EnqueueSpec(ctx, jobs.Spec{Type: DatesBackfillJobType, Workspace: job.Workspace, Target: rows[len(rows)-1].ID})
		return err
	}
	return nil
}

// fileTaken reads the capture time inside a photo or video; an unreadable file has none (one damaged file must not
// fail the batch).
func (w *Worker) fileTaken(sha, mime string) Taken {
	if KindOf(mime) == KindImage {
		return ImageTaken(w.readHead(sha))
	}
	if !blobs.SHAPattern.MatchString(sha) {
		return Taken{}
	}
	r, _, err := w.Store.OpenSeeker(sha)
	if err != nil {
		return Taken{}
	}
	defer r.Close()
	if t, ok := VideoTaken(r); ok {
		return t
	}
	if _, err := r.Seek(0, io.SeekStart); err != nil {
		return Taken{}
	}
	info, _ := ParseMP4(r)
	return Taken{At: info.Created}
}
