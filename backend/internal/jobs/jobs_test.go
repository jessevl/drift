// @file jobs_test.go
// @description Tests Drift's binding of the kit's queue: Get finds the manager, and a job's workspace travels through EnqueueSpec, Enqueue and EnqueueNow into the `workspace` column and back to the handler. The queue itself is tested in the kit (frameer/go/jobs).
package jobs

import (
	"context"
	"sync/atomic"
	"testing"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/testutil"
)

func TestTheWorkspaceRoundTripsThroughTheKit(t *testing.T) {
	app := testutil.NewApp(t)
	m := New(app, 2)
	m.PollInterval = 20 * time.Millisecond
	if Get(app) == nil || Get(app).Manager != m.Manager {
		t.Fatal("Get does not return the manager New made")
	}

	var got atomic.Value
	m.Register("thumbnail", func(_ context.Context, j Job) error {
		got.Store(j)
		return nil
	}, Options{})
	ctx := context.Background()
	if created, err := m.EnqueueSpec(ctx, Spec{Type: "thumbnail", Target: "a", Workspace: "ws1", Payload: `{"x":1}`}); err != nil || !created {
		t.Fatalf("EnqueueSpec: created=%v err=%v", created, err)
	}
	if _, err := Enqueue(ctx, app, time.Now(), Spec{Type: "other", Target: "b", Workspace: "ws2"}, nil); err != nil {
		t.Fatal(err)
	}
	if err := m.EnqueueNow(ctx, Spec{Type: "other", Target: "c", Workspace: "ws3"}); err != nil {
		t.Fatal(err)
	}
	for target, want := range map[string]string{"b": "ws2", "c": "ws3"} {
		var ws string
		if err := app.DB().NewQuery("SELECT workspace FROM jobs WHERE target = {:t}").Bind(dbx.Params{"t": target}).Row(&ws); err != nil || ws != want {
			t.Errorf("job %s: workspace %q (%v), want %q", target, ws, err, want)
		}
	}

	if err := m.Start(ctx); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(m.Stop)
	deadline := time.Now().Add(5 * time.Second)
	for got.Load() == nil && time.Now().Before(deadline) {
		time.Sleep(5 * time.Millisecond)
	}
	job, _ := got.Load().(Job)
	if job.Workspace != "ws1" || job.Target != "a" || job.Payload != `{"x":1}` || job.Attempt != 1 {
		t.Errorf("the handler got %+v", job)
	}
}
