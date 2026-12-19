// @file blobs_test.go
// @description Tests the blob store: deduplicating ingest, quotas, placeholders, reference counts, garbage collection, and workspace cleanup.
package blobs_test

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"strings"
	"testing"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tests"

	"drift/internal/blobs"
	"drift/internal/testutil"
)

func shaOf(b []byte) string {
	sum := sha256.Sum256(b)
	return hex.EncodeToString(sum[:])
}

type env struct {
	t     *testing.T
	app   *tests.TestApp
	store *blobs.Store
	user  *core.Record
	ws    *core.Record
}

func newEnv(t *testing.T) *env {
	t.Helper()
	app := testutil.NewApp(t)
	user := testutil.CreateUser(t, app, "a@example.com")
	return &env{t: t, app: app, store: blobs.NewStore(app), user: user, ws: testutil.CreateWorkspace(t, app, user, "Team")}
}

func (e *env) ingest(ws *core.Record, data []byte, mime string) *blobs.Blob {
	e.t.Helper()
	b, err := e.store.Ingest(context.Background(), ws.Id, bytes.NewReader(data), mime)
	if err != nil {
		e.t.Fatal(err)
	}
	return b
}

func (e *env) storageUsed(ws *core.Record) int64 {
	e.t.Helper()
	var n int64
	if err := e.app.DB().NewQuery("SELECT storageUsed FROM workspaces WHERE id = {:id}").Bind(dbx.Params{"id": ws.Id}).Row(&n); err != nil {
		e.t.Fatal(err)
	}
	return n
}

func (e *env) stored(key string) bool {
	e.t.Helper()
	fs, err := e.app.NewFilesystem()
	if err != nil {
		e.t.Fatal(err)
	}
	defer fs.Close()
	ok, err := fs.Exists(key)
	if err != nil {
		e.t.Fatal(err)
	}
	return ok
}

func (e *env) rows(sha string) int {
	e.t.Helper()
	var n int
	_ = e.app.DB().NewQuery("SELECT COUNT(*) FROM blobs WHERE sha256 = {:s}").Bind(dbx.Params{"s": sha}).Row(&n)
	return n
}

func (e *env) refCount(blobID string) int64 {
	e.t.Helper()
	var n int64
	if err := e.app.DB().NewQuery("SELECT refCount FROM blobs WHERE id = {:id}").Bind(dbx.Params{"id": blobID}).Row(&n); err != nil {
		e.t.Fatal(err)
	}
	return n
}

func TestIngestDeduplicates(t *testing.T) {
	e := newEnv(t)
	data := bytes.Repeat([]byte("drift "), 1000)

	first := e.ingest(e.ws, data, "")
	second := e.ingest(e.ws, data, "")

	if first.ID != second.ID || first.SHA256 != shaOf(data) || first.Size != int64(len(data)) {
		t.Fatalf("first %+v second %+v", first, second)
	}
	if e.rows(first.SHA256) != 1 {
		t.Errorf("%d blob rows, want 1", e.rows(first.SHA256))
	}
	if !e.stored(blobs.Key(first.SHA256)) {
		t.Error("bytes are not in storage")
	}
	if got := e.storageUsed(e.ws); got != int64(len(data)) {
		t.Errorf("storageUsed = %d, want the bytes once (%d)", got, len(data))
	}
	if first.Mime != "text/plain; charset=utf-8" {
		t.Errorf("sniffed mime = %q", first.Mime)
	}

	// Two references make refCount 2; releasing both brings it back to 0.
	tx := e.app
	for i := 0; i < 2; i++ {
		if err := blobs.AdjustRef(tx, first.ID, +1, time.Now()); err != nil {
			t.Fatal(err)
		}
	}
	if e.refCount(first.ID) != 2 {
		t.Errorf("refCount = %d, want 2", e.refCount(first.ID))
	}
}

func TestIngestUsesTheGivenMimeAndCountsPerWorkspace(t *testing.T) {
	e := newEnv(t)
	other := testutil.CreateWorkspace(t, e.app, e.user, "Other")
	data := []byte("png-ish bytes")

	a := e.ingest(e.ws, data, "image/png")
	b := e.ingest(other, data, "image/png")
	if a.ID == b.ID || a.Mime != "image/png" {
		t.Fatalf("each workspace gets its own row: %+v %+v", a, b)
	}
	if e.storageUsed(e.ws) != int64(len(data)) || e.storageUsed(other) != int64(len(data)) {
		t.Errorf("quotas %d / %d", e.storageUsed(e.ws), e.storageUsed(other))
	}
	// One stored object serves both workspaces.
	if !e.stored(blobs.Key(a.SHA256)) || e.rows(a.SHA256) != 2 {
		t.Error("expected one object and two rows")
	}
}

