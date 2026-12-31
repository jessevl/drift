// @file job.go
// @description The `thumbnail` job: reads a blob from storage, generates variants and a ThumbHash, stores the variants, updates the owning items.
// Used by: internal/server (registration and the enqueue after uploads).
package thumbs

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/blobs"
	"drift/internal/jobs"
)

// JobType is the job type name.
const JobType = "thumbnail"

// maxAttempts is how often the thumbnail job is tried (see Register).
const maxAttempts = 3

// errNoHolder means no item has the blob as its current version (yet): retried, and skipped on the last attempt.
var errNoHolder = errors.New("no file holds the blob yet")

// Worker runs thumbnail jobs.
type Worker struct {
	Store *blobs.Store
	Gen   *Generator
	// Changed is called with the blob hash after items received thumbnails, so cached listings of their folders are
	// revalidated (thumbnails change listed fields without touching `updated`). May be nil.
	Changed func(sha string)
	// Analyze is called with the blob after its variants were stored, so the analyze job (which reads the small variant) can run. May be nil.
	Analyze func(workspace, sha, mime string)
}

// Register adds the thumbnail handler to the job manager. Thumbnails are lower priority than interactive work and
// run one at a time: they are CPU heavy.
func (w *Worker) Register(m *jobs.Manager) {
	m.Register(JobType, w.Handle, jobs.Options{Concurrency: 1, MaxAttempts: maxAttempts, Priority: -10})
}

// Enqueue queues a thumbnail job for a blob unless its type has none.
func Enqueue(ctx context.Context, m *jobs.Manager, workspace, sha, mime string) error {
	if KindOf(mime) == KindNone {
		return nil
	}
	_, err := m.EnqueueSpec(ctx, jobs.Spec{Type: JobType, Target: sha, Workspace: workspace})
	return err
}

// Handle generates the thumbnails of the blob named by job.Target.
func (w *Worker) Handle(ctx context.Context, job jobs.Job) error {
	sha := job.Target
	if !blobs.SHAPattern.MatchString(sha) {
		return fmt.Errorf("invalid blob hash %q", sha)
	}

	var blob struct {
		Size int64  `db:"size"`
		Mime string `db:"mime"`
	}
	if err := w.Store.App.DB().NewQuery("SELECT size, mime FROM blobs WHERE sha256 = {:sha} ORDER BY size DESC LIMIT 1").
		Bind(dbx.Params{"sha": sha}).One(&blob); err != nil {
		return nil // the blob was collected before its turn: nothing to do
	}
	if blob.Size == 0 {
		return errors.New("the blob has not been uploaded yet") // retried with backoff
	}

	tmpDir := filepath.Join(w.Store.App.DataDir(), "tmp")
	if err := os.MkdirAll(tmpDir, 0o755); err != nil {
		return err
	}
	src, err := w.download(ctx, sha, tmpDir)
	if err != nil {
		return err
	}
	defer os.Remove(src)

	res, err := w.Gen.Generate(ctx, src, blob.Mime, tmpDir)
	if errors.Is(err, ErrUnsupported) {
		return w.markUndrawable(sha)
	}
	if err != nil {
		return err
	}
	defer os.RemoveAll(res.WorkingDir)

	if err := w.upload(ctx, sha, res); err != nil {
		return err
	}
	if err := w.updateItems(sha, res); err != nil {
		if errors.Is(err, errNoHolder) {
			// The blob may have been collected while this ran: its variants, written since, would stay behind.
			if err := w.Store.Sweep(ctx, sha); err != nil {
				return err
			}
		}
		if errors.Is(err, errNoHolder) && job.Attempt >= maxAttempts {
			return nil // the item was deleted before its turn: nothing holds the blob
		}
		return err
	}
	if w.Analyze != nil {
		w.Analyze(job.Workspace, sha, blob.Mime)
	}
	return nil
}

