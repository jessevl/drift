// @file purge.go
// @description Daily job that permanently deletes trash older than the retention period.
// Used by: RegisterHooks.
package items

import (
	"fmt"
	"log"
	"time"

	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/jobs"
)

// purgeSchedule is a cron expression: every day at 03:15.
const purgeSchedule = "15 3 * * *"

func registerPurgeJob(app core.App) {
	// The scheduler only starts when the server serves, so tests and one-off commands never run it.
	jobs.Every(app, "drift_trash_purge", purgeSchedule, func() error {
		n, err := PurgeExpired(app, dbTime(now().Add(-TrashRetention*time.Second)))
		if err != nil {
			return fmt.Errorf("purged %d roots before failing: %w", n, err)
		}
		if n > 0 {
			log.Printf("[trash] purged %d expired items", n)
		}
		return nil
	})
}
