// @file backfill_words.go
// @description The `media-words` job: gives photos and videos extracted before the search words existed their words (place, camera, month and year in `docText`), 1,000 items per run, each run queuing the next from the last id it saw. Extraction and "set location" write the words themselves from then on.
// Used by: internal/server (registration and the one-time start).
//
// Only media with an empty `docText` are visited, so the job is resumable and running it twice changes nothing.
package extract

import (
	"context"
	"fmt"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/jobs"
	"drift/internal/mediawords"
)

// WordsBackfillJobType is the job type name.
const WordsBackfillJobType = "media-words"

// RegisterWordsBackfill adds the handler to the job manager (lowest priority, one at a time).
func (w *Worker) RegisterWordsBackfill(m *jobs.Manager) {
	m.Register(WordsBackfillJobType, func(ctx context.Context, job jobs.Job) error { return w.BackfillWords(ctx, m, job) },
		jobs.Options{Concurrency: 1, MaxAttempts: 3, Priority: -17})
}

// EnqueueWordsBackfill queues the first run for a workspace.
func EnqueueWordsBackfill(ctx context.Context, m *jobs.Manager, workspace string) error {
	_, err := m.EnqueueSpec(ctx, jobs.Spec{Type: WordsBackfillJobType, Workspace: workspace})
	return err
}

// BackfillWords handles one batch; job.Target is the last item id of the previous batch ("" at the start).
func (w *Worker) BackfillWords(ctx context.Context, m *jobs.Manager, job jobs.Job) error {
	var rows []struct {
		ID      string `db:"id"`
		Meta    string `db:"meta"`
		TakenAt string `db:"takenAt"`
	}
	err := w.Store.App.DB().NewQuery(`SELECT id, meta, takenAt FROM items
		WHERE workspace = {:ws} AND type = 'file' AND (mime LIKE 'image/%' OR mime LIKE 'video/%') AND docText = '' AND id > {:after}
		ORDER BY id LIMIT {:limit}`).
		Bind(dbx.Params{"ws": job.Workspace, "after": job.Target, "limit": BackfillBatch}).All(&rows)
	if err != nil {
		return fmt.Errorf("select photos for the words backfill: %w", err)
	}
	for _, r := range rows {
		if err := ctx.Err(); err != nil {
			return err
		}
		words := mediawords.Words(r.Meta, r.TakenAt)
		if words == "" {
			continue
		}
		// `updated` stays: indexing words is not an edit.
		if _, err := w.Store.App.DB().NewQuery(`UPDATE items SET docText = {:words} WHERE id = {:id} AND docText = ''`).
			Bind(dbx.Params{"words": words, "id": r.ID}).Execute(); err != nil {
			return fmt.Errorf("store the words of %s: %w", r.ID, err)
		}
	}
	if len(rows) == BackfillBatch {
		_, err := m.EnqueueSpec(ctx, jobs.Spec{Type: WordsBackfillJobType, Workspace: job.Workspace, Target: rows[len(rows)-1].ID})
		return err
	}
	return nil
}

// refreshWords rewrites the words of one photo or video after extraction changed its meta or capture time.
func (w *Worker) refreshWords(id string) {
	var row struct {
		Meta    string `db:"meta"`
		TakenAt string `db:"takenAt"`
	}
	if err := w.Store.App.DB().NewQuery(`SELECT meta, takenAt FROM items WHERE id = {:id} AND (mime LIKE 'image/%' OR mime LIKE 'video/%')`).
		Bind(dbx.Params{"id": id}).One(&row); err != nil {
		return
	}
	_, _ = w.Store.App.DB().NewQuery(`UPDATE items SET docText = {:words} WHERE id = {:id}`).
		Bind(dbx.Params{"words": mediawords.Words(row.Meta, row.TakenAt), "id": id}).Execute()
}
