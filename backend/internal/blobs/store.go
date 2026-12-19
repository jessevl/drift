// @file store.go
// @description Content-addressed blob store: streaming ingest with deduplication, reference counts, quotas, and cleanup.
// Used by: inline asset upload, assets, thumbnails, and file uploads.
//
// Bytes live once per hash in PocketBase's configured storage (local disk or S3) under blobs/<sha[0:2]>/<sha>.
// Each workspace has its own `blobs` row per hash, which carries the quota and the reference count.
package blobs

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/filesystem/blob"
)

// SweepJob is the job type that deletes the stored bytes of a hash nobody references any more.
const SweepJob = "gc"

// GCGrace is how long an unreferenced blob row survives before garbage collection removes it.
const GCGrace = 24 * time.Hour

// SHAPattern matches a lower-case hex SHA-256.
var SHAPattern = regexp.MustCompile(`^[0-9a-f]{64}$`)

// Key is the storage key of the bytes of a blob.
func Key(sha string) string { return "blobs/" + sha[:2] + "/" + sha }

// VariantStrip names the sprite of evenly spaced frames the browser renders for a video (internal/items/thumbnail_strip.go):
// one WebP stored beside the video's blob and served with ?v=strip.
const VariantStrip = "strip"

// VariantStripJPEG is the same sprite as a JPEG, for browsers that cannot encode WebP (Safari). ?v=strip serves
// whichever of the two exists.
const VariantStripJPEG = "strip-jpg"

// VariantKey is the storage key of a derived image variant (s, m or l) of a blob. Variants are not blobs of their
// own: they live next to the source's hash and disappear with it.
func VariantKey(sha, variant string) string {
	ext := ".webp"
	if variant == VariantStripJPEG {
		ext = ".jpg"
	}
	return "thumbs/" + sha[:2] + "/" + sha + "/" + variant + ext
}

func variantPrefix(sha string) string { return "thumbs/" + sha[:2] + "/" + sha + "/" }

// Blob is a workspace's row for a hash.
type Blob struct {
	ID         string `db:"id" json:"-"`
	Workspace  string `db:"workspace" json:"-"`
	SHA256     string `db:"sha256" json:"sha"`
	Size       int64  `db:"size" json:"size"`
	Mime       string `db:"mime" json:"mime"`
	StorageKey string `db:"storageKey" json:"-"`
	RefCount   int64  `db:"refCount" json:"-"`
}

const blobColumns = "id, workspace, sha256, size, mime, storageKey, refCount"

// Store reads and writes blobs for one app.
type Store struct {
	App core.App
	// Now is the clock (tests replace it).
	Now func() time.Time
	// MaxUpload caps inline uploads through the HTTP endpoint (default MaxInlineUpload).
	MaxUpload int64
	// S3Redirect makes item downloads redirect to a pre-signed URL when the app stores files on S3 (DRIFT_S3_REDIRECT=1).
	S3Redirect bool
	// AfterIngest runs after an upload completed a blob row (new, or a placeholder that received its bytes).
	// Failures are logged by the caller of Ingest, never returned to the uploader.
	AfterIngest func(ctx context.Context, b *Blob)
}

// NewStore returns a store for the app.
func NewStore(app core.App) *Store {
	return &Store{App: app, Now: time.Now, MaxUpload: MaxInlineUpload}
}

func (s *Store) stamp() string { return s.Now().UTC().Format("2006-01-02 15:04:05.000Z") }

// tempDir is where uploads are staged before they move into storage.
func (s *Store) tempDir() (string, error) {
	dir := filepath.Join(s.App.DataDir(), "tmp")
	return dir, os.MkdirAll(dir, 0o755)
}

// ctxReader fails reads once the context is done, so a cancelled request stops the copy.
type ctxReader struct {
	ctx context.Context
	r   io.Reader
}

func (c ctxReader) Read(p []byte) (int, error) {
	if err := c.ctx.Err(); err != nil {
		return 0, err
	}
	return c.r.Read(p)
}

// sniffWriter keeps the first 512 bytes written to it, which is what content sniffing needs.
type sniffWriter struct{ head []byte }

func (w *sniffWriter) Write(p []byte) (int, error) {
	if room := 512 - len(w.head); room > 0 {
		w.head = append(w.head, p[:min(room, len(p))]...)
	}
	return len(p), nil
}

