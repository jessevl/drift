// @file reprocess.go
// @description The `media-reprocess` job: files uploaded before the embedded-thumbnail and tag readers existed, or whose analyze steps (perceptual hash, group keys) are older than the current versions (Office and OpenDocument previews, 3MF and EPUB covers, camera raws, audio covers and tags, EXIF camera facts) are queued for the thumbnail and extract jobs again, as is any picture whose thumbnail job failed for good, and so are files whose thumbnails an older thumbnail pipeline drew differently (`meta.tv` below thumbs.PipelineVersion: HEIF, AVIF and wide-gamut JPEGs, PNGs, WebPs and TIFFs), 200 files per run, each run queuing the next from the last id it saw.
// Used by: internal/server (registration and the one-time start).
//
// It only queues the jobs that already exist, which are idempotent, so running it twice or alongside new uploads changes
// nothing. Both queued jobs are low priority and run one at a time, which is the throttle; the batch size keeps the queue
// from filling with a whole library at once. Files that already have what the jobs would add are skipped.
package extract

import (
	"context"
	"encoding/json"
	"fmt"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/analyze"
	"drift/internal/jobs"
	"drift/internal/thumbs"
)

// ReprocessJobType is the job type name.
const ReprocessJobType = "media-reprocess"

// ReprocessBatch is how many files one run looks at.
const ReprocessBatch = 200

// RegisterReprocess adds the handler to the job manager (low priority, one at a time).
func (w *Worker) RegisterReprocess(m *jobs.Manager) {
	m.Register(ReprocessJobType, func(ctx context.Context, job jobs.Job) error { return w.Reprocess(ctx, m, job) },
		jobs.Options{Concurrency: 1, MaxAttempts: 3, Priority: -16})
}

// EnqueueReprocess queues the first run for a workspace.
func EnqueueReprocess(ctx context.Context, m *jobs.Manager, workspace string) error {
	_, err := m.EnqueueSpec(ctx, jobs.Spec{Type: ReprocessJobType, Workspace: workspace})
	return err
}

// needsThumbnail reports whether a file of this type would get thumbnails from the pipeline now and has none yet.
// A file this pipeline has already found it cannot draw (meta.noThumb holds its version) is left alone.
func needsThumbnail(mime, metaJSON, thumbsJSON string) bool {
	if thumbs.KindOf(mime) == thumbs.KindNone {
		return false
	}
	var meta struct {
		NoThumb int `json:"noThumb"`
	}
	_ = json.Unmarshal([]byte(metaJSON), &meta)
	if meta.NoThumb >= thumbs.PipelineVersion {
		return false
	}
	return thumbsJSON == "" || thumbsJSON == "{}" || thumbsJSON == "null"
}

// needsNewThumbnail reports whether the file has thumbnails from an older pipeline that would now look different
// (thumbs.RedoForVersion: HEIF, AVIF and wide-gamut JPEGs, PNGs, WebPs and TIFFs). A file's head is read only when
// its version is old and the answer depends on its profile.
func (w *Worker) needsNewThumbnail(mime, sha, metaJSON, thumbsJSON string) bool {
	if thumbsJSON == "" || thumbsJSON == "{}" || thumbsJSON == "null" {
		return false
	}
	var meta struct {
		TV int `json:"tv"`
	}
	_ = json.Unmarshal([]byte(metaJSON), &meta)
	redo, needsHead := thumbs.RedoForVersion(mime, meta.TV, nil)
	if !needsHead {
		return redo
	}
	head := w.readHeadN(sha, thumbs.RedoHeadBytes)
	if head == nil {
		return false
	}
	redo, _ = thumbs.RedoForVersion(mime, meta.TV, head)
	return redo
}

