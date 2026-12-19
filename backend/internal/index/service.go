// @file service.go
// @description When the index is written: every night, once in the background after start for what is missing or out of date, and when the server stops cleanly (within a time budget).
// Used by: internal/server (Setup, OnServe and OnTerminate).
//
// The nightly run rewrites every workspace, so a change the marks cannot see is corrected within a day. The run at
// shutdown writes only workspaces whose change mark moved (all of them when the item structure changed in this process:
// a rename, move, trash or restore), so a quiet stop writes nothing. Yard stops Drift before it takes a backup, which
// makes the index inside the backup match the backup.
package index

import (
	"context"
	"log"
	"sync"
	"time"

	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/jobs"
)

// NightlySchedule is when the index is rewritten: after the other nightly jobs (03:10 to 04:15), before the day starts.
const NightlySchedule = "30 4 * * *"

// DefaultBudget is how long the write at shutdown may take. When it does not finish, the previous files stay.
const DefaultBudget = 5 * time.Second

// Service owns the schedule of index writes.
type Service struct {
	App core.App
	// Budget limits the write at shutdown (default DefaultBudget).
	Budget time.Duration
	// Epoch returns a counter that moves whenever the item structure changes in this process (items.Epoch).
	Epoch func() uint64

	mu        sync.Mutex // one write at a time
	lastEpoch uint64     // the epoch when the last write started
	bgCancel  context.CancelFunc
	bgDone    chan struct{}
	serving   bool // Start was called: other commands (seed-drive, superuser) end without writing an index
}

// Register adds the nightly job and the shutdown write to the app. Start begins the background write; call it once
// the server is serving.
func Register(app core.App, epoch func() uint64) *Service {
	s := &Service{App: app, Budget: DefaultBudget, Epoch: epoch}
	if epoch != nil {
		s.lastEpoch = epoch()
	}
	jobs.Every(app, "drift_index", NightlySchedule, func() error {
		_, err := s.run(context.Background(), true)
		return err
	})
	app.OnTerminate().BindFunc(func(e *core.TerminateEvent) error {
		s.Shutdown()
		return e.Next()
	})
	return s
}

func (s *Service) epoch() uint64 {
	if s.Epoch == nil {
		return 0
	}
	return s.Epoch()
}

func (s *Service) run(ctx context.Context, force bool) (Result, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.lastEpoch = s.epoch()
	res, err := Write(ctx, s.App, Options{Force: force})
	if err == nil && (res.Written > 0 || res.Removed > 0) {
		log.Printf("[index] %d written, %d unchanged, %d removed", res.Written, res.Skipped, res.Removed)
	}
	return res, err
}

// Start writes, in the background, the index of every workspace that has none or whose index is out of date.
func (s *Service) Start() {
	s.serving = true
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	s.bgCancel, s.bgDone = cancel, done
	go func() {
		defer close(done)
		if _, err := s.run(ctx, false); err != nil && ctx.Err() == nil {
			log.Printf("[index] start: %v", err)
		}
	}()
}

// Shutdown writes the index of what changed, within the budget. It never fails the shutdown.
func (s *Service) Shutdown() {
	if !s.serving {
		return
	}
	if s.bgCancel != nil {
		s.bgCancel()
		<-s.bgDone
	}
	budget := s.Budget
	if budget <= 0 {
		budget = DefaultBudget
	}
	ctx, cancel := context.WithTimeout(context.Background(), budget)
	defer cancel()
	// A structure change in this process makes every workspace suspect; the marks decide otherwise.
	force := s.epoch() != s.lastEpoch
	if _, err := s.run(ctx, force); err != nil {
		log.Printf("[index] shutdown: %v; the previous index stays", err)
	}
}
