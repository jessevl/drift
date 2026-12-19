// @file backlog.go
// @description The `compass` job: one background run per workspace that reads what changed: photos for picture search and names and text for search by meaning (embed.go). Woken shortly after uploads and edits, it reads only what changed in the last two days; the night run (01:30–06:00 server time) works through everything else, and again after Compass's embedding model changed. Every call is `X-Priority: later` and the client sends one at a time; a busy or missing Compass ends the run and it tries again later. Nobody waits for any of it.
// Used by: service.go (Wake, flush), routes.go ("Catch up now"), internal/server (jobs, schedule).
package compass

import (
	"context"
	"encoding/json"
	"errors"
	"log"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/jobs"
)

// JobType is the background run's job type; its target is the workspace.
const JobType = "compass"

// runSlice is how long one run works before it queues its continuation, so other jobs get a turn.
const runSlice = 2 * time.Minute

// RecentWindow is how far back a daytime run looks: what was uploaded or edited lately.
const RecentWindow = 48 * time.Hour

// settle keeps a page that is being typed from being embedded until it rests.
const settle = 2 * time.Minute

// The night window of the backlog, server time.
const (
	NightStart = 1
	NightEnd   = 6
)

type runPayload struct {
	// All reads everything, not only what changed lately (the night run, "Catch up now").
	All bool `json:"all,omitempty"`
	// Force runs the whole backlog outside the night ("Catch up now").
	Force bool `json:"force,omitempty"`
}

// RegisterJobs adds the handler: one run at a time across workspaces, below the thumbnails and People.
func (s *Service) RegisterJobs(m *jobs.Manager) {
	m.Register(JobType, s.run, jobs.Options{Concurrency: 1, MaxAttempts: 3, Priority: -20})
}

// Schedule queues the night backlog of every workspace.
func (s *Service) Schedule() {
	jobs.Every(s.App, "drift_compass_night", "30 1 * * *", func() error { return s.enqueueAll(false) })
}

// enqueueAll queues the whole backlog of every workspace (the night run, or now when forced).
func (s *Service) enqueueAll(force bool) error {
	if s.Client() == nil {
		return nil
	}
	var wss []string
	if err := s.App.DB().NewQuery(`SELECT id FROM workspaces`).Column(&wss); err != nil {
		return err
	}
	for _, ws := range wss {
		if err := s.enqueue(ws, true, force); err != nil {
			return err
		}
	}
	return nil
}

// enqueue queues a workspace's run. A wider run (all, force) replaces a pending narrower one.
func (s *Service) enqueue(workspace string, all, force bool) error {
	if s.Jobs == nil {
		return nil
	}
	payload := ""
	if all {
		b, _ := json.Marshal(runPayload{All: true, Force: force})
		payload = string(b)
		return s.Jobs.EnqueueNow(context.Background(), jobs.Spec{Type: JobType, Target: workspace, Workspace: workspace, Payload: payload})
	}
	_, err := s.Jobs.EnqueueSpec(context.Background(), jobs.Spec{Type: JobType, Target: workspace, Workspace: workspace})
	return err
}

func inNight(t time.Time) bool { return t.Hour() >= NightStart && t.Hour() < NightEnd }

// cursor is where a step of a run got to (newest first), so items it skipped are not picked again in the same run.
type cursor struct {
	Updated string
	ID      string
}

func (c *cursor) where(params dbx.Params) string {
	if c.ID == "" {
		return ""
	}
	params["cu"], params["ci"] = c.Updated, c.ID
	return " AND (updated, id) < ({:cu}, {:ci})"
}

// errStop ends a run quietly: Compass is busy, loading or unreachable; the run is queued again later.
var errStop = errors.New("compass unavailable")

// stopOn turns a call's error into errStop when Compass itself is the trouble (Retry), or nil when only this input
// failed: the caller records it and moves on.
func (s *Service) stopOn(err error) error {
	if err == nil {
		return nil
	}
	s.noteFailure(err)
	if Retry(err) {
		return errStop
	}
	return nil
}

// RunWorkspace runs a workspace's background work now, in the caller's goroutine (tests; the job runs it otherwise).
func (s *Service) RunWorkspace(ctx context.Context, workspace string, all bool) error {
	b, _ := json.Marshal(runPayload{All: all, Force: all})
	return s.run(ctx, jobs.Job{Type: JobType, Target: workspace, Payload: string(b)})
}

func (s *Service) run(ctx context.Context, job jobs.Job) error {
	ws := job.Target
	var p runPayload
	_ = json.Unmarshal([]byte(job.Payload), &p)
	c := s.Client()
	if c == nil {
		return nil
	}
	if _, ok := s.Caps(); !ok {
		if err := s.Refresh(ctx); err != nil {
			return s.requeue(ws, p, s.Now().Add(10*time.Minute))
		}
	}
	since := ""
	if !p.All {
		since = s.Now().Add(-RecentWindow).UTC().Format("2006-01-02 15:04:05.000Z")
	}
	started := s.Now()
	steps := []struct {
		on  string
		run func(context.Context, *Client, string, string, *cursor) (int, error)
		cur cursor
	}{
		{on: FeaturePictures, run: s.picturesStep},
		{on: FeatureMeaning, run: s.textStep},
	}
	for {
		if p.All && !p.Force && !inNight(s.Now()) {
			return nil // the next night goes on
		}
		if ctx.Err() != nil || s.Now().Sub(started) > runSlice {
			return s.requeue(ws, p, time.Time{})
		}
		did := 0
		for i := range steps {
			if !s.Enabled(steps[i].on) {
				continue
			}
			n, err := steps[i].run(ctx, c, ws, since, &steps[i].cur)
			if errors.Is(err, errStop) {
				return s.requeue(ws, p, s.Now().Add(5*time.Minute))
			}
			if err != nil {
				log.Printf("[compass] %s of %s: %v", steps[i].on, ws, err)
				continue
			}
			did += n
		}
		if did == 0 {
			// Something written in the last two minutes is left until it rests: come back for it then, not at night.
			if s.Enabled(FeatureMeaning) && s.unsettled(ws) {
				return s.requeue(ws, p, s.Now().Add(settle))
			}
			return nil
		}
	}
}

// unsettled says whether something was written too recently to be embedded yet.
func (s *Service) unsettled(ws string) bool {
	var n int
	_ = s.App.DB().NewQuery(`SELECT COUNT(*) FROM (SELECT 1 FROM items WHERE ` + textCondition + ` AND updated > {:rested} LIMIT 1)`).
		Bind(dbx.Params{"ws": ws, "rested": s.Now().Add(-settle).UTC().Format("2006-01-02 15:04:05.000Z")}).Row(&n)
	return n > 0
}

func (s *Service) requeue(ws string, p runPayload, at time.Time) error {
	if s.Jobs == nil {
		return nil
	}
	b, _ := json.Marshal(p)
	_, err := s.Jobs.EnqueueSpec(context.Background(), jobs.Spec{Type: JobType, Target: ws, Workspace: ws, Payload: string(b), RunAfter: at})
	return err
}