// Ingest stores the stream and returns the workspace's blob row for it.
//
// The stream is written to a temporary file while its SHA-256 is computed, so memory use does not depend on the size.
// If the hash is already in storage nothing is written again. The workspace's row is created with refCount 0 (callers
// add references with AdjustRef), and workspaces.storageUsed grows only when the workspace did not have the hash before.
// An empty mime is replaced by a sniffed type.
func (s *Store) Ingest(ctx context.Context, workspace string, r io.Reader, mime string) (*Blob, error) {
	return s.ingest(ctx, workspace, r, mime, "", -1)
}

// ErrHashMismatch is returned by IngestVerified when the bytes do not hash to the expected value; nothing is kept.
var ErrHashMismatch = errors.New("blobs: the bytes do not match the expected hash")

// ErrOverLimit is returned by IngestVerified when the stream is longer than the limit given; nothing is kept.
var ErrOverLimit = errors.New("blobs: the stream is longer than the limit")

// IngestVerified is Ingest for bytes that arrive with a claimed hash (restores from a backup): the SHA-256 is computed
// while the stream is staged, and the bytes are kept only when it equals want (ErrHashMismatch otherwise, before
// anything reaches storage or the database). maxBytes >= 0 stops a longer stream with ErrOverLimit (quota); -1 means no limit.
func (s *Store) IngestVerified(ctx context.Context, workspace string, r io.Reader, mime, want string, maxBytes int64) (*Blob, error) {
	if !SHAPattern.MatchString(want) {
		return nil, fmt.Errorf("blobs: invalid hash %q", want)
	}
	return s.ingest(ctx, workspace, r, mime, want, maxBytes)
}

func (s *Store) ingest(ctx context.Context, workspace string, r io.Reader, mime, want string, maxBytes int64) (*Blob, error) {
	dir, err := s.tempDir()
	if err != nil {
		return nil, fmt.Errorf("blob staging directory: %w", err)
	}
	tmp, err := os.CreateTemp(dir, "ingest-*")
	if err != nil {
		return nil, fmt.Errorf("create staging file: %w", err)
	}
	defer func() {
		tmp.Close()
		os.Remove(tmp.Name())
	}()

	src := ctxReader{ctx, r}
	var in io.Reader = src
	if maxBytes >= 0 {
		in = io.LimitReader(src, maxBytes+1)
	}
	hasher, sniff := sha256.New(), &sniffWriter{}
	size, err := io.Copy(io.MultiWriter(tmp, hasher, sniff), in)
	if err != nil {
		return nil, fmt.Errorf("receive upload: %w", err)
	}
	if maxBytes >= 0 && size > maxBytes {
		return nil, ErrOverLimit
	}
	sha := hex.EncodeToString(hasher.Sum(nil))
	if want != "" && sha != want {
		return nil, ErrHashMismatch
	}
	if mime == "" {
		mime = http.DetectContentType(sniff.head)
	}

	if err := s.store(ctx, sha, tmp); err != nil {
		return nil, err
	}
	return s.complete(workspace, sha, size, mime)
}

// Adopt creates the workspace's row for bytes that storage already holds under the hash (another workspace of this
// Drift stored them, or this one did and its row is a placeholder). It returns an error when storage has no such bytes.
// Callers check the quota first: a new row adds the size to the workspace's storageUsed.
func (s *Store) Adopt(ctx context.Context, workspace, sha, mime string) (*Blob, error) {
	size, err := s.StoredSize(sha)
	if err != nil {
		return nil, err
	}
	return s.complete(workspace, sha, size, mime)
}

// StoredSize is the size of the stored bytes of a hash, or an error when storage does not hold them.
func (s *Store) StoredSize(sha string) (int64, error) {
	if !SHAPattern.MatchString(sha) {
		return 0, fmt.Errorf("blobs: invalid hash %q", sha)
	}
	fs, err := s.App.NewFilesystem()
	if err != nil {
		return 0, err
	}
	defer fs.Close()
	attrs, err := fs.Attributes(Key(sha))
	if err != nil {
		return 0, fmt.Errorf("blobs: stat %s: %w", sha, err)
	}
	return attrs.Size, nil
}

