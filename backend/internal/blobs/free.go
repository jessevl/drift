// @file free.go
// @description Removes what nobody references any more: garbage collection (after a day, or within minutes for what a person deleted for good), the sweep of stored bytes, and the lock that keeps a sweep and an upload of the same content apart.
// Used by: the daily collection, the free and sweep jobs, permanent deletion in internal/items, workspace deletion.
package blobs

import (
	"context"
	"errors"
	"fmt"
	"sync"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

// SweepJob is the job type that deletes the stored bytes of a hash nobody references any more.
const SweepJob = "gc"

// FreeJob is the job type that frees the space of what was deleted for good. Its target is FreeNow, or FreeLater for
// the run that follows for bytes on hold: a pending job blocks another with the same target, and a run that waits
// must not delay the next deletion.
const (
	FreeJob   = "blob-free"
	FreeNow   = "now"
	FreeLater = "later"
)

// GCGrace is how long an unreferenced blob row survives before garbage collection removes it.
const GCGrace = 24 * time.Hour

// FreeHold is how long after an upload its bytes stay even when the last item that uses them is deleted for good: an
// upload of the same content may be between storing its bytes and creating its item.
const FreeHold = 5 * time.Minute

// freeBatch is how many blobs one free job removes before it queues the next, so other jobs get their turn.
const freeBatch = 500

// ErrGone is returned by Claim when the blob was collected before it got its reference.
var ErrGone = errors.New("blobs: the stored content is gone")

func dbStamp(t time.Time) string { return t.UTC().Format("2006-01-02 15:04:05.000Z") }

// When says how soon the bytes that a deletion leaves without references may go.
type When int

const (
	// AfterGrace keeps them for GCGrace.
	AfterGrace When = iota
	// Soon lets the next collection take them (FreeHold after their upload at the earliest). The caller queues a FreeJob.
	Soon
)

// release takes n references from a blob. A row that reaches zero gets the time its grace period counts from; Soon
// puts that time so far back that the period is over.
func release(tx core.App, blobID string, n int64, now time.Time, when When) error {
	if when == AfterGrace {
		return AdjustRef(tx, blobID, -n, now)
	}
	_, err := tx.DB().NewQuery(`UPDATE blobs SET refCount = MAX(refCount - {:n}, 0),
		updated = CASE WHEN refCount - {:n} <= 0
			THEN MAX({:past}, COALESCE(strftime('%Y-%m-%d %H:%M:%fZ', updated, {:shift}), {:past})) ELSE updated END WHERE id = {:id}`).
		Bind(dbx.Params{"n": n, "past": dbStamp(now.Add(-GCGrace - time.Second)), "id": blobID,
			"shift": fmt.Sprintf("-%d seconds", int64((GCGrace-FreeHold)/time.Second))}).Execute()
	return err
}

// Claim takes a reference on a blob that an upload stored a moment ago. It fails with ErrGone when the row no longer
// exists, so no item is ever created without its bytes.
func Claim(tx core.App, blobID string) error {
	res, err := tx.DB().NewQuery("UPDATE blobs SET refCount = refCount + 1 WHERE id = {:id}").Bind(dbx.Params{"id": blobID}).Execute()
	if err != nil {
		return err
	}
	if n, err := res.RowsAffected(); err != nil || n == 0 {
		return errors.Join(ErrGone, err)
	}
	return nil
}

// hashLocks holds a lock per hash in use. It belongs to the package because several stores may work on one storage.
var hashLocks = struct {
	sync.Mutex
	byHash map[string]*hashLock
}{byHash: map[string]*hashLock{}}

type hashLock struct {
	sync.Mutex
	users int
}

// lockHash waits until nobody else stores or sweeps the bytes of the hash. Without it an upload could find the bytes
// in storage, a sweep delete them, and the upload then record a row for bytes that are gone.
func lockHash(sha string) (unlock func()) {
	hashLocks.Lock()
	l := hashLocks.byHash[sha]
	if l == nil {
		l = &hashLock{}
		hashLocks.byHash[sha] = l
	}
	l.users++
	hashLocks.Unlock()
	l.Lock()
	return func() {
		l.Unlock()
		hashLocks.Lock()
		if l.users--; l.users == 0 {
			delete(hashLocks.byHash, sha)
		}
		hashLocks.Unlock()
	}
}

// CollectGarbage deletes blob rows that have had no references since before cutoff and removes their stored bytes
// when no other workspace uses the hash. It returns the number of rows removed.
func (s *Store) CollectGarbage(ctx context.Context, cutoff string) (int, error) {
	total := 0
	for {
		found, removed, err := s.collect(ctx, cutoff, freeBatch)
		total += removed
		if err != nil || found < freeBatch {
			return total, err
		}
	}
}

// Free is one run of the FreeJob: it removes a batch of the blobs whose grace period is over. again is when the next
// run is due: zero for never, the store's now when more is waiting, later when bytes are on hold after their upload.
func (s *Store) Free(ctx context.Context) (removed int, again time.Time, err error) {
	now := s.Now()
	found, removed, err := s.collect(ctx, dbStamp(now.Add(-GCGrace)), freeBatch)
	if err != nil {
		return removed, time.Time{}, err
	}
	if found == freeBatch {
		return removed, now, nil
	}
	var held int
	if err := s.App.DB().NewQuery("SELECT COUNT(*) FROM blobs WHERE refCount = 0 AND updated < {:soon}").
		Bind(dbx.Params{"soon": dbStamp(now.Add(FreeHold - GCGrace))}).Row(&held); err != nil {
		return removed, time.Time{}, err
	}
	if held > 0 {
		return removed, now.Add(FreeHold), nil
	}
	return removed, time.Time{}, nil
}

// collect removes at most limit unreferenced blobs, each with its bytes before the next, so a stop in between leaves
// no bytes behind that no row knows. It returns how many it found and how many it removed.
func (s *Store) collect(ctx context.Context, cutoff string, limit int) (found, removed int, err error) {
	var rows []Blob
	if err := s.App.DB().NewQuery("SELECT " + blobColumns + " FROM blobs WHERE refCount = 0 AND updated < {:cutoff} LIMIT {:n}").
		Bind(dbx.Params{"cutoff": cutoff, "n": limit}).All(&rows); err != nil {
		return 0, 0, err
	}
	for _, b := range rows {
		if err := ctx.Err(); err != nil {
			return len(rows), removed, err
		}
		gone := false
		err := s.App.RunInTransaction(func(tx core.App) error {
			// Referenced, or uploaded again, since the scan: the row stays.
			res, err := tx.DB().NewQuery("DELETE FROM blobs WHERE id = {:id} AND refCount = 0 AND updated < {:cutoff}").
				Bind(dbx.Params{"id": b.ID, "cutoff": cutoff}).Execute()
			if err != nil {
				return err
			}
			if n, _ := res.RowsAffected(); n == 0 {
				return nil
			}
			gone = true
			return addStorageUsed(tx, b.Workspace, -b.Size)
		})
		if err != nil {
			return len(rows), removed, fmt.Errorf("collect blob %s: %w", b.SHA256, err)
		}
		if !gone {
			continue
		}
		removed++
		// The row is gone, so nothing would come back for the bytes: a shutdown does not interrupt this, and a
		// failure (a file in use, storage out of reach) hands the hash to the sweep job, which tries again.
		if err := s.Sweep(context.WithoutCancel(ctx), b.SHA256); err != nil {
			if s.SweepLater == nil {
				return len(rows), removed, err
			}
			if lerr := s.SweepLater(b.SHA256); lerr != nil {
				return len(rows), removed, errors.Join(err, lerr)
			}
		}
	}
	return len(rows), removed, nil
}

// Sweep deletes the stored bytes and variants of a hash when no workspace has a row for it any more.
func (s *Store) Sweep(ctx context.Context, sha string) error {
	defer lockHash(sha)()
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
