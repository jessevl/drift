// @file purge.go
// @description Turning People off: the `faces-purge` job deletes every face, embedding, person, scan mark, failure mark and notice of the workspace, then clears the purging flag. Deleting is idempotent, so a crash part-way is finished by the retry.
// Used by: service.go (the job handler), routes_settings.go (queues it).
package faces

import (
	"context"
	"fmt"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/jobs"
)

func (s *Service) runPurge(ctx context.Context, job jobs.Job) error {
	if err := Purge(s.App, job.Target); err != nil {
		return err
	}
	s.changed(job.Target)
	return nil
}

// Purge deletes all face data of a workspace (the settings row stays, switched off).
func Purge(app core.App, workspace string) error {
	return app.RunInTransaction(func(tx core.App) error {
		for _, q := range []string{
			`DELETE FROM faces WHERE workspace = {:ws}`,
			`DELETE FROM people WHERE workspace = {:ws}`,
			`DELETE FROM face_scans WHERE workspace = {:ws}`,
			`DELETE FROM face_notices WHERE workspace = {:ws}`,
			`DELETE FROM ai_failures WHERE workspace = {:ws} AND task = 'faces'`,
			`DELETE FROM jobs WHERE state = 'pending' AND type IN ('faces', 'faces-cluster') AND target = {:ws}`,
			`UPDATE face_settings SET enabled = 0, purging = 0, newFaces = 0 WHERE workspace = {:ws}`,
		} {
			if _, err := tx.DB().NewQuery(q).Bind(dbx.Params{"ws": workspace}).Execute(); err != nil {
				return fmt.Errorf("delete face data of %s: %w", workspace, err)
			}
		}
		return nil
	})
}
