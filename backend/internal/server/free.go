// @file free.go
// @description Registers the job that frees the space of what was deleted for good.
// Used by: server.go.
package server

import (
	"context"
	"log"

	"drift/internal/blobs"
	"drift/internal/jobs"
)

// registerFree adds the job. Someone waits for the space (an upload may be stopped on a full storage), so it goes
// before thumbnails and the other background work, of which thousands may be queued.
func registerFree(m *jobs.Manager, store *blobs.Store) {
	m.Register(blobs.FreeJob, func(ctx context.Context, _ jobs.Job) error {
		n, again, err := store.Free(ctx)
		if n > 0 {
			log.Printf("[blobs] freed %d deleted blobs", n)
		}
		if err != nil || again.IsZero() {
			return err
		}
		target := blobs.FreeNow
		if again.After(store.Now()) {
			target = blobs.FreeLater
		}
		_, err = m.Enqueue(ctx, blobs.FreeJob, target, again)
		return err
	}, jobs.Options{Concurrency: 1, MaxAttempts: 3, Priority: 1})
}
