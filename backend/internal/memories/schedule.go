// @file schedule.go
// @description When memories are generated: a `memories` job per workspace (queued at start-up, nightly, and by a debounce five minutes after an upload batch of 20 or more photos finished extraction).
// Used by: internal/server (wiring), internal/extract (PhotoExtracted callback).
//
// The job target is the workspace id, so queuing twice while one is pending is a no-op.
package memories

import (
	"context"
	"log"
	"sync"
	"time"

	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/jobs"
)

// JobType is the job type name.
const JobType = "memories"

// NightlySchedule is the cron expression of the nightly run (server time).
const NightlySchedule = "10 3 * * *"

// RegisterJobs adds the generation handler to the job manager (low priority, one at a time).
func RegisterJobs(app core.App, m *jobs.Manager) {
	m.Register(JobType, func(_ context.Context, job jobs.Job) error {
		return Generate(app, job.Target, Now())
	}, jobs.Options{Concurrency: 1, MaxAttempts: 2, Priority: -10})
}

// Enqueue queues a generation for a workspace.
func Enqueue(ctx context.Context, m *jobs.Manager, workspace string) error {
	_, err := m.EnqueueSpec(ctx, jobs.Spec{Type: JobType, Target: workspace, Workspace: workspace})
	return err
}

// EnqueueAll queues a generation for every workspace that holds photos or videos.
func EnqueueAll(ctx context.Context, app core.App, m *jobs.Manager) error {
	var ids []string
	err := app.DB().NewQuery(`SELECT w.id FROM workspaces w WHERE EXISTS (
			SELECT 1 FROM items i WHERE i.workspace = w.id AND i.type = 'file' AND (i.mime LIKE 'image/%' OR i.mime LIKE 'video/%') AND i.deleted = '')
		ORDER BY w.id`).Column(&ids)
	if err != nil {
		return err
	}
	for _, id := range ids {
		if err := Enqueue(ctx, m, id); err != nil {
			return err
		}
	}
	return nil
}

// Schedule queues a run for every workspace with media now (days change while the server is down) and nightly.
func Schedule(app core.App, m *jobs.Manager) {
	jobs.Every(app, "drift_memories", NightlySchedule, func() error { return EnqueueAll(context.Background(), app, m) })
	app.OnServe().BindFunc(func(e *core.ServeEvent) error {
		go func() {
			if err := EnqueueAll(context.Background(), app, m); err != nil {
				log.Printf("[memories] start-up run: %v", err)
			}
		}()
		return e.Next()
	})
}

// Debouncer turns a stream of "a photo was extracted" notes into one generation per upload batch: once a workspace saw
// Threshold notes, the run fires Delay after the last note.
type Debouncer struct {
	Delay     time.Duration
	Threshold int
	// Window is how long notes below the threshold are remembered.
	Window time.Duration
	fire   func(workspace string)

	mu    sync.Mutex
	state map[string]*batch
}

type batch struct {
	count int
	first time.Time
	timer *time.Timer
}

// NewDebouncer returns the production setting: 20 photos, five minutes.
func NewDebouncer(fire func(workspace string)) *Debouncer {
	return &Debouncer{Delay: 5 * time.Minute, Threshold: 20, Window: time.Hour, fire: fire, state: map[string]*batch{}}
}

// Note records one extracted photo or video of a workspace.
func (d *Debouncer) Note(workspace string) {
	d.mu.Lock()
	defer d.mu.Unlock()
	b := d.state[workspace]
	if b == nil || (b.timer == nil && time.Since(b.first) > d.Window) {
		b = &batch{first: time.Now()}
		d.state[workspace] = b
	}
	b.count++
	if b.count < d.Threshold {
		return
	}
	if b.timer != nil {
		b.timer.Stop()
	}
	b.timer = time.AfterFunc(d.Delay, func() {
		d.mu.Lock()
		delete(d.state, workspace)
		d.mu.Unlock()
		d.fire(workspace)
	})
}

// Pending reports whether a run is waiting for a workspace (tests).
func (d *Debouncer) Pending(workspace string) bool {
	d.mu.Lock()
	defer d.mu.Unlock()
	b := d.state[workspace]
	return b != nil && b.timer != nil
}
