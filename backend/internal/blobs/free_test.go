// @file free_test.go
// @description Tests that freeing space never loses bytes somebody needs and never leaves bytes nobody knows: uploads of the same content while it is collected, a stop halfway, storage that refuses the deletion, and the batches of the free job.
package blobs_test

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/blobs"
)

func (e *env) expire(id string) {
	e.t.Helper()
	if _, err := e.app.DB().NewQuery("UPDATE blobs SET updated = '2020-01-01 00:00:00.000Z' WHERE id = {:id}").Bind(dbx.Params{"id": id}).Execute(); err != nil {
		e.t.Fatal(err)
	}
}

// The upload finds the bytes in storage while the collection is about to delete them. Whoever is first, a row must
// never stand for bytes that are gone.
func TestAnUploadDuringTheCollectionKeepsItsBytes(t *testing.T) {
	e := newEnv(t)
	for round := range 150 {
		data := []byte(fmt.Sprintf("round %d", round))
		e.expire(e.ingest(e.ws, data, "").ID)

		var wg sync.WaitGroup
		start := make(chan struct{})
		var again *blobs.Blob
		var upErr, freeErr error
		wg.Add(2)
		go func() {
			defer wg.Done()
			<-start
			again, upErr = e.store.Ingest(context.Background(), e.ws.Id, bytes.NewReader(data), "")
		}()
		go func() {
			defer wg.Done()
			<-start
			_, _, freeErr = e.store.Free(context.Background())
		}()
		close(start)
		wg.Wait()
		if upErr != nil || freeErr != nil {
			t.Fatalf("round %d: upload %v, free %v", round, upErr, freeErr)
		}
		if e.rows(again.SHA256) != 1 || !e.stored(blobs.Key(again.SHA256)) {
			t.Fatalf("round %d: %d rows, bytes stored: %v", round, e.rows(again.SHA256), e.stored(blobs.Key(again.SHA256)))
		}
		if err := blobs.Claim(e.app, again.ID); err != nil {
			t.Fatalf("round %d: %v", round, err)
		}
	}
}

func TestAnItemIsNeverMadeFromACollectedBlob(t *testing.T) {
	e := newEnv(t)
	b := e.ingest(e.ws, []byte("collected before its item"), "")
	e.expire(b.ID)
	if n, _, err := e.store.Free(context.Background()); n != 1 || err != nil {
		t.Fatalf("freed %d, %v", n, err)
	}
	err := e.app.RunInTransaction(func(tx core.App) error { return blobs.Claim(tx, b.ID) })
	if !errors.Is(err, blobs.ErrGone) {
		t.Errorf("claiming a collected blob = %v, want ErrGone", err)
	}
}

func TestAStopHalfwayLeavesNoUnknownBytes(t *testing.T) {
	e := newEnv(t)
	var all []*blobs.Blob
	for i := range 6 {
		b := e.ingest(e.ws, []byte(fmt.Sprintf("file %d", i)), "")
		e.expire(b.ID)
		all = append(all, b)
	}
	ctx := &stopAfter{Context: context.Background(), left: 3}
	if n, err := e.store.CollectGarbage(ctx, "2021-01-01 00:00:00.000Z"); n != 3 || !errors.Is(err, context.Canceled) {
		t.Fatalf("removed %d, %v; want 3 and the cancellation", n, err)
	}
	for i, b := range all {
		if (e.rows(b.SHA256) == 1) != e.stored(blobs.Key(b.SHA256)) {
			t.Errorf("file %d: %d rows but bytes stored: %v", i, e.rows(b.SHA256), e.stored(blobs.Key(b.SHA256)))
		}
	}
}

// stopAfter is cancelled once it was asked `left` times.
type stopAfter struct {
	context.Context
	left int
}

func (c *stopAfter) Err() error {
	if c.left == 0 {
		return context.Canceled
	}
	c.left--
	return nil
}

func TestBytesThatCannotBeDeletedNowAreSweptLater(t *testing.T) {
	e := newEnv(t)
	stuck, fine := e.ingest(e.ws, []byte("stuck"), ""), e.ingest(e.ws, []byte("fine"), "")
	e.expire(stuck.ID)
	e.expire(fine.ID)
	// A directory with something in it stands in for a file that storage refuses to delete.
	path := filepath.Join(e.app.DataDir(), "storage", filepath.FromSlash(blobs.Key(stuck.SHA256)))
	if err := os.Remove(path); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(path, "x"), 0o755); err != nil {
		t.Fatal(err)
	}

	var later []string
	e.store.SweepLater = func(sha string) error { later = append(later, sha); return nil }
	if n, _, err := e.store.Free(context.Background()); n != 2 || err != nil {
		t.Fatalf("freed %d, %v; one stuck file must not stop the rest", n, err)
	}
	if len(later) != 1 || later[0] != stuck.SHA256 {
		t.Errorf("to sweep later: %v, want the stuck one", later)
	}
	if e.stored(blobs.Key(fine.SHA256)) {
		t.Error("the other file's bytes are still there")
	}
}

func TestTheFreeJobWorksInBatches(t *testing.T) {
	e := newEnv(t)
	for i := range 501 {
		sha := shaOf([]byte(fmt.Sprint(i)))
		if _, err := e.app.DB().NewQuery(`INSERT INTO blobs (id, created, updated, workspace, sha256, size, mime, storageKey, refCount)
			VALUES ({:id}, '', '2020-01-01 00:00:00.000Z', {:ws}, {:sha}, 0, '', {:key}, 0)`).
			Bind(dbx.Params{"id": fmt.Sprintf("b%014d", i), "ws": e.ws.Id, "sha": sha, "key": blobs.Key(sha)}).Execute(); err != nil {
			t.Fatal(err)
		}
	}
	now := time.Now()
	e.store.Now = func() time.Time { return now }
	if n, again, err := e.store.Free(context.Background()); n != 500 || !again.Equal(now) || err != nil {
		t.Fatalf("first run freed %d, again %v, %v; want 500 and again now", n, again, err)
	}
	if n, again, err := e.store.Free(context.Background()); n != 1 || !again.IsZero() || err != nil {
		t.Fatalf("second run freed %d, again %v, %v; want 1 and done", n, again, err)
	}
}

// beforeEach runs a step every time the collection is about to remove a blob it found.
type beforeEach struct {
	context.Context
	step func()
}

func (c *beforeEach) Err() error { c.step(); return nil }

func TestABlobUploadedAgainAfterTheScanStays(t *testing.T) {
	e := newEnv(t)
	data := []byte("found, then uploaded again")
	b := e.ingest(e.ws, data, "")
	e.expire(b.ID)
	ctx := &beforeEach{Context: context.Background(), step: func() { e.ingest(e.ws, data, "") }}
	if n, _, err := e.store.Free(ctx); n != 0 || err != nil {
		t.Errorf("freed %d, %v; want nothing", n, err)
	}
	if e.rows(b.SHA256) != 1 || !e.stored(blobs.Key(b.SHA256)) {
		t.Error("the blob of the new upload was removed")
	}
}
