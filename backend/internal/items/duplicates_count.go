// @file duplicates_count.go
// @description The number on the Duplicates row of the Photos pane: how many groups wait for review (identical, same photo and similar together), kept as a cached figure per workspace instead of being counted on every navigation.
// Used by: GET /api/duplicates/count (similar_routes.go).
//
// Counting groups walks the hash bands (SummarizeDuplicates, bounded by summaryGroupCap per kind), which is far too much
// work for a row that renders on every visit. So the figure is cached for duplicateCountTTL, a stale figure is still
// served while one background run (one per workspace at a time) refreshes it, and a workspace nobody opens costs
// nothing. A cache miss answers "not known yet" at once and starts the run; nothing waits on the scan.
package items

import (
	"sync"
	"time"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

// duplicateCountTTL is how long a counted figure is served without a refresh.
const duplicateCountTTL = 10 * time.Minute

// DuplicateCount is the row's figure. Groups is nil until the first count has finished.
type DuplicateCount struct {
	Groups *int `json:"groups"`
	// Capped says more groups exist than were counted.
	Capped bool `json:"capped"`
}

type countEntry struct {
	groups  int
	capped  bool
	at      time.Time
	running bool
	known   bool
}

var duplicateCounts = struct {
	sync.Mutex
	byWorkspace map[string]*countEntry
}{byWorkspace: map[string]*countEntry{}}

// countClock and countRun are replaced by tests.
var (
	countClock = time.Now
	countRun   = func(app core.App, workspace string) (int, bool, error) {
		s, err := SummarizeDuplicates(app, workspace)
		if err != nil {
			return 0, false, err
		}
		return s.Identical.Groups + s.Same.Groups + s.Similar.Groups, s.Capped, nil
	}
	// countDone is called after a background run ends (tests wait on it); nil in production.
	countDone func()
)

// CachedDuplicateCount returns the cached figure and, when it is missing or older than the TTL, starts one background
// refresh for the workspace.
func CachedDuplicateCount(app core.App, workspace string) DuplicateCount {
	duplicateCounts.Lock()
	defer duplicateCounts.Unlock()
	e := duplicateCounts.byWorkspace[workspace]
	if e == nil {
		e = &countEntry{}
		duplicateCounts.byWorkspace[workspace] = e
	}
	if !e.running && (!e.known || countClock().Sub(e.at) > duplicateCountTTL) {
		e.running = true
		go refreshDuplicateCount(app, workspace, e)
	}
	if !e.known {
		return DuplicateCount{}
	}
	n := e.groups
	return DuplicateCount{Groups: &n, Capped: e.capped}
}

func refreshDuplicateCount(app core.App, workspace string, e *countEntry) {
	n, capped, err := countRun(app, workspace)
	duplicateCounts.Lock()
	e.running = false
	if err == nil {
		e.groups, e.capped, e.known, e.at = n, capped, true, countClock()
	} else {
		e.at = countClock() // back off for a TTL rather than retrying a failing scan on every visit
	}
	duplicateCounts.Unlock()
	if countDone != nil {
		countDone()
	}
}

// ExpireDuplicateCount marks the figure of a workspace stale after a keep or a dismiss: the old figure is still
// served and the next visit refreshes it in the background.
func ExpireDuplicateCount(workspace string) {
	duplicateCounts.Lock()
	if e := duplicateCounts.byWorkspace[workspace]; e != nil {
		e.at = time.Time{}
	}
	duplicateCounts.Unlock()
}

// StoreDuplicateCount records the figure a full summary has just counted, so the row and the page read one number:
// a summary is the fresh count, and the row's cached one (up to a TTL old, or left stale by a keep) would
// otherwise disagree with it.
func StoreDuplicateCount(workspace string, groups int, capped bool) {
	duplicateCounts.Lock()
	defer duplicateCounts.Unlock()
	e := duplicateCounts.byWorkspace[workspace]
	if e == nil {
		e = &countEntry{}
		duplicateCounts.byWorkspace[workspace] = e
	}
	e.groups, e.capped, e.known, e.at = groups, capped, true, countClock()
}
