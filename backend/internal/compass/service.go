// @file service.go
// @description The Compass service of one Drift server: the client for the configured address, the capabilities read at start, every 10 minutes and after a `503 loading`, the features they allow, and the background queue (the `compass` job per workspace, woken a little after uploads and edits, and the night backlog). Without Compass every feature is simply absent and Drift works as it always did.
// Used by: internal/server (wiring, start), the routes, the faces analyser, the extract and analyze hooks.
package compass

import (
	"context"
	"log"
	"sync"
	"time"

	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/blobs"
	"drift/internal/jobs"
)

// CapsEvery is how often the capabilities are read again.
const CapsEvery = 10 * time.Minute

// RetryEvery is how often the capabilities are read again while Compass does not answer or is still loading a model.
const RetryEvery = 15 * time.Second

// WakeAfter is how long after an upload or an edit the workspace's background run starts, so a batch is read in one run
// and a page being typed is not embedded per keystroke.
const WakeAfter = 45 * time.Second

const storeKey = "drift.compass"

// Service owns Compass for one app.
type Service struct {
	App   core.App
	Jobs  *jobs.Manager
	Store *blobs.Store
	Now   func() time.Time
	// EnvURL and EnvToken come from DRIFT_COMPASS_URL and DRIFT_COMPASS_TOKEN; set, they win over Settings and are locked.
	EnvURL, EnvToken string

	mu      sync.RWMutex
	client  *Client
	stored  Stored
	caps    Caps
	capsOK  bool
	capsErr string
	capsAt  time.Time

	dirtyMu sync.Mutex
	dirty   map[string]bool

	// Ready is called when what Compass supports changed: it answers after it did not, or a model it was loading (faces,
	// say) became ready. People queues its scans.
	Ready func()

	index   *vectorIndex
	matches matchCache
}

// New creates the service and makes it reachable through Get.
func New(app core.App, manager *jobs.Manager, store *blobs.Store, envURL, envToken string) *Service {
	s := &Service{App: app, Jobs: manager, Store: store, Now: time.Now, EnvURL: envURL, EnvToken: envToken, dirty: map[string]bool{}, index: newVectorIndex()}
	app.Store().Set(storeKey, s)
	return s
}

// Get returns the service created for the app, or nil.
func Get(app core.App) *Service {
	s, _ := app.Store().Get(storeKey).(*Service)
	return s
}

// Locked reports whether the address comes from the environment (Settings shows it filled and locked).
func (s *Service) Locked() bool { return s.EnvURL != "" }

// Reload reads the settings and replaces the client. It does not read the capabilities.
func (s *Service) Reload() {
	st := loadStored(s.App)
	u, tok := st.URL, st.Token
	if s.EnvURL != "" {
		u, tok = s.EnvURL, s.EnvToken
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.stored = st
	if u == "" {
		s.client, s.capsOK, s.caps, s.capsErr = nil, false, Caps{}, ""
		return
	}
	if s.client == nil || s.client.URL != u || s.client.Token != tok {
		s.client, s.capsOK, s.caps, s.capsErr = NewClient(u, tok), false, Caps{}, ""
	}
}

// Client is the configured client, or nil.
func (s *Service) Client() *Client {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.client
}

// Caps returns the last capabilities and whether Compass answered them.
func (s *Service) Caps() (Caps, bool) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.caps, s.capsOK
}

// Refresh reads the capabilities now. When an embedding model changed, the night backlog embeds everything again.
func (s *Service) Refresh(ctx context.Context) error {
	c := s.Client()
	if c == nil {
		return nil
	}
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	caps, err := c.Capabilities(ctx)
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.client != c {
		return err // the settings changed meanwhile
	}
	s.capsAt = s.Now()
	if err != nil {
		s.capsOK, s.capsErr = false, err.Error()
		return err
	}
	before := supported(s.caps, s.capsOK)
	s.caps, s.capsOK, s.capsErr = caps, true, ""
	if supported(caps, true) != before && s.Ready != nil {
		go s.Ready()
	}
	return nil
}

// supported is the set of features capabilities serve, as a comparable bit set (none when Compass did not answer).
func supported(caps Caps, ok bool) uint {
	var set uint
	if !ok {
		return 0
	}
	for i, f := range append(append([]string{}, Switchable...), FeatureFaces) {
		if caps.Supports(f) {
			set |= 1 << i
		}
	}
	return set | 1<<(len(Switchable)+1) // Compass answers, even when it serves nothing yet
}

// Enabled reports whether a feature may show: Compass answers, lists what it needs, and the owner left it on.
func (s *Service) Enabled(feature string) bool {
	if s == nil {
		return false
	}
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.client != nil && s.capsOK && s.caps.Supports(feature) && !s.stored.isOff(feature)
}

// Pending reports whether Compass is configured but not ready: it did not answer, or it is still loading a model. The
// app asks again soon instead of waiting for its ten-minute refresh.
func (s *Service) Pending() bool {
	if s == nil {
		return false
	}
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.client != nil && (!s.capsOK || len(s.caps.Loading) > 0)
}

// Features lists the features that may show now.
func (s *Service) Features() []string {
	out := []string{}
	for _, f := range append(append([]string{}, Switchable...), FeatureFaces) {
		if s.Enabled(f) {
			out = append(out, f)
		}
	}
	// The panel's other kinds follow the rewrite switch.
	return append(out, s.writeFeatures()...)
}

// noteFailure re-reads the capabilities soon after Compass said it is loading.
func (s *Service) noteFailure(err error) {
	if IsLoading(err) {
		go func() { _ = s.Refresh(context.Background()) }()
	}
}

// Start reads the capabilities, re-reads them every 10 minutes and flushes the woken workspaces into jobs.
func (s *Service) Start(ctx context.Context) {
	s.Reload()
	go func() {
		if err := s.Refresh(ctx); err != nil {
			log.Printf("[compass] capabilities: %v", err)
		}
		caps := time.NewTicker(CapsEvery)
		wake := time.NewTicker(WakeAfter)
		retry := time.NewTicker(RetryEvery)
		defer caps.Stop()
		defer wake.Stop()
		defer retry.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-caps.C:
				_ = s.Refresh(ctx)
				s.index.sweep(time.Now())
			case <-retry.C:
				// Compass that was not ready at start (or is loading a model) is picked up within seconds, not after ten minutes.
				if s.Pending() {
					_ = s.Refresh(ctx)
				}
			case <-wake.C:
				s.flush()
			}
		}
	}()
}

// Wake marks a workspace as having new or changed things to read; the next flush queues its background run.
func (s *Service) Wake(workspace string) {
	if s == nil || workspace == "" {
		return
	}
	s.dirtyMu.Lock()
	s.dirty[workspace] = true
	s.dirtyMu.Unlock()
}

func (s *Service) flush() {
	s.dirtyMu.Lock()
	wss := s.dirty
	s.dirty = map[string]bool{}
	s.dirtyMu.Unlock()
	if len(wss) == 0 || s.Client() == nil {
		return
	}
	for ws := range wss {
		if err := s.enqueue(ws, false, false); err != nil {
			log.Printf("[compass] queue %s: %v", ws, err)
		}
	}
}

// sinceCaps is how long ago the capabilities were last read (or tried).
func (s *Service) sinceCaps() time.Duration {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.Now().Sub(s.capsAt)
}
