// @file thin.go
// @description Thinning of page snapshots: the pure Keep function (which snapshots survive) and the nightly job that applies it.
// Used by: triggers.go (the scheduled job), tests (with a fake clock).
//
// Keep: everything from the last 24 hours; one per clock hour for the previous 7 days; one per day for the previous
// 30 days; one per ISO week after that, until the cap (365 days by default, configurable per workspace, can be off).
// Always kept: named snapshots, restore points younger than 30 days, the latest snapshot and the first one.
package doclog

import (
	"context"
	"encoding/json"
	"fmt"
	"sort"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

// ThinSchedule is a cron expression: every day at 04:10, after the file-version retention (03:50).
const ThinSchedule = "10 4 * * *"

// Defaults of the page history policy.
const (
	DefaultPageDays = 365
	maxPageDays     = 3650
)

// thinBatch and thinBudget bound one batch of the nightly job: 100 items, and the job yields the database after
// the budget so it never starves the editors.
const (
	thinBatch  = 100
	thinBudget = 5 * time.Second
)

// Policy parameterises Keep.
type Policy struct {
	// Recent keeps everything younger than this (24h).
	Recent time.Duration
	// Hourly keeps one per clock hour up to this age (7 days).
	Hourly time.Duration
	// Daily keeps one per day up to this age (30 days).
	Daily time.Duration
	// Cap drops automatic snapshots older than this; zero keeps the weekly ones forever.
	Cap time.Duration
	// RestorePointKeep is how long restore points are protected (30 days).
	RestorePointKeep time.Duration
	// Loc defines clock hours, days and weeks (UTC when nil).
	Loc *time.Location
}

// DefaultPolicy is the policy of the design with the given cap in days (0 = keep all).
func DefaultPolicy(capDays int) Policy {
	return Policy{
		Recent: 24 * time.Hour, Hourly: 7 * 24 * time.Hour, Daily: 30 * 24 * time.Hour,
		Cap: time.Duration(capDays) * 24 * time.Hour, RestorePointKeep: 30 * 24 * time.Hour,
	}
}

// Snap is the part of a snapshot that thinning looks at.
type Snap struct {
	ID      string
	Created time.Time
	Kind    string
}

// Keep returns the ids of the snapshots to keep. It is pure: the same snapshots, clock and policy give the same answer,
// and applying it twice removes nothing more.
func Keep(snaps []Snap, now time.Time, p Policy) map[string]bool {
	keep := make(map[string]bool, len(snaps))
	if len(snaps) == 0 {
		return keep
	}
	sorted := append([]Snap(nil), snaps...)
	sort.SliceStable(sorted, func(i, j int) bool { return sorted[i].Created.Before(sorted[j].Created) })
	if len(sorted) <= 3 {
		for _, s := range sorted {
			keep[s.ID] = true
		}
		return keep
	}
	loc := p.Loc
	if loc == nil {
		loc = time.UTC
	}
	keep[sorted[0].ID], keep[sorted[len(sorted)-1].ID] = true, true

	newest := map[string]int{} // bucket -> index of the newest snapshot in it
	for i, s := range sorted {
		age := now.Sub(s.Created)
		switch {
		case s.Kind == KindNamed, s.Kind == KindRestorePoint && age < p.RestorePointKeep:
			keep[s.ID] = true
			continue
		case age < p.Recent:
			keep[s.ID] = true
			continue
		case p.Cap > 0 && age >= p.Cap:
			continue
		}
		c := s.Created.In(loc)
		var bucket string
		switch {
		case age < p.Hourly:
			bucket = c.Format("h 2006-01-02 15")
		case age < p.Daily:
			bucket = c.Format("d 2006-01-02")
		default:
			y, w := c.ISOWeek()
			bucket = fmt.Sprintf("w %d-%02d", y, w)
		}
		newest[bucket] = i // sorted ascending, so the last write wins
	}
	for _, i := range newest {
		keep[sorted[i].ID] = true
	}
	return keep
}

// PagePolicyOf reads the page history cap from a workspace's settings JSON (`versions.pageDays`, and
// `versions.keepAllPages` to switch the cap off). Missing or out-of-range values fall back to the default.
func PagePolicyOf(settings string) (days int, keepAll bool) {
	days = DefaultPageDays
	var s struct {
		Versions struct {
			PageDays     *int `json:"pageDays"`
			KeepAllPages bool `json:"keepAllPages"`
		} `json:"versions"`
	}
	if settings == "" || json.Unmarshal([]byte(settings), &s) != nil {
		return days, false
	}
	if d := s.Versions.PageDays; d != nil && *d >= 30 && *d <= maxPageDays {
		days = *d
	}
	return days, s.Versions.KeepAllPages
}

// Thinned counts what one run removed.
type Thinned struct {
	Items   int
	Removed int
}

// Thin applies the policy to every item with more than three snapshots, as of now.
func (t *Tracker) Thin(ctx context.Context, now time.Time) (Thinned, error) {
	var res Thinned
	var crowded []struct {
		Item      string `db:"item"`
		Workspace string `db:"workspace"`
		Settings  string `db:"settings"`
	}
	err := t.app.DB().NewQuery(`SELECT c.item AS item, i.workspace AS workspace, COALESCE(w.settings, '') AS settings
		FROM (SELECT item FROM doc_versions GROUP BY item HAVING COUNT(*) > 3) c
		JOIN items i ON i.id = c.item JOIN workspaces w ON w.id = i.workspace`).All(&crowded)
	if err != nil {
		return res, fmt.Errorf("find crowded histories: %w", err)
	}
	for start := 0; start < len(crowded); start += thinBatch {
		began := time.Now()
		for _, c := range crowded[start:min(start+thinBatch, len(crowded))] {
			if err := ctx.Err(); err != nil {
				return res, err
			}
			days, all := PagePolicyOf(c.Settings)
			if all {
				days = 0
			}
			n, err := t.thinItem(c.Item, now, DefaultPolicy(days))
			if err != nil {
				return res, err
			}
			res.Items++
			res.Removed += n
			if time.Since(began) > thinBudget {
				break // the rest of this batch waits for the next night; it is idempotent
			}
		}
	}
	return res, nil
}

func (t *Tracker) thinItem(item string, now time.Time, p Policy) (int, error) {
	var rows []struct {
		ID      string `db:"id"`
		Created string `db:"created"`
		Kind    string `db:"kind"`
	}
	if err := t.app.DB().NewQuery(`SELECT id, created, kind FROM doc_versions WHERE item = {:i} ORDER BY created, rowid`).
		Bind(dbx.Params{"i": item}).All(&rows); err != nil {
		return 0, err
	}
	snaps := make([]Snap, len(rows))
	for i, r := range rows {
		snaps[i] = Snap{ID: r.ID, Created: parseStamp(r.Created), Kind: r.Kind}
	}
	keep := Keep(snaps, now, p)
	var doomed []string
	for _, s := range snaps {
		if !keep[s.ID] {
			doomed = append(doomed, s.ID)
		}
	}
	if len(doomed) == 0 {
		return 0, nil
	}
	err := t.app.RunInTransaction(func(tx core.App) error { return Delete(tx, doomed, now) })
	return len(doomed), err
}