// WorkspaceHolds reports whether the workspace has a completed row for the hash (its bytes counted in storageUsed).
func (s *Store) WorkspaceHolds(workspace, sha string) (bool, error) {
	var n int
	err := s.App.DB().NewQuery("SELECT COUNT(*) FROM blobs WHERE workspace = {:ws} AND sha256 = {:sha} AND size > 0").
		Bind(dbx.Params{"ws": workspace, "sha": sha}).Row(&n)
	return n > 0, err
}

// store moves the staged bytes into storage unless the hash is already there.
func (s *Store) store(ctx context.Context, sha string, staged *os.File) error {
	fs, err := s.App.NewFilesystem()
	if err != nil {
		return fmt.Errorf("open storage: %w", err)
	}
	defer fs.Close()
	fs.SetContext(ctx)

	if exists, err := fs.Exists(Key(sha)); err != nil {
		return fmt.Errorf("check storage: %w", err)
	} else if exists {
		return nil
	}
	if _, err := staged.Seek(0, io.SeekStart); err != nil {
		return err
	}
	w, err := fs.NewWriter(Key(sha), nil)
	if err != nil {
		return fmt.Errorf("open storage writer: %w", err)
	}
	if _, err := io.Copy(w, staged); err != nil {
		w.Close()
		return fmt.Errorf("write blob: %w", err)
	}
	if err := w.Close(); err != nil {
		return fmt.Errorf("finish blob: %w", err)
	}
	return nil
}

// complete creates or completes the workspace's row for the hash.
func (s *Store) complete(workspace, sha string, size int64, mime string) (*Blob, error) {
	var out *Blob
	var filled bool
	err := s.App.RunInTransaction(func(tx core.App) error {
		var b Blob
		err := tx.DB().NewQuery("SELECT " + blobColumns + " FROM blobs WHERE workspace = {:ws} AND sha256 = {:sha}").
			Bind(dbx.Params{"ws": workspace, "sha": sha}).One(&b)
		switch {
		case errors.Is(err, sql.ErrNoRows):
			b = Blob{ID: core.GenerateDefaultRandomId(), Workspace: workspace, SHA256: sha, Size: size, Mime: mime, StorageKey: Key(sha)}
			if _, err := tx.DB().NewQuery(`INSERT INTO blobs (id, created, updated, workspace, sha256, size, mime, storageKey, refCount)
				VALUES ({:id}, {:now}, {:now}, {:ws}, {:sha}, {:size}, {:mime}, {:key}, 0)`).
				Bind(dbx.Params{"id": b.ID, "now": s.stamp(), "ws": workspace, "sha": sha, "size": size, "mime": mime, "key": b.StorageKey}).Execute(); err != nil {
				return err
			}
			filled = true
			if err := addStorageUsed(tx, workspace, size); err != nil {
				return err
			}
		case err != nil:
			return err
		case b.Size == 0 && size > 0: // a placeholder created by a document that referenced the hash before the upload
			b.Size, b.Mime = size, mime
			if _, err := tx.DB().NewQuery("UPDATE blobs SET size = {:size}, mime = {:mime}, updated = {:now} WHERE id = {:id}").
				Bind(dbx.Params{"size": size, "mime": mime, "now": s.stamp(), "id": b.ID}).Execute(); err != nil {
				return err
			}
			filled = true
			if err := addStorageUsed(tx, workspace, size); err != nil {
				return err
			}
		default: // known blob: touching it restarts the garbage-collection grace period of an unreferenced one
			if _, err := tx.DB().NewQuery("UPDATE blobs SET updated = {:now} WHERE id = {:id}").Bind(dbx.Params{"now": s.stamp(), "id": b.ID}).Execute(); err != nil {
				return err
			}
		}
		out = &b
		return nil
	})
	if err != nil {
		return nil, fmt.Errorf("record blob %s: %w", sha, err)
	}
	if filled && s.AfterIngest != nil {
		s.AfterIngest(context.Background(), out)
	}
	return out, nil
}

func addStorageUsed(tx core.App, workspace string, delta int64) error {
	_, err := tx.DB().NewQuery("UPDATE workspaces SET storageUsed = MAX(storageUsed + {:d}, 0) WHERE id = {:ws}").
		Bind(dbx.Params{"d": delta, "ws": workspace}).Execute()
	return err
}

