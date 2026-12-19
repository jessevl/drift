// @file retention.go
// @description Version retention: keep the newest N versions of a file or those from the last D days, whichever keeps more, plus labelled versions, the current one and the originals of photo edits.
// Used by: internal/server (the nightly schedule), tests (with a fake clock).
//
// Pruned versions release their blob reference. The bytes disappear later, when blob garbage collection finds the
// blob unreferenced after its grace period; that is also when the workspace's storageUsed shrinks.
package versions

import (
	"encoding/json"
	"fmt"
	"log"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/blobs"
	"drift/internal/doclog"
	"drift/internal/jobs"
)

// Defaults and bounds of the retention policy.
const (
	DefaultKeep = 20
	DefaultDays = 30
	maxKeep     = 1000
	maxDays     = 3650
)

// RetentionSchedule is a cron expression: every day at 03:50, after the trash purge and blob collection.
const RetentionSchedule = "50 3 * * *"

// Policy is how many versions, and for how many days, a file keeps.
type Policy struct {
	Keep int `json:"keep"`
	Days int `json:"days"`
	// PageDays caps automatic page snapshots (default 365; named ones stay) and KeepAllPages switches the cap off.
	PageDays     int  `json:"pageDays"`
	KeepAllPages bool `json:"keepAllPages"`
}

// PolicyOf reads the policy from a workspace's settings JSON. Missing or out-of-range values fall back to the
// defaults, so a bad setting never keeps less than one version.
func PolicyOf(settings string) Policy {
	p := Policy{Keep: DefaultKeep, Days: DefaultDays}
	p.PageDays, p.KeepAllPages = doclog.PagePolicyOf(settings)
	var s struct {
		Versions struct {
			Keep *int `json:"keep"`
			Days *int `json:"days"`
		} `json:"versions"`
	}
	if settings == "" || json.Unmarshal([]byte(settings), &s) != nil {
		return p
	}
	if k := s.Versions.Keep; k != nil && *k >= 1 && *k <= maxKeep {
		p.Keep = *k
	}
	if d := s.Versions.Days; d != nil && *d >= 0 && *d <= maxDays {
		p.Days = *d
	}
	return p
}

// Pruned counts what one retention run removed.
type Pruned struct {
	Versions int
}

// Prune applies every workspace's policy as of now.
func Prune(app core.App, now time.Time) (Pruned, error) {
	var spaces []struct {
		ID       string `db:"id"`
		Settings string `db:"settings"`
	}
	if err := app.DB().NewQuery("SELECT id, COALESCE(settings, '') AS settings FROM workspaces").All(&spaces); err != nil {
		return Pruned{}, fmt.Errorf("list workspaces: %w", err)
	}
	var total Pruned
	for _, ws := range spaces {
		n, err := pruneWorkspace(app, ws.ID, PolicyOf(ws.Settings), now)
		total.Versions += n
		if err != nil {
			return total, fmt.Errorf("prune versions of %s: %w", ws.ID, err)
		}
	}
	return total, nil
}

// candidateSQL selects the versions retention may delete: not labelled, not current, not the base of a photo edit
// (another version's editBase; the editor reopens that original with the recipe), older than the cutoff, and outside
// the newest Keep versions of their file. It walks idx_file_versions_item; the pin check seeks the partial index
// idx_file_versions_edit_base, whose condition it repeats verbatim.
const candidateSQL = `SELECT v.id, v.blob FROM file_versions v
	JOIN items i ON i.id = v.item
	WHERE i.workspace = {:ws} AND COALESCE(v.label, '') IN ('', 'Edited in the document editor') AND v.id != i.currentVersion AND v.created < {:cutoff}
	AND NOT EXISTS (SELECT 1 FROM file_versions p WHERE p.editBase = v.id AND p.editBase != '')
	AND (SELECT COUNT(*) FROM file_versions n
		WHERE n.item = v.item AND (n.created > v.created OR (n.created = v.created AND n.rowid > v.rowid))) >= {:keep}`

func pruneWorkspace(app core.App, workspace string, p Policy, now time.Time) (int, error) {
	cutoff := now.Add(-time.Duration(p.Days) * 24 * time.Hour).UTC().Format("2006-01-02 15:04:05.000Z")
	var doomed []struct {
		ID   string `db:"id"`
		Blob string `db:"blob"`
	}
	if err := app.DB().NewQuery(candidateSQL).Bind(dbx.Params{"ws": workspace, "cutoff": cutoff, "keep": p.Keep}).All(&doomed); err != nil {
		return 0, err
	}
	const batch = 500
	for start := 0; start < len(doomed); start += batch {
		part := doomed[start:min(start+batch, len(doomed))]
		err := app.RunInTransaction(func(tx core.App) error {
			refs := map[string]int64{}
			for _, v := range part {
				res, err := tx.DB().NewQuery("DELETE FROM file_versions WHERE id = {:id}").Bind(dbx.Params{"id": v.ID}).Execute()
				if err != nil {
					return err
				}
				if n, _ := res.RowsAffected(); n > 0 {
					refs[v.Blob]++
				}
			}
			for blob, n := range refs {
				if err := blobs.AdjustRef(tx, blob, -n, now); err != nil {
					return err
				}
			}
			return nil
		})
		if err != nil {
			return start, err
		}
	}
	return len(doomed), nil
}

// RegisterJobs schedules the nightly retention run.
func RegisterJobs(app core.App) {
	jobs.Every(app, "drift_version_retention", RetentionSchedule, func() error {
		res, err := Prune(app, time.Now())
		if res.Versions > 0 {
			log.Printf("[versions] pruned %d old versions", res.Versions)
		}
		return err
	})
}
