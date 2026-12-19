// @file backfill.go
// @description The `media-screenshots` job: marks `meta.screenshot` on photos uploaded before the heuristic existed, 1,000 items per run, each run queuing the next from the last id it saw.
// Used by: internal/server (registration and the one-time start).
//
// It writes the same key the extraction job writes, so running it twice (or alongside extraction) changes nothing.
// Only items without the key are visited, which is also how a finished backfill is recognised.
package extract

import (
	"context"
	"encoding/json"
	"fmt"
	"io"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/blobs"
	"drift/internal/jobs"
)

// BackfillJobType is the job type name.
const BackfillJobType = "media-screenshots"

// BackfillBatch is how many items one run looks at.
const BackfillBatch = 1000

// RegisterBackfill adds the backfill handler to the job manager (low priority, one at a time).
func (w *Worker) RegisterBackfill(m *jobs.Manager) {
	m.Register(BackfillJobType, func(ctx context.Context, job jobs.Job) error { return w.Backfill(ctx, m, job) },
		jobs.Options{Concurrency: 1, MaxAttempts: 3, Priority: -15})
}

// EnqueueBackfill queues the first run for every workspace.
func EnqueueBackfill(ctx context.Context, m *jobs.Manager, workspace string) error {
	_, err := m.EnqueueSpec(ctx, jobs.Spec{Type: BackfillJobType, Workspace: workspace})
	return err
}

// Backfill handles one batch; job.Target is the last item id of the previous batch ("" at the start).
func (w *Worker) Backfill(ctx context.Context, m *jobs.Manager, job jobs.Job) error {
	var rows []struct {
		ID   string `db:"id"`
		Name string `db:"name"`
		Mime string `db:"mime"`
		SHA  string `db:"sha"`
	}
	err := w.Store.App.DB().NewQuery(`SELECT i.id AS id, i.name AS name, i.mime AS mime, COALESCE(b.sha256, '') AS sha
		FROM items i LEFT JOIN file_versions v ON v.id = i.currentVersion LEFT JOIN blobs b ON b.id = v.blob
		WHERE i.workspace = {:ws} AND i.type = 'file' AND i.mime LIKE 'image/%' AND i.id > {:after}
			AND json_extract(CASE WHEN json_valid(i.meta) THEN i.meta ELSE '{}' END, '$.screenshot') IS NULL
		ORDER BY i.id LIMIT {:limit}`).
		Bind(dbx.Params{"ws": job.Workspace, "after": job.Target, "limit": BackfillBatch}).All(&rows)
	if err != nil {
		return fmt.Errorf("select photos to backfill: %w", err)
	}
	for _, r := range rows {
		if err := ctx.Err(); err != nil {
			return err
		}
		var head []byte
		if !NameLooksLikeScreenshot(r.Name) && r.SHA != "" && r.Mime == "image/png" {
			head = w.readHead(r.SHA)
		}
		patch, _ := json.Marshal(map[string]any{"screenshot": IsScreenshot(r.Name, r.Mime, head)})
		// `updated` stays: marking is not an edit.
		if _, err := w.Store.App.DB().NewQuery(`UPDATE items SET meta = json_patch(CASE WHEN json_valid(meta) THEN meta ELSE '{}' END, {:patch}) WHERE id = {:id}`).
			Bind(dbx.Params{"patch": string(patch), "id": r.ID}).Execute(); err != nil {
			return fmt.Errorf("mark %s: %w", r.ID, err)
		}
	}
	if len(rows) == BackfillBatch {
		_, err := m.EnqueueSpec(ctx, jobs.Spec{Type: BackfillJobType, Workspace: job.Workspace, Target: rows[len(rows)-1].ID})
		return err
	}
	if w.WorkspaceChanged != nil && len(rows) > 0 {
		w.WorkspaceChanged(job.Workspace)
	}
	return nil
}

// readHead reads the start of a blob. An unreadable blob gives no head, which the heuristic reads as "no camera make";
// one damaged file must not fail the batch.
func (w *Worker) readHead(sha string) []byte { return w.readHeadN(sha, sniffBytes) }

// readHeadN reads up to n bytes from the start of a blob, nil when it cannot be read.
func (w *Worker) readHeadN(sha string, n int64) []byte {
	if !blobs.SHAPattern.MatchString(sha) {
		return nil
	}
	r, _, _, err := w.Store.Open(sha)
	if err != nil {
		return nil
	}
	defer r.Close()
	head, _ := io.ReadAll(io.LimitReader(r, n))
	return head
}