// EnsureRow returns the workspace's blob row for a hash, creating an empty placeholder when the bytes have not
// arrived yet. Documents reference assets by hash before the (possibly offline) client uploads them; the upload
// later fills the placeholder in.
func EnsureRow(tx core.App, workspace, sha string, now time.Time) (string, error) {
	var id string
	err := tx.DB().NewQuery("SELECT id FROM blobs WHERE workspace = {:ws} AND sha256 = {:sha}").Bind(dbx.Params{"ws": workspace, "sha": sha}).Row(&id)
	if err == nil {
		return id, nil
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return "", err
	}
	id = core.GenerateDefaultRandomId()
	stamp := now.UTC().Format("2006-01-02 15:04:05.000Z")
	_, err = tx.DB().NewQuery(`INSERT INTO blobs (id, created, updated, workspace, sha256, size, mime, storageKey, refCount)
		VALUES ({:id}, {:now}, {:now}, {:ws}, {:sha}, 0, '', {:key}, 0)`).
		Bind(dbx.Params{"id": id, "now": stamp, "ws": workspace, "sha": sha, "key": Key(sha)}).Execute()
	return id, err
}

// AdjustRef changes a blob's reference count. When it reaches zero the row's timestamp is reset, which starts the
// 24-hour garbage-collection grace period.
func AdjustRef(tx core.App, blobID string, delta int64, now time.Time) error {
	stamp := now.UTC().Format("2006-01-02 15:04:05.000Z")
	_, err := tx.DB().NewQuery(`UPDATE blobs SET refCount = MAX(refCount + {:d}, 0),
		updated = CASE WHEN refCount + {:d} <= 0 THEN {:now} ELSE updated END WHERE id = {:id}`).
		Bind(dbx.Params{"d": delta, "now": stamp, "id": blobID}).Execute()
	return err
}

// ReleaseForItems removes the references that item_assets, file_versions, doc_versions and doc_version_assets rows of the matching items hold on
// blobs. Call it before deleting those rows. cond selects items (it is used as "SELECT id FROM items WHERE <cond>").
func ReleaseForItems(tx core.App, cond string, params dbx.Params, now time.Time) error {
	sub := "SELECT id FROM items WHERE " + cond
	var counts []struct {
		Blob string `db:"blob"`
		N    int64  `db:"n"`
	}
	err := tx.DB().NewQuery(`SELECT blob, COUNT(*) AS n FROM (
			SELECT blob FROM item_assets WHERE item IN (` + sub + `)
			UNION ALL SELECT blob FROM file_versions WHERE item IN (` + sub + `)
			UNION ALL SELECT blob FROM doc_versions WHERE item IN (` + sub + `)
			UNION ALL SELECT blob FROM doc_version_assets WHERE version IN (SELECT id FROM doc_versions WHERE item IN (` + sub + `))
		) GROUP BY blob`).Bind(params).All(&counts)
	if err != nil {
		return err
	}
	for _, c := range counts {
		if err := AdjustRef(tx, c.Blob, -c.N, now); err != nil {
			return err
		}
	}
	return nil
}

// CollectGarbage deletes blob rows that have had no references since before cutoff and removes their stored bytes
// when no other workspace uses the hash. It returns the number of rows removed.
func (s *Store) CollectGarbage(ctx context.Context, cutoff string) (int, error) {
	var rows []Blob
	if err := s.App.DB().NewQuery("SELECT " + blobColumns + " FROM blobs WHERE refCount = 0 AND updated < {:cutoff}").
		Bind(dbx.Params{"cutoff": cutoff}).All(&rows); err != nil {
		return 0, err
	}
	shas := map[string]bool{}
	removed := 0
	for _, b := range rows {
		err := s.App.RunInTransaction(func(tx core.App) error {
			res, err := tx.DB().NewQuery("DELETE FROM blobs WHERE id = {:id} AND refCount = 0").Bind(dbx.Params{"id": b.ID}).Execute()
			if err != nil {
				return err
			}
			if n, _ := res.RowsAffected(); n == 0 {
				return nil // referenced again since the scan
			}
			removed++
			shas[b.SHA256] = true
			return addStorageUsed(tx, b.Workspace, -b.Size)
		})
		if err != nil {
			return removed, err
		}
	}
	for sha := range shas {
		if err := s.Sweep(ctx, sha); err != nil {
			return removed, err
		}
	}
	return removed, nil
}