// download copies the blob out of storage so the tools can read a real file.
func (w *Worker) download(ctx context.Context, sha, tmpDir string) (string, error) {
	fs, err := w.Store.App.NewFilesystem()
	if err != nil {
		return "", err
	}
	defer fs.Close()
	fs.SetContext(ctx)
	r, err := fs.GetReader(blobs.Key(sha))
	if err != nil {
		return "", fmt.Errorf("read blob: %w", err)
	}
	defer r.Close()

	f, err := os.CreateTemp(tmpDir, "thumb-src-*")
	if err != nil {
		return "", err
	}
	if _, err := io.Copy(f, r); err != nil {
		f.Close()
		os.Remove(f.Name())
		return "", err
	}
	return f.Name(), f.Close()
}

// upload stores the variants at their derived keys.
func (w *Worker) upload(ctx context.Context, sha string, res *Result) error {
	fs, err := w.Store.App.NewFilesystem()
	if err != nil {
		return err
	}
	defer fs.Close()
	fs.SetContext(ctx)
	for name, path := range res.Variants {
		f, err := os.Open(path)
		if err != nil {
			return err
		}
		wr, err := fs.NewWriter(blobs.VariantKey(sha, name), nil)
		if err == nil {
			_, err = io.Copy(wr, f)
			if cerr := wr.Close(); err == nil {
				err = cerr
			}
		}
		f.Close()
		if err != nil {
			return fmt.Errorf("store variant %s: %w", name, err)
		}
	}
	return nil
}

// markUndrawable records on the items of the blob that this pipeline cannot draw it, so a repair does not try again
// until the pipeline changes.
func (w *Worker) markUndrawable(sha string) error {
	_, err := w.Store.App.DB().NewQuery(`UPDATE items SET meta = json_patch(CASE WHEN json_valid(meta) THEN meta ELSE '{}' END, {:mark})
		WHERE currentVersion IN (SELECT v.id FROM file_versions v JOIN blobs b ON b.id = v.blob WHERE b.sha256 = {:sha})`).
		Bind(dbx.Params{"mark": fmt.Sprintf(`{"noThumb":%d}`, PipelineVersion), "sha": sha}).Execute()
	if err != nil {
		return fmt.Errorf("mark %s as undrawable: %w", sha, err)
	}
	return nil
}

// updateItems records the variants on every item whose current version is this blob. `thumbs` maps each size to the
// hash to request with ?v=<size> (the source blob's own hash: variants live next to it). `updated` is left alone so
// a thumbnail does not reorder lists sorted by modification time.
func (w *Worker) updateItems(sha string, res *Result) error {
	thumbs := map[string]string{}
	for name := range res.Variants {
		thumbs[name] = sha
	}
	encoded, _ := json.Marshal(thumbs)
	versions := `SELECT v.%s FROM file_versions v JOIN blobs b ON b.id = v.blob WHERE b.sha256 = {:sha}`
	// The size joins `meta` as a patch, so the extraction job's keys (pages, duration) survive.
	dims, _ := json.Marshal(map[string]any{"width": res.Width, "height": res.Height, "tv": PipelineVersion, "noThumb": nil})
	res2, err := w.Store.App.DB().NewQuery(`UPDATE items SET thumbs = {:thumbs}, thumbHash = {:hash},
		meta = json_patch(CASE WHEN json_valid(meta) THEN meta ELSE '{}' END, {:dims})
		WHERE id IN (` + fmt.Sprintf(versions, "item") + `) AND currentVersion IN (` + fmt.Sprintf(versions, "id") + `)`).
		Bind(dbx.Params{"thumbs": string(encoded), "hash": base64.StdEncoding.EncodeToString(res.ThumbHash), "dims": string(dims), "sha": sha}).Execute()
	if err != nil {
		return err
	}
	// A job can run in the moments between the blob arriving and its file item being created. Nothing to attach the
	// thumbnails to yet is an error, so the job is retried with backoff instead of the file staying without them.
	if n, _ := res2.RowsAffected(); n == 0 {
		return errNoHolder
	}
	if w.Changed != nil {
		w.Changed(sha)
	}
	return nil
}