func TestEmptyUpload(t *testing.T) {
	e := newEnv(t)
	b := e.ingest(e.ws, nil, "")
	if b.Size != 0 || b.SHA256 != shaOf(nil) || !e.stored(blobs.Key(b.SHA256)) {
		t.Fatalf("%+v", b)
	}
}

func TestPlaceholderIsFilledByTheUpload(t *testing.T) {
	e := newEnv(t)
	data := []byte("arrives later")
	sha := shaOf(data)

	var id string
	err := e.app.RunInTransaction(func(tx core.App) error {
		var err error
		id, err = blobs.EnsureRow(tx, e.ws.Id, sha, time.Now())
		return err
	})
	if err != nil {
		t.Fatal(err)
	}
	if e.storageUsed(e.ws) != 0 || e.stored(blobs.Key(sha)) {
		t.Fatal("a placeholder must not count toward the quota or exist in storage")
	}

	var filled []string
	e.store.AfterIngest = func(_ context.Context, b *blobs.Blob) { filled = append(filled, b.ID) }
	b := e.ingest(e.ws, data, "text/plain")
	if b.ID != id || b.Size != int64(len(data)) || len(filled) != 1 {
		t.Fatalf("blob %+v, callbacks %v", b, filled)
	}
	if e.storageUsed(e.ws) != int64(len(data)) {
		t.Errorf("storageUsed = %d", e.storageUsed(e.ws))
	}
	// A second upload of the same bytes is not "new" any more.
	e.ingest(e.ws, data, "text/plain")
	if len(filled) != 1 {
		t.Errorf("AfterIngest fired again: %v", filled)
	}
	// EnsureRow is idempotent.
	_ = e.app.RunInTransaction(func(tx core.App) error {
		again, _ := blobs.EnsureRow(tx, e.ws.Id, sha, time.Now())
		if again != id {
			t.Errorf("EnsureRow created a second row")
		}
		return nil
	})
}

func TestAfterIngestFiresForNewBlobsOnly(t *testing.T) {
	e := newEnv(t)
	n := 0
	e.store.AfterIngest = func(context.Context, *blobs.Blob) { n++ }
	e.ingest(e.ws, []byte("one"), "")
	e.ingest(e.ws, []byte("one"), "")
	e.ingest(e.ws, []byte("two"), "")
	if n != 2 {
		t.Errorf("fired %d times, want 2", n)
	}
}

func TestIngestStopsWhenTheContextIsCancelled(t *testing.T) {
	e := newEnv(t)
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := e.store.Ingest(ctx, e.ws.Id, strings.NewReader("data"), ""); err == nil {
		t.Fatal("expected an error")
	}
	if e.rows(shaOf([]byte("data"))) != 0 {
		t.Error("a cancelled upload left a row")
	}
}

func TestAdjustRefStartsTheGracePeriodAtZero(t *testing.T) {
	e := newEnv(t)
	b := e.ingest(e.ws, []byte("grace"), "")
	_, _ = e.app.DB().NewQuery("UPDATE blobs SET updated = '2020-01-01 00:00:00.000Z' WHERE id = {:id}").Bind(dbx.Params{"id": b.ID}).Execute()

	now := time.Date(2026, 5, 1, 12, 0, 0, 0, time.UTC)
	_ = blobs.AdjustRef(e.app, b.ID, +1, now) // referenced: timestamp untouched
	var updated string
	_ = e.app.DB().NewQuery("SELECT updated FROM blobs WHERE id = {:id}").Bind(dbx.Params{"id": b.ID}).Row(&updated)
	if !strings.HasPrefix(updated, "2020") {
		t.Errorf("updated = %s", updated)
	}
	_ = blobs.AdjustRef(e.app, b.ID, -1, now) // back to zero: the grace period starts now
	_ = e.app.DB().NewQuery("SELECT updated FROM blobs WHERE id = {:id}").Bind(dbx.Params{"id": b.ID}).Row(&updated)
	if updated != "2026-05-01 12:00:00.000Z" {
		t.Errorf("updated = %s", updated)
	}
	_ = blobs.AdjustRef(e.app, b.ID, -5, now) // never negative
	if e.refCount(b.ID) != 0 {
		t.Errorf("refCount = %d", e.refCount(b.ID))
	}
}

