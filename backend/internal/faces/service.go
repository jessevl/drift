// @file service.go
// @description The People service of one app: the face analyser (Compass, when it offers faces), the four jobs (`faces`, the per-workspace scan; `faces-cluster`; `faces-learn`; `faces-purge`), their schedule, and the thresholds that turn similarities into people.
// Used by: internal/server (wiring, the analyze job's faces step), the routes in this package.
package faces

import (
	"context"
	"log"
	"sync"
	"sync/atomic"
	"time"

	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/blobs"
	"drift/internal/jobs"
	"drift/internal/realtime"
)

// Job types.
// ClusterSettle is how long after new faces from uploads the grouping runs, so a batch of uploads is grouped once.
const ClusterSettle = 2 * time.Minute

// groupShare is how many times its own duration a grouping waits at least after new faces.
const groupShare = 10

// LearnSettle is how long after a name, a confirmation or a merge the learning job runs, so naming ten faces in a row
// is learned from once, a few seconds after the last answer.
const LearnSettle = 5 * time.Second

const (
	JobScan    = "faces"
	JobCluster = "faces-cluster"
	JobLearn   = "faces-learn"
	JobPurge   = "faces-purge"
)

// Thresholds on the cosine similarity of SFace embeddings (those of the grouping are in grouping.go). OpenCV's published match threshold for SFace is 0.363;
// the automatic one is stricter, because a wrong automatic match is worse than a question in the review queue.
const (
	// AssignThreshold adds a new face to a named person on its own (against the person's centre).
	AssignThreshold = 0.5
	// ReviewThreshold asks "Is this Ana?" in the review queue.
	ReviewThreshold = 0.36
	// AssignMargin is how much closer a face must be to that person than to anybody else.
	AssignMargin = 0.05
	// MinQuality keeps small or blurry faces out of automatic matches and groups (they can still be reviewed).
	MinQuality = 0.4
	// ClusterAfter new faces queues a grouping during a long scan, before the scan ends.
	ClusterAfter = 500
	// MinSuggested is the smallest group shown as a suggested person.
	MinSuggested = 3
)

// Service owns People for one app.
type Service struct {
	App   core.App
	Store *blobs.Store
	Jobs  *jobs.Manager
	Now   func() time.Time
	// Analyzer replaces Compass (tests).
	Analyzer Analyzer
	// Compass returns the analyser of the configured Compass, or nil while there is none or it offers no faces.
	Compass func() Analyzer
	// ImageVector keeps the image-space vector a faces call brought along (picture search).
	ImageVector func(workspace, item, version, model string, vec []float32)
	// Changed is called after people or faces of a workspace changed (smart folders with a person rule are stale).
	Changed func(workspace string)
	// groupMu keeps the grouping and the learning job from rewriting the same faces at once.
	groupMu sync.Mutex
	// grouped is how long the last grouping took (a time.Duration).
	grouped atomic.Int64
}

const storeKey = "drift.faces"

// New creates the service and makes it reachable through Get.
func New(app core.App, store *blobs.Store, manager *jobs.Manager) *Service {
	s := &Service{App: app, Store: store, Jobs: manager, Now: time.Now}
	app.Store().Set(storeKey, s)
	return s
}

// Get returns the service created for the app, or nil.
func Get(app core.App) *Service {
	s, _ := app.Store().Get(storeKey).(*Service)
	return s
}

// RegisterJobs adds the four handlers: low priority, one at a time each (face work is CPU heavy).
func (s *Service) RegisterJobs(m *jobs.Manager) {
	m.Register(JobScan, s.runScan, jobs.Options{Concurrency: 1, MaxAttempts: 3, Priority: -15})
	m.Register(JobCluster, s.runCluster, jobs.Options{Concurrency: 1, MaxAttempts: 2, Priority: -15})
	m.Register(JobLearn, s.runLearn, jobs.Options{Concurrency: 1, MaxAttempts: 2, Priority: -10})
	m.Register(JobPurge, s.runPurge, jobs.Options{Concurrency: 1, MaxAttempts: 5, Priority: -5})
}

