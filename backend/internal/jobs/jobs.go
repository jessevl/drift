// @file jobs.go
// @description Drift's binding of the kit's durable job queue (frameer/go/jobs): the scope column is `workspace`, and every run releases memory once its slot is free.
// Used by: thumbnails, garbage collection, the trash purge, copy, snapshots, extract, archive, bases, compass and the server (RegisterRoutes).
//
// The queue, its retries, progress, Every and the status route are the kit's. This file keeps Drift's names, so a
// job's scope stays `Job.Workspace` and `Spec.Workspace` for every caller.
package jobs

import (
	"context"
	"time"

	"ganigeorgiev.com/pocketbase/pocketbase/apis"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"
	kitjobs "github.com/jessevl/frameer/go/jobs"

	"drift/internal/memory"
	"drift/internal/workspaces"
)

// config binds the kit to the `workspace` column; a decode or an inference leaves garbage, so every run gives it back
// once the burst of jobs ends.
var config = kitjobs.Config{Scope: "workspace", AfterRun: memory.ReleaseSoon}

type (
	// Options tune one job type (Concurrency, MaxAttempts, Priority).
	Options = kitjobs.Options
	// Progress is how far a running job has come.
	Progress = kitjobs.Progress
	// Status is the public view of a job (GET /api/jobs/{id}).
	Status = kitjobs.Status
)

// Handler runs one job. Returning an error schedules a retry (or fails the job after MaxAttempts).
type Handler func(ctx context.Context, job Job) error

// Job is a claimed job as handlers see it; Workspace is the kit's Scope.
type Job struct {
	ID        string
	Type      string
	Target    string
	Workspace string
	Payload   string // raw JSON, may be empty
	Attempt   int    // 1 for the first run
}

// Spec describes a job to enqueue.
type Spec struct {
	// ID is optional; callers that must hand the job's id to a client choose it (a PocketBase record id).
	ID        string
	Type      string
	Target    string
	Workspace string
	Payload   string // raw JSON, optional
	RunAfter  time.Time
}

func (s Spec) kit() kitjobs.Spec {
	return kitjobs.Spec{ID: s.ID, Type: s.Type, Target: s.Target, Scope: s.Workspace, Payload: s.Payload, RunAfter: s.RunAfter}
}

// Manager is the kit's manager with Drift's Job and Spec. Enqueue, Poke, Start, Stop, Prune, SetProgress, ProgressOf
// and the tunables (Now, PollInterval, BackoffBase) come from the embedded kit manager.
type Manager struct{ *kitjobs.Manager }

// New creates the manager and makes it reachable through Get. workers is the global concurrency cap.
func New(app core.App, workers int) *Manager { return &Manager{kitjobs.New(app, workers, config)} }

// Get returns the manager created for the app, or nil.
func Get(app core.App) *Manager {
	if k := kitjobs.Get(app); k != nil {
		return &Manager{k}
	}
	return nil
}

// Register adds the handler for a job type. Call before Start.
func (m *Manager) Register(jobType string, h Handler, opts Options) {
	m.Manager.Register(jobType, func(ctx context.Context, j kitjobs.Job) error {
		return h(ctx, Job{ID: j.ID, Type: j.Type, Target: j.Target, Workspace: j.Scope, Payload: j.Payload, Attempt: j.Attempt})
	}, opts)
}

// EnqueueSpec is Enqueue with a workspace and payload.
func (m *Manager) EnqueueSpec(ctx context.Context, s Spec) (bool, error) {
	return m.Manager.EnqueueSpec(ctx, s.kit())
}

// EnqueueNow queues the job, or moves a pending one with the same type and target to now with the spec's payload.
func (m *Manager) EnqueueNow(ctx context.Context, s Spec) error {
	return m.Manager.EnqueueNow(ctx, s.kit())
}

// Enqueue inserts a job through any app (including a transaction app, so the job commits or rolls back with the
// caller's work). Duplicates of a pending (type, target) are a no-op. poke, if given, wakes workers.
func Enqueue(ctx context.Context, app core.App, now time.Time, s Spec, poke func()) (bool, error) {
	return config.Enqueue(ctx, app, now, s.kit(), poke)
}

// Every runs fn on the cron expression once the server is serving; errors and panics are logged, never fatal.
func Every(app core.App, name, cron string, fn func() error) { kitjobs.Every(app, name, cron, fn) }

// UserJobTypes are the job types a client may follow.
var UserJobTypes = map[string]bool{"copy": true, "zip_compress": true, "zip_extract": true, "linked_copy": true}

// RegisterRoutes binds GET /api/jobs/{id}: only workspace members, and only for job types made on behalf of a user.
func RegisterRoutes(r *router.Router[*core.RequestEvent]) {
	config.RegisterRoutes(r, func(e *core.RequestEvent, job kitjobs.Row) error {
		if !UserJobTypes[job.Type] || job.Scope == "" {
			return kitjobs.NotFound()
		}
		_, err := workspaces.RequireMember(e, job.Scope, workspaces.RoleMember)
		return err
	}).Bind(apis.RequireAuth("users"))
}
