// @file free_test.go
// @description Tests when the space of permanently deleted items comes free: within minutes after "Delete forever" and "Empty trash", after the grace period for everything the server purges by itself, and never while something else uses the bytes.
package items

import (
	"context"
	"testing"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/blobs"
)

// spaceWorld runs on a clock, so uploads can be older than the hold after an upload.
type spaceWorld struct {
	*world
	store *blobs.Store
	clock time.Time
}

func newSpaceWorld(t *testing.T) *spaceWorld {
	s := &spaceWorld{world: newWorld(t), clock: time.Date(2026, 5, 2, 12, 0, 0, 0, time.UTC)}
	s.store = blobs.NewStore(s.app)
	s.store.Now = func() time.Time { return s.clock }
	orig := now
	now = s.store.Now
	t.Cleanup(func() { now = orig })
	return s
}

// upload adds a file whose bytes arrived just now on the clock.
func (s *spaceWorld) upload(name, content string) (string, *blobs.Blob) {
	s.t.Helper()
	id, b := s.addFileWithBlob("", name, []byte(content))
	if _, err := s.app.DB().NewQuery("UPDATE blobs SET updated = {:u} WHERE id = {:id}").Bind(dbx.Params{"u": dbTime(s.clock), "id": b.ID}).Execute(); err != nil {
		s.t.Fatal(err)
	}
	return id, b
}

func (s *spaceWorld) trash(id string) {
	s.t.Helper()
	if _, err := SoftDelete(s.app, id); err != nil {
		s.t.Fatal(err)
	}
}

func (s *spaceWorld) free() (int, time.Time) {
	s.t.Helper()
	n, again, err := s.store.Free(context.Background())
	if err != nil {
		s.t.Fatal(err)
	}
	return n, again
}

func (s *spaceWorld) queued() int {
	return count(s.t, s.world, "jobs", "type = {:t} AND state = 'pending'", dbx.Params{"t": blobs.FreeJob})
}

func (s *spaceWorld) used() int64 {
	s.t.Helper()
	var n int64
	if err := s.app.DB().NewQuery("SELECT storageUsed FROM workspaces WHERE id = {:id}").Bind(dbx.Params{"id": s.ws.Id}).Row(&n); err != nil {
		s.t.Fatal(err)
	}
	return n
}

func TestDeletingForGoodFreesTheSpaceAtOnce(t *testing.T) {
	for name, remove := range map[string]func(s *spaceWorld, id string) error{
		"delete forever": func(s *spaceWorld, id string) error { return DeleteForever(s.app, id) },
		"empty trash":    func(s *spaceWorld, _ string) error { _, err := EmptyTrash(s.app, s.ws.Id); return err },
	} {
		t.Run(name, func(t *testing.T) {
			s := newSpaceWorld(t)
			before := s.used()
			id, b := s.upload("big.bin", "twelve bytes")
			s.clock = s.clock.Add(time.Hour)
			s.trash(id)
			if n, _ := s.free(); n != 0 || s.queued() != 0 {
				t.Fatalf("the trash alone freed %d blobs and queued %d jobs", n, s.queued())
			}
			if err := remove(s, id); err != nil {
				t.Fatal(err)
			}
			if s.queued() != 1 {
				t.Fatalf("%d free jobs queued, want 1", s.queued())
			}
			if n, again := s.free(); n != 1 || !again.IsZero() {
				t.Errorf("freed %d, again %v; want 1 and nothing left", n, again)
			}
			if ok, _ := s.store.Has(b.SHA256); ok || s.used() != before {
				t.Errorf("bytes stored: %v, storageUsed %d, want none and %d", ok, s.used(), before)
			}
		})
	}
}

func TestWhatTheServerPurgesKeepsItsGracePeriod(t *testing.T) {
	for name, purge := range map[string]func(s *spaceWorld, id string) error{
		"expired": func(s *spaceWorld, _ string) error {
			_, err := PurgeExpired(s.app, dbTime(s.clock.Add(time.Second)))
			return err
		},
		"root": func(s *spaceWorld, id string) error { return PurgeRoot(s.app, id) },
	} {
		t.Run(name, func(t *testing.T) {
			s := newSpaceWorld(t)
			id, _ := s.upload("old.bin", "old bytes")
			s.clock = s.clock.Add(time.Hour)
			s.trash(id)
			if err := purge(s, id); err != nil {
				t.Fatal(err)
			}
			if n, _ := s.free(); n != 0 || s.queued() != 0 {
				t.Errorf("freed %d within the grace period, %d jobs queued", n, s.queued())
			}
			s.clock = s.clock.Add(blobs.GCGrace + time.Minute)
			if n, _ := s.free(); n != 1 {
				t.Errorf("freed %d after the grace period, want 1", n)
			}
		})
	}
}

func TestBytesInUseElsewhereStay(t *testing.T) {
	s := newSpaceWorld(t)
	gone, b := s.upload("a.bin", "same bytes")
	kept, _ := s.upload("b.bin", "same bytes")
	s.clock = s.clock.Add(time.Hour)
	s.trash(gone)
	if err := DeleteForever(s.app, gone); err != nil {
		t.Fatal(err)
	}
	if n, _ := s.free(); n != 0 || s.refCount(b.SHA256) != 1 {
		t.Fatalf("freed %d although %s uses the bytes", n, kept)
	}
	s.trash(kept)
	if err := DeleteForever(s.app, kept); err != nil {
		t.Fatal(err)
	}
	if n, _ := s.free(); n != 1 {
		t.Errorf("freed %d after the last copy went, want 1", n)
	}
}

// Someone uploads a file again while its old copy is deleted for good: the upload has stored its bytes, and creates
// its item a moment later.
func TestBytesUploadedAgainAMomentAgoAreOnHold(t *testing.T) {
	s := newSpaceWorld(t)
	old, b := s.upload("a.bin", "same bytes")
	s.clock = s.clock.Add(time.Hour)
	s.trash(old)
	if _, err := s.app.DB().NewQuery("UPDATE blobs SET updated = {:u} WHERE id = {:id}").Bind(dbx.Params{"u": dbTime(s.clock), "id": b.ID}).Execute(); err != nil {
		t.Fatal(err)
	}
	s.clock = s.clock.Add(time.Second)
	if err := DeleteForever(s.app, old); err != nil {
		t.Fatal(err)
	}
	n, again := s.free()
	if n != 0 || !again.After(s.clock) {
		t.Fatalf("freed %d, again %v; want the bytes on hold and another run", n, again)
	}
	s.clock = again
	if n, again := s.free(); n != 1 || !again.IsZero() {
		t.Errorf("after the hold: freed %d, again %v; want 1 and done", n, again)
	}
}
