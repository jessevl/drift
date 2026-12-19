// @file limits_persist_test.go
// @description The WebDAV limiters survive a restart: a drained token bucket stays drained, failed sign-ins keep counting, and expired state is not reloaded.
package webdav

import (
	"testing"
	"time"

	"drift/internal/testutil"
)

func TestFailureCounterSurvivesRestart(t *testing.T) {
	app := testutil.NewApp(t)
	now := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)

	first := newFailureCounter(3, time.Minute, func() time.Time { return now })
	if err := first.persist(app); err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 3; i++ {
		first.add("1.2.3.4")
	}
	first.store.dirty = true
	if err := first.store.flush(first.rows); err != nil {
		t.Fatal(err)
	}

	second := newFailureCounter(3, time.Minute, func() time.Time { return now.Add(20 * time.Second) })
	if err := second.persist(app); err != nil {
		t.Fatal(err)
	}
	if !second.blocked("1.2.3.4") {
		t.Error("the failures were forgotten by the restart")
	}
	if second.blocked("5.6.7.8") {
		t.Error("another address must stay free")
	}

	third := newFailureCounter(3, time.Minute, func() time.Time { return now.Add(2 * time.Minute) })
	if err := third.persist(app); err != nil {
		t.Fatal(err)
	}
	if third.blocked("1.2.3.4") {
		t.Error("expired failures blocked an address")
	}
}

func TestTokenBucketSurvivesRestart(t *testing.T) {
	app := testutil.NewApp(t)
	now := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)

	first := newBuckets(1, func() time.Time { return now }) // holds four tokens
	if err := first.persist(app); err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 4; i++ {
		if !first.allow("pw") {
			t.Fatalf("token %d refused", i)
		}
	}
	if first.allow("pw") {
		t.Fatal("the bucket did not run dry")
	}
	first.store.dirty = true
	if err := first.store.flush(first.rows); err != nil {
		t.Fatal(err)
	}

	second := newBuckets(1, func() time.Time { return now.Add(500 * time.Millisecond) })
	if err := second.persist(app); err != nil {
		t.Fatal(err)
	}
	if second.allow("pw") {
		t.Error("the restart refilled the bucket")
	}
	if !second.allow("other") {
		t.Error("another password must have its own bucket")
	}

	third := newBuckets(1, func() time.Time { return now.Add(3 * time.Second) })
	if err := third.persist(app); err != nil {
		t.Fatal(err)
	}
	if !third.allow("pw") {
		t.Error("the bucket did not refill with time")
	}

	idle := newBuckets(1, func() time.Time { return now.Add(10 * time.Minute) })
	if err := idle.persist(app); err != nil {
		t.Fatal(err)
	}
	if len(idle.m) != 0 {
		t.Errorf("idle buckets were reloaded: %v", idle.m)
	}
}
