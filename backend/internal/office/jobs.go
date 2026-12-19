// @file jobs.go
// @description Nightly cleanup of the editor's tables: expired locks and stale presence rows.
// Used by: internal/server (Setup).
//
// Expired locks already count as no lock when read; the job only keeps the tables small.
package office

import (
	"log"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/jobs"
	"drift/internal/officelock"
)

// RegisterJobs schedules the nightly purge.
func RegisterJobs(app core.App) {
	jobs.Every(app, "drift_office_purge", "50 3 * * *", func() error {
		now := time.Now()
		n, err := officelock.Purge(app, now)
		if err != nil {
			return err
		}
		if _, err := app.DB().NewQuery("DELETE FROM office_sessions WHERE ping < {:cutoff}").
			Bind(dbx.Params{"cutoff": officelock.Format(now.Add(-24 * time.Hour))}).Execute(); err != nil {
			return err
		}
		if n > 0 {
			log.Printf("[office] removed %d expired locks", n)
		}
		return nil
	})
}
