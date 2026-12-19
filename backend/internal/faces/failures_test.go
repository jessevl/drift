// @file failures_test.go
// @description A photo whose scan fails does not stall People: the scan records it and moves on, gives up after three failures at the same version (or at once when Compass rejects it), and a new version is tried again. A busy Compass during the faces step queues the workspace's scan for a few minutes later instead of losing the upload.
package faces_test

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/compass"
	"drift/internal/faces"
)

func (w *world) failures(item string) int {
	w.t.Helper()
	var n int
	_ = w.s.App.DB().NewQuery(`SELECT COALESCE(MAX(attempts), 0) FROM ai_failures WHERE item = {:id} AND task = 'faces'`).Bind(dbx.Params{"id": item}).Row(&n)
	return n
}

func TestABadPhotoDoesNotStallTheScan(t *testing.T) {
	w := newWorld(t)
	w.enable()
	w.stub[10] = []faces.Found{face(direction(0, 1, 0), 0.1)}
	w.stub[30] = []faces.Found{face(direction(2, 3, 0), 0.1)}
	w.grey.errs[20] = errors.New("database is locked")
	w.grey.errs[40] = &compass.Error{Status: 422, Code: "unsupported", Message: "not a picture"}
	w.photo(10)
	broken := w.photo(20)
	w.photo(30)
	rejected := w.photo(40)
	if _, err := w.s.App.DB().NewQuery(`DELETE FROM jobs`).Execute(); err != nil {
		t.Fatal(err)
	}
	w.scanAll()
	if n := w.count(`SELECT COUNT(*) FROM faces WHERE workspace = {:ws}`); n != 2 {
		t.Fatalf("%d faces, want the two of the photos around the bad ones", n)
	}
	if n := w.count(`SELECT COUNT(*) FROM jobs WHERE type = 'faces' AND state = 'pending'`); n != 0 {
		t.Fatalf("the scan was queued again %d times as if Compass were away", n)
	}
	if got := w.failures(broken); got != 1 {
		t.Fatalf("the broken photo counts %d failures", got)
	}
	if got := w.failures(rejected); got != compass.MaxFailures {
		t.Fatalf("the rejected photo counts %d failures, want %d", got, compass.MaxFailures)
	}
	for i := 0; i < 4; i++ {
		w.scanAll()
	}
	if w.grey.calls[20] != compass.MaxFailures || w.grey.calls[40] != 1 {
		t.Fatalf("calls: broken %d, rejected %d; want %d and 1", w.grey.calls[20], w.grey.calls[40], compass.MaxFailures)
	}
	// A new version is tried again; a success clears the mark.
	delete(w.grey.errs, 20)
	if _, err := w.s.App.DB().NewQuery(`UPDATE items SET currentVersion = 'v-new' WHERE id = {:id}`).Bind(dbx.Params{"id": broken}).Execute(); err != nil {
		t.Fatal(err)
	}
	w.scanAll()
	if got := w.failures(broken); got != 0 {
		t.Fatalf("the new version left %d failures", got)
	}
	// The rejected photo has no scan mark; the other three have.
	if n := w.count(`SELECT COUNT(*) FROM face_scans WHERE workspace = {:ws}`); n != 3 {
		t.Fatalf("%d scan marks", n)
	}
}

func TestBusyCompassDuringTheStepQueuesTheScan(t *testing.T) {
	w := newWorld(t)
	w.enable()
	w.grey.errs[50] = &compass.Error{Status: 503, Code: "busy", RetryAfter: 30 * time.Second}
	id := w.photo(50)
	if _, err := w.s.App.DB().NewQuery(`DELETE FROM jobs`).Execute(); err != nil {
		t.Fatal(err)
	}
	if err := w.svc.Step(context.Background(), w.ws.Id, id); err != nil {
		t.Fatal(err)
	}
	var runAfter string
	_ = w.s.App.DB().NewQuery(`SELECT runAfter FROM jobs WHERE type = 'faces' AND state = 'pending'`).Row(&runAfter)
	if want := w.now.Add(5 * time.Minute).UTC().Format("2006-01-02 15:04"); !strings.HasPrefix(runAfter, want) {
		t.Fatalf("scan queued for %q, want %s", runAfter, want)
	}
	if got := w.failures(id); got != 0 {
		t.Fatalf("a busy Compass was counted against the photo: %d", got)
	}
}
