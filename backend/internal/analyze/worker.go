// @file worker.go
// @description The `analyze` job: reads what the thumbnail job made (the small WebP variant, never the original) and fills in what later features need. Its steps are versioned in `meta.av`, so raising a version queues a backfill through media-reprocess. Steps: `phash` (the perceptual hash for Similar photos), `group` (pairs live photos and bursts by the key extract stored) and `faces` (People, through the Faces hook). The faces step keeps its own versions in the `face_scans` table rather than `meta.av`: it runs only in workspaces with People on, inside their Pause and night window, and turning People off must forget every scan; internal/faces' scan job catches up on photos the step skipped.
// Used by: internal/server (registration; queued after thumbnails and after extraction) and internal/extract (the backfill).
//
// The job is keyed by blob hash, like thumbnail and extract. It is idempotent: a step whose version is current is
// skipped, a step whose input is not there yet (no variant, no extraction) does nothing and the job that produces the
// input queues this one again.
package analyze

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"github.com/gen2brain/webp"

	"drift/internal/blobs"
	"drift/internal/jobs"
	"drift/internal/mediagroup"
)

// JobType is the job type name.
const JobType = "analyze"

// Step names and their current versions, as written in `meta.av`.
const (
	StepPHash = "phash"
	StepGroup = "group"
)

// Versions are the current step versions. Raising one makes media-reprocess queue the job again for older photos.
var Versions = map[string]int{StepPHash: 1, StepGroup: 1}

// Worker runs analyze jobs.
type Worker struct {
	Store *blobs.Store
	// Changed is called with the blob hash after items changed listed fields. May be nil.
	Changed func(sha string)
	// WorkspaceChanged is called after a group changed what the timeline shows (cached summaries must be rebuilt). May be nil.
	WorkspaceChanged func(workspace string)
	// Faces is the faces step for one photo (internal/faces Service.Step), which checks People's settings itself. May be nil.
	Faces func(ctx context.Context, workspace, item string) error
}

// Register adds the handler. It decodes a small file, so it is cheap, but it is background work: low priority, one at a time.
func (w *Worker) Register(m *jobs.Manager) {
	m.Register(JobType, w.Handle, jobs.Options{Concurrency: 1, MaxAttempts: 3, Priority: -12})
}

// Enqueue queues an analyze job for a blob (images, and videos once the browser made their poster).
func Enqueue(ctx context.Context, m *jobs.Manager, workspace, sha, mime string) error {
	mime = strings.ToLower(mime)
	if !strings.HasPrefix(mime, "image/") && !strings.HasPrefix(mime, "video/") {
		return nil
	}
	_, err := m.EnqueueSpec(ctx, jobs.Spec{Type: JobType, Target: sha, Workspace: workspace})
	return err
}

// Current reports whether a photo's `meta.av` has every step at its current version (the backfill skips it). A step
// that cannot run yet (no thumbnail, not extracted) counts as current, because its producer queues the job.
func Current(mime string, meta map[string]json.RawMessage, hasVariant bool) bool {
	var av map[string]int
	_ = json.Unmarshal(meta["av"], &av)
	if (strings.HasPrefix(mime, "image/") || strings.HasPrefix(mime, "video/")) && hasVariant && av[StepPHash] < Versions[StepPHash] {
		return false
	}
	if _, extracted := meta["gx"]; extracted && av[StepGroup] < Versions[StepGroup] {
		_, grouped := meta["group"]
		return !grouped // only files with a key have anything to do
	}
	return true
}

type target struct {
	ID      string `db:"id"`
	Version string `db:"currentVersion"`
	Mime    string `db:"mime"`
	Meta    string `db:"meta"`
	Thumbs  string `db:"thumbs"`
	WS      string `db:"workspace"`
}

// Handle analyzes the blob named by job.Target.
func (w *Worker) Handle(ctx context.Context, job jobs.Job) error {
	sha := job.Target
	if !blobs.SHAPattern.MatchString(sha) {
		return fmt.Errorf("invalid blob hash %q", sha)
	}
	var items []target
	err := w.Store.App.DB().NewQuery(`SELECT i.id AS id, i.currentVersion AS currentVersion, i.mime AS mime, COALESCE(CAST(i.meta AS TEXT), '') AS meta, COALESCE(CAST(i.thumbs AS TEXT), '') AS thumbs, i.workspace AS workspace
		FROM blobs b JOIN file_versions v ON v.blob = b.id JOIN items i ON i.id = v.item AND i.currentVersion = v.id
		WHERE b.sha256 = {:sha} AND i.type = 'file' AND i.deleted = ''`).Bind(dbx.Params{"sha": sha}).All(&items)
	if err != nil {
		return err
	}
	if len(items) == 0 {
		return nil // collected, trashed or replaced before its turn
	}
	var hash *Hash
	isImage := strings.HasPrefix(items[0].Mime, "image/")
	if isImage && needs(items, StepPHash) {
		hash, err = w.readHash(ctx, blobs.VariantKey(sha, "s"))
		if err != nil {
			return err
		}
	}
	for _, it := range items {
		if hash != nil {
			if err := w.storeHash(it, *hash); err != nil {
				return err
			}
		} else if !isImage && strings.HasPrefix(it.Mime, "video/") && needs([]target{it}, StepPHash) {
			if err := w.posterStep(ctx, it); err != nil {
				return err
			}
		}
		if err := w.groupStep(it); err != nil {
			return err
		}
		if w.Faces != nil && strings.HasPrefix(it.Mime, "image/") {
			if err := w.Faces(ctx, it.WS, it.ID); err != nil {
				return fmt.Errorf("faces of %s: %w", it.ID, err)
			}
		}
	}
	if w.Changed != nil {
		w.Changed(sha)
	}
	return nil
}