// needsExtraction reports whether the extract job would add what the file lacks: camera facts for an image, tags for audio.
func needsExtraction(mime, metaJSON string) bool {
	var meta map[string]json.RawMessage
	_ = json.Unmarshal([]byte(metaJSON), &meta)
	switch KindOf(mime) {
	case KindImage:
		_, has := meta["exif"]
		_, grouped := meta["gx"]
		return !has || !grouped
	case KindVideo:
		_, grouped := meta["gx"]
		return !grouped
	case KindAudio:
		_, has := meta["audio"]
		return !has
	}
	return false
}

// needsAnalysis reports whether the analyze job has a step to run on the file that its inputs (variant, extraction) allow.
func needsAnalysis(mime, metaJSON, thumbsJSON string) bool {
	var meta map[string]json.RawMessage
	_ = json.Unmarshal([]byte(metaJSON), &meta)
	var variants map[string]string
	_ = json.Unmarshal([]byte(thumbsJSON), &variants)
	_, hasS := variants["s"]
	return !analyze.Current(mime, meta, hasS)
}

// Reprocess handles one batch; job.Target is the last item id of the previous batch ("" at the start).
func (w *Worker) Reprocess(ctx context.Context, m *jobs.Manager, job jobs.Job) error {
	var rows []struct {
		ID     string `db:"id"`
		Mime   string `db:"mime"`
		SHA    string `db:"sha"`
		Thumbs string `db:"thumbs"`
		Meta   string `db:"meta"`
	}
	err := w.Store.App.DB().NewQuery(`SELECT i.id AS id, i.mime AS mime, b.sha256 AS sha,
			COALESCE(CAST(i.thumbs AS TEXT), '') AS thumbs, COALESCE(CAST(i.meta AS TEXT), '') AS meta
		FROM items i JOIN file_versions v ON v.id = i.currentVersion JOIN blobs b ON b.id = v.blob
		WHERE i.workspace = {:ws} AND i.type = 'file' AND i.deleted = '' AND i.id > {:after}
			AND (i.mime LIKE 'image/%' OR i.mime LIKE 'video/%' OR i.mime LIKE 'audio/%' OR i.mime LIKE 'application/vnd.%' OR i.mime IN ('application/epub+zip', 'application/pdf'))
		ORDER BY i.id LIMIT {:limit}`).
		Bind(dbx.Params{"ws": job.Workspace, "after": job.Target, "limit": ReprocessBatch}).All(&rows)
	if err != nil {
		return fmt.Errorf("select files to reprocess: %w", err)
	}
	queued := map[string]bool{}
	for _, r := range rows {
		if err := ctx.Err(); err != nil {
			return err
		}
		if r.SHA == "" {
			continue
		}
		if (needsThumbnail(r.Mime, r.Meta, r.Thumbs) || w.needsNewThumbnail(r.Mime, r.SHA, r.Meta, r.Thumbs)) && !queued["t"+r.SHA] {
			queued["t"+r.SHA] = true
			if err := thumbs.Enqueue(ctx, m, job.Workspace, r.SHA, r.Mime); err != nil {
				return fmt.Errorf("queue thumbnail of %s: %w", r.ID, err)
			}
		}
		if needsExtraction(r.Mime, r.Meta) && !queued["e"+r.SHA] {
			queued["e"+r.SHA] = true
			if err := Enqueue(ctx, m, job.Workspace, r.SHA, r.Mime); err != nil {
				return fmt.Errorf("queue extraction of %s: %w", r.ID, err)
			}
		}
		if needsAnalysis(r.Mime, r.Meta, r.Thumbs) && !queued["a"+r.SHA] {
			queued["a"+r.SHA] = true
			if err := analyze.Enqueue(ctx, m, job.Workspace, r.SHA, r.Mime); err != nil {
				return fmt.Errorf("queue analysis of %s: %w", r.ID, err)
			}
		}
	}
	if len(rows) == ReprocessBatch {
		_, err := m.EnqueueSpec(ctx, jobs.Spec{Type: ReprocessJobType, Workspace: job.Workspace, Target: rows[len(rows)-1].ID})
		return err
	}
	return nil
}
