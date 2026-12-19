// @file volatile.go
// @description The after-midnight recompute of formulas that read the clock: every hour, at five past, the bases whose computed fields are volatile (they call now() or today(), directly or through another formula) and where it is now the first hour of the day in the base's time zone get a `basecalc` job. So today() turns over shortly after midnight where the base lives, and now() refreshes once a day on the same schedule (and whenever its row is edited).
// Used by: RegisterJobs (the schedule), the tests.
package bases

import (
	"context"
	"fmt"
	"time"

	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/jobs"
)

// VolatileSchedule is the cron expression of the volatile recompute (server time): five past every hour, so every
// zone, including those with half-hour offsets, sees one run in its first hour after midnight.
const VolatileSchedule = "5 * * * *"

// EnqueueVolatile queues a recompute of every live base with volatile formulas where it is between midnight and one
// o'clock at now, and returns how many it queued. The volatile flag is written into the field config by the document
// hook, so the bases are found without reading their rows.
func EnqueueVolatile(app core.App, now time.Time) (int, error) {
	var bases []struct {
		ID   string `db:"id"`
		Zone string `db:"zone"`
	}
	err := app.DB().NewQuery(`SELECT id, COALESCE(json_extract(doc, '$.timeZone'), '') AS zone FROM items
		WHERE type = 'base' AND deleted = '' AND instr(doc, '"volatile":true') > 0`).All(&bases)
	if err != nil {
		return 0, fmt.Errorf("find bases with volatile formulas: %w", err)
	}
	queued := 0
	for _, b := range bases {
		loc := time.UTC
		if b.Zone != "" {
			if z, err := time.LoadLocation(b.Zone); err == nil {
				loc = z
			}
		}
		if now.In(loc).Hour() != 0 {
			continue
		}
		if _, err := jobs.Enqueue(context.Background(), app, now, jobs.Spec{Type: CalcJob, Target: b.ID}, nil); err != nil {
			return queued, fmt.Errorf("queue the recompute of %s: %w", b.ID, err)
		}
		queued++
	}
	return queued, nil
}