// Sweep deletes the stored bytes and variants of a hash when no workspace has a row for it any more.
func (s *Store) Sweep(ctx context.Context, sha string) error {
	var n int
	if err := s.App.DB().NewQuery("SELECT COUNT(*) FROM blobs WHERE sha256 = {:sha}").Bind(dbx.Params{"sha": sha}).Row(&n); err != nil {
		return err
	}
	if n > 0 {
		return nil
	}
	fs, err := s.App.NewFilesystem()
	if err != nil {
		return err
	}
	defer fs.Close()
	fs.SetContext(ctx)
	if err := fs.Delete(Key(sha)); err != nil && !isNotFound(err) {
		return fmt.Errorf("delete blob %s: %w", sha, err)
	}
	for _, e := range fs.DeletePrefix(variantPrefix(sha)) {
		if !isNotFound(e) {
			return fmt.Errorf("delete variants of %s: %w", sha, e)
		}
	}
	return nil
}

// DropWorkspace deletes all blob rows of a workspace and queues a sweep for each hash. It runs inside the
// workspace deletion transaction, so the sweeps are queued only if the deletion commits.
func DropWorkspace(tx core.App, workspace string, enqueue func(sha string) error) error {
	var shas []string
	if err := tx.DB().NewQuery("SELECT sha256 FROM blobs WHERE workspace = {:ws}").Bind(dbx.Params{"ws": workspace}).Column(&shas); err != nil {
		return err
	}
	if _, err := tx.DB().NewQuery("DELETE FROM blobs WHERE workspace = {:ws}").Bind(dbx.Params{"ws": workspace}).Execute(); err != nil {
		return err
	}
	for _, sha := range shas {
		if err := enqueue(sha); err != nil {
			return err
		}
	}
	return nil
}

// Open returns the stored bytes of a blob with its size and type, for packages and exports
// (it satisfies the AssetSource of internal/types/pkg). Access control is the caller's job.
func (s *Store) Open(sha string) (io.ReadCloser, int64, string, error) {
	if !SHAPattern.MatchString(sha) {
		return nil, 0, "", fmt.Errorf("blobs: invalid hash %q", sha)
	}
	var b struct {
		Size int64  `db:"size"`
		Mime string `db:"mime"`
	}
	if err := s.App.DB().NewQuery("SELECT size, mime FROM blobs WHERE sha256 = {:sha} LIMIT 1").Bind(dbx.Params{"sha": sha}).One(&b); err != nil {
		return nil, 0, "", fmt.Errorf("blobs: open %s: %w", sha, err)
	}
	fs, err := s.App.NewFilesystem()
	if err != nil {
		return nil, 0, "", err
	}
	r, err := fs.GetReader(Key(sha))
	if err != nil {
		fs.Close()
		return nil, 0, "", fmt.Errorf("blobs: open %s: %w", sha, err)
	}
	return &closeBoth{ReadCloser: r, fs: fs}, b.Size, b.Mime, nil
}

// OpenSeeker returns the stored bytes of a blob as a seekable reader with its size, so a WebDAV GET can answer
// Range requests. Access control is the caller's job.
func (s *Store) OpenSeeker(sha string) (io.ReadSeekCloser, int64, error) {
	if !SHAPattern.MatchString(sha) {
		return nil, 0, fmt.Errorf("blobs: invalid hash %q", sha)
	}
	fs, err := s.App.NewFilesystem()
	if err != nil {
		return nil, 0, err
	}
	r, err := fs.GetReader(Key(sha))
	if err != nil {
		fs.Close()
		return nil, 0, fmt.Errorf("blobs: open %s: %w", sha, err)
	}
	return &seekCloser{Reader: r, fs: fs}, r.Size(), nil
}

// seekCloser closes the storage handle together with the reader.
type seekCloser struct {
	*blob.Reader
	fs interface{ Close() error }
}

func (c *seekCloser) Close() error {
	err := c.Reader.Close()
	if cerr := c.fs.Close(); err == nil {
		err = cerr
	}
	return err
}

// Has reports whether the bytes of the hash are in storage (a placeholder row has none).
func (s *Store) Has(sha string) (bool, error) {
	if !SHAPattern.MatchString(sha) {
		return false, nil
	}
	return s.exists(Key(sha))
}

// closeBoth closes the reader and the filesystem it came from.
type closeBoth struct {
	io.ReadCloser
	fs interface{ Close() error }
}

func (c *closeBoth) Close() error {
	err := c.ReadCloser.Close()
	if ferr := c.fs.Close(); err == nil {
		err = ferr
	}
	return err
}