// needs reports whether any item still lacks the step at its current version.
func needs(items []target, step string) bool {
	for _, it := range items {
		var meta struct {
			AV map[string]int `json:"av"`
		}
		_ = json.Unmarshal([]byte(it.Meta), &meta)
		if meta.AV[step] < Versions[step] {
			return true
		}
	}
	return false
}

// posterStep hashes a video's poster frame. The browser makes the poster once per video (PUT /api/items/{id}/thumbnail)
// and the server stores its small variant next to the poster's own hash, which `thumbs.s` names; the video itself is
// never decoded here. Without a poster the step waits: the thumbnail route queues this job when one arrives.
func (w *Worker) posterStep(ctx context.Context, it target) error {
	var sizes map[string]string
	_ = json.Unmarshal([]byte(it.Thumbs), &sizes)
	poster := sizes["s"]
	if !blobs.SHAPattern.MatchString(poster) {
		return nil
	}
	h, err := w.readHash(ctx, blobs.VariantKey(poster, "s"))
	if err != nil || h == nil {
		return err
	}
	return w.storeHash(it, *h)
}

// readHash hashes a stored small variant. A missing variant is not an error: the job that makes it queues this one.
func (w *Worker) readHash(ctx context.Context, key string) (*Hash, error) {
	fs, err := w.Store.App.NewFilesystem()
	if err != nil {
		return nil, err
	}
	defer fs.Close()
	fs.SetContext(ctx)
	r, err := fs.GetReader(key)
	if err != nil {
		return nil, nil
	}
	defer r.Close()
	img, err := webp.Decode(r)
	if err != nil {
		return nil, fmt.Errorf("decode the variant %s: %w", key, err)
	}
	h := Compute(img)
	return &h, nil
}

// storeHash writes the hash and its bands in one transaction; the version guard keeps a slow job from writing the hash of an older upload.
func (w *Worker) storeHash(it target, h Hash) error {
	return w.Store.App.RunInTransaction(func(tx core.App) error {
		res, err := tx.DB().NewQuery(`UPDATE items SET phash = {:h}, meta = json_patch(CASE WHEN json_valid(meta) THEN meta ELSE '{}' END, {:av})
			WHERE id = {:id} AND currentVersion = {:version}`).
			Bind(dbx.Params{"h": int64(h), "av": avPatch(StepPHash), "id": it.ID, "version": it.Version}).Execute()
		if err != nil {
			return fmt.Errorf("store hash of %s: %w", it.ID, err)
		}
		if n, _ := res.RowsAffected(); n == 0 {
			return nil
		}
		if _, err := tx.DB().NewQuery("DELETE FROM media_phash WHERE item = {:id}").Bind(dbx.Params{"id": it.ID}).Execute(); err != nil {
			return err
		}
		for band := 0; band < Bands; band++ {
			if _, err := tx.DB().NewQuery("INSERT INTO media_phash (workspace, band, value, item) VALUES ({:ws}, {:band}, {:value}, {:id})").
				Bind(dbx.Params{"ws": it.WS, "band": band, "value": h.Band(band), "id": it.ID}).Execute(); err != nil {
				return fmt.Errorf("store hash bands of %s: %w", it.ID, err)
			}
		}
		return nil
	})
}

func avPatch(step string) string {
	b, _ := json.Marshal(map[string]any{"av": map[string]int{step: Versions[step]}})
	return string(b)
}

// groupStep pairs the item with its live photo or burst, using the key extract stored. Files extract has not read yet
// are left for the extract job, which queues this one when it is done.
func (w *Worker) groupStep(it target) error {
	var meta map[string]json.RawMessage
	_ = json.Unmarshal([]byte(it.Meta), &meta)
	if _, extracted := meta["gx"]; !extracted {
		return nil
	}
	// Meta may be older than the row (extract finished after this job read it), so Sync reads the row itself.
	changed, err := mediagroup.Sync(w.Store.App, it.ID)
	if err != nil {
		if errors.Is(err, context.Canceled) {
			return err
		}
		return fmt.Errorf("group %s: %w", it.ID, err)
	}
	if _, err := w.Store.App.DB().NewQuery("UPDATE items SET meta = json_patch(CASE WHEN json_valid(meta) THEN meta ELSE '{}' END, {:av}) WHERE id = {:id}").
		Bind(dbx.Params{"av": avPatch(StepGroup), "id": it.ID}).Execute(); err != nil {
		return err
	}
	if changed && w.WorkspaceChanged != nil {
		w.WorkspaceChanged(it.WS)
	}
	return nil
}
