// @file service.go
// @description The linked-folder service: configuration, the pieces it borrows (uploads, thumbnails, jobs) and registration of routes, jobs and the hourly index refresh.
// Used by: internal/server.
package linked

import (
	"sync"
	"time"

	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/jobs"
	"drift/internal/thumbs"
	"drift/internal/uploads"
)

// Service serves the linked folders of one app.
type Service struct {
	App     core.App
	Folders []Folder
	Uploads *uploads.Service
	Gen     *thumbs.Generator
	// CacheDir holds thumbnails (pb_data/linked-cache): state, rebuildable, never the source of anything.
	CacheDir string
	Jobs     *jobs.Manager
	// Now is the clock (tests replace it).
	Now func() time.Time

	mu      sync.Mutex
	indexes map[string]*nameIndex
	thumbs  chan struct{} // bounds concurrent thumbnail generation
	// afterFile is called after each file of a copy job (tests interrupt a copy here).
	afterFile func(done int) error
}

func (s *Service) now() time.Time {
	if s.Now != nil {
		return s.Now()
	}
	return time.Now()
}

// RegisterJobs registers the Copy into Drive job and the hourly index refresh. It does nothing without folders.
func (s *Service) RegisterJobs(m *jobs.Manager) {
	s.Jobs = m
	m.Register(CopyJob, s.runCopy, jobs.Options{Concurrency: 1, MaxAttempts: 3, Priority: 5})
	if len(s.Folders) == 0 {
		return
	}
	jobs.Every(s.App, "drift_linked_index", "17 * * * *", s.ReindexAll)
	go s.ReindexAll()
}