// Schedule queues the nightly grouping of every workspace with People on (server time, inside the night window).
func (s *Service) Schedule() {
	jobs.Every(s.App, "drift_faces_cluster", "15 4 * * *", func() error {
		wss, err := enabledWorkspaces(s.App)
		if err != nil {
			return err
		}
		for _, ws := range wss {
			if err := s.enqueue(JobCluster, ws, time.Time{}, ""); err != nil {
				return err
			}
		}
		return nil
	})
}

// Start queues a scan for every workspace with People on (it continues where it stopped, or waits for the night) and a
// grouping, so faces grouped by an older version are sorted by the rules of this one.
func (s *Service) Start() {
	s.startScans()
	wss, err := enabledWorkspaces(s.App)
	if err != nil {
		return // startScans said so
	}
	for _, ws := range wss {
		if err := s.groupSoon(ws); err != nil {
			log.Printf("[faces] queue grouping of %s: %v", ws, err)
		}
	}
}

func (s *Service) startScans() {
	wss, err := enabledWorkspaces(s.App)
	if err != nil {
		log.Printf("[faces] list workspaces: %v", err)
		return
	}
	for _, ws := range wss {
		if err := s.ensureScan(ws); err != nil {
			log.Printf("[faces] queue scan of %s: %v", ws, err)
		}
	}
}

// CompassChanged queues the scans when Compass became available (or came back).
func (s *Service) CompassChanged() { s.startScans() }

// analyzer returns the analyser to use now; nil while Compass is missing or offers no faces.
func (s *Service) analyzer() Analyzer {
	if s.Analyzer != nil {
		return s.Analyzer
	}
	if s.Compass == nil {
		return nil
	}
	return s.Compass()
}

// Available reports whether faces can be found now (Compass offers them).
func (s *Service) Available() bool { return s.analyzer() != nil }

func (s *Service) enqueue(jobType, target string, at time.Time, payload string) error {
	if s.Jobs == nil {
		return nil
	}
	_, err := s.Jobs.EnqueueSpec(context.Background(), jobs.Spec{Type: jobType, Target: target, Workspace: target, RunAfter: at, Payload: payload})
	return err
}

// startScanNow queues the workspace's scan to run right away. A pending scan that waits for the night is moved up (the
// queue would otherwise keep the old runAfter and the catch-up would sit there for hours); the job itself still
// applies the gate, unless force is set ("Analyse now").
func (s *Service) startScanNow(workspace string, force bool) error {
	if s.Jobs == nil {
		return nil
	}
	payload := ""
	if force {
		payload = `{"force":true}`
	}
	return s.Jobs.EnqueueNow(context.Background(), jobs.Spec{Type: JobScan, Target: workspace, Workspace: workspace, Payload: payload})
}

// groupSoon queues the grouping of the workspace for after the uploads have settled. The pending job is unique, so a
// batch of uploads is grouped once; where a grouping takes long it runs less often, to keep it a small share of the work.
func (s *Service) groupSoon(workspace string) error {
	wait := max(ClusterSettle, groupShare*time.Duration(s.grouped.Load()))
	return s.enqueue(JobCluster, workspace, s.Now().Add(wait), "")
}

// learnSoon queues the learning job of the workspace a few seconds from now. The pending job is unique per workspace,
// so a burst of answers shares one run that starts LearnSettle after the first of them.
func (s *Service) learnSoon(workspace string) {
	if err := s.enqueue(JobLearn, workspace, s.Now().Add(LearnSettle), ""); err != nil {
		log.Printf("[faces] queue learning of %s: %v", workspace, err)
	}
}

// peopleChanged tells open People pages of the workspace to reload (a background job changed what they show).
func (s *Service) peopleChanged(workspace string) {
	realtime.NotifyFolders(s.App, workspace, PeopleTopic(workspace))
}

// PeopleTopic is the realtime folder key of People pages: clients subscribe to "folders/people:<workspace>".
func PeopleTopic(workspace string) string { return "people:" + workspace }

func (s *Service) changed(workspace string) {
	if s.Changed != nil {
		s.Changed(workspace)
	}
}