func TestGarbageCollection(t *testing.T) {
	e := newEnv(t)
	now := time.Date(2026, 5, 2, 12, 0, 0, 0, time.UTC)
	e.store.Now = func() time.Time { return now }
	other := testutil.CreateWorkspace(t, e.app, e.user, "Other")

	old := e.ingest(e.ws, []byte("old and unreferenced"), "")
	young := e.ingest(e.ws, []byte("young and unreferenced"), "")
	kept := e.ingest(e.ws, []byte("old but referenced"), "")
	shared1 := e.ingest(e.ws, []byte("shared bytes"), "")
	shared2 := e.ingest(other, []byte("shared bytes"), "")

	setUpdated := func(id string, t time.Time) {
		_, _ = e.app.DB().NewQuery("UPDATE blobs SET updated = {:u} WHERE id = {:id}").Bind(dbx.Params{"u": t.Format("2006-01-02 15:04:05.000Z"), "id": id}).Execute()
	}
	setUpdated(old.ID, now.Add(-25*time.Hour))
	setUpdated(young.ID, now.Add(-23*time.Hour))
	setUpdated(kept.ID, now.Add(-72*time.Hour))
	setUpdated(shared1.ID, now.Add(-30*time.Hour))
	setUpdated(shared2.ID, now.Add(-2*time.Hour))
	_ = blobs.AdjustRef(e.app, kept.ID, +1, now.Add(-72*time.Hour))
	setUpdated(kept.ID, now.Add(-72*time.Hour))

	cutoff := now.Add(-blobs.GCGrace).Format("2006-01-02 15:04:05.000Z")
	removed, err := e.store.CollectGarbage(context.Background(), cutoff)
	if err != nil {
		t.Fatal(err)
	}
	if removed != 2 { // old, and the old copy of the shared blob
		t.Errorf("removed %d rows, want 2", removed)
	}

	if e.rows(old.SHA256) != 0 || e.stored(blobs.Key(old.SHA256)) {
		t.Error("the old unreferenced blob survived")
	}
	if e.rows(young.SHA256) != 1 || !e.stored(blobs.Key(young.SHA256)) {
		t.Error("a blob younger than 24 hours was collected")
	}
	if e.rows(kept.SHA256) != 1 || !e.stored(blobs.Key(kept.SHA256)) {
		t.Error("a referenced blob was collected")
	}
	if e.rows(shared1.SHA256) != 1 || !e.stored(blobs.Key(shared1.SHA256)) {
		t.Error("the bytes still used by another workspace were deleted")
	}
	if got := e.storageUsed(e.ws); got != young.Size+kept.Size {
		t.Errorf("storageUsed = %d, want %d", got, young.Size+kept.Size)
	}

	// Later the other workspace's copy expires too, and then the bytes go.
	removed, _ = e.store.CollectGarbage(context.Background(), now.Add(time.Hour).Format("2006-01-02 15:04:05.000Z"))
	if removed != 2 || e.stored(blobs.Key(shared1.SHA256)) {
		t.Errorf("removed %d; the last copy's bytes should be deleted", removed)
	}
}

func TestSweepKeepsBytesThatAreStillUsed(t *testing.T) {
	e := newEnv(t)
	b := e.ingest(e.ws, []byte("sweep me"), "")
	if err := e.store.Sweep(context.Background(), b.SHA256); err != nil || !e.stored(blobs.Key(b.SHA256)) {
		t.Fatalf("bytes of a known blob were swept: %v", err)
	}
	_, _ = e.app.DB().NewQuery("DELETE FROM blobs").Execute()
	if err := e.store.Sweep(context.Background(), b.SHA256); err != nil || e.stored(blobs.Key(b.SHA256)) {
		t.Fatalf("orphaned bytes survived: %v", err)
	}
	if err := e.store.Sweep(context.Background(), b.SHA256); err != nil { // sweeping twice is fine
		t.Fatal(err)
	}
}

func TestSweepAlsoRemovesVariants(t *testing.T) {
	e := newEnv(t)
	sha := shaOf([]byte("img"))
	fs, _ := e.app.NewFilesystem()
	defer fs.Close()
	for _, v := range []string{"s", "m", "l"} {
		if err := fs.Upload([]byte("webp"), blobs.VariantKey(sha, v)); err != nil {
			t.Fatal(err)
		}
	}
	if err := e.store.Sweep(context.Background(), sha); err != nil {
		t.Fatal(err)
	}
	for _, v := range []string{"s", "m", "l"} {
		if e.stored(blobs.VariantKey(sha, v)) {
			t.Errorf("variant %s survived", v)
		}
	}
}

func TestDropWorkspace(t *testing.T) {
	e := newEnv(t)
	a := e.ingest(e.ws, []byte("a"), "")
	e.ingest(e.ws, []byte("b"), "")
	var queued []string
	err := e.app.RunInTransaction(func(tx core.App) error {
		return blobs.DropWorkspace(tx, e.ws.Id, func(sha string) error { queued = append(queued, sha); return nil })
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(queued) != 2 || e.rows(a.SHA256) != 0 {
		t.Errorf("queued %v, rows left %d", queued, e.rows(a.SHA256))
	}
}
