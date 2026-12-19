// @file indexlife.go
// @description The life of hot and chart indexes: use counts and last use kept in `base_index_usage` (so a restart forgets nothing), a failed or lost job tried again, the least recently used index dropped to make room, the indexes of a deleted field dropped, and the nightly `PRAGMA optimize`.
// Used by: hotindex (recordUse, touchIndex, markIndex, makeRoom), chartindex (chartSpecsOf), indexhooks (dropFieldIndexes), the nightly purge job (Optimize).
//
// A row per (base, target), where the target is a field id or `~<chart spec>`. Reads go through a small in-process
// cache so a query costs no database read once its key is known; a write happens when the state changes, while a field
// is still counting towards its index, and at most once a minute for the last use of a built index (eviction only
// needs it roughly). States: ” (counting), queued, built, failed. A queued row whose job vanished (a crash) is queued
// again after a day; a failed one after an hour, at most maxIndexAttempts times.
package bases

import (
	"context"
	"fmt"
	"slices"
	"strings"
	"sync"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/jobs"
)

const (
	stateCounting = ""
	stateQueued   = "queued"
	stateBuilt    = "built"
	stateFailed   = "failed"

	maxIndexAttempts = 5
	retryFailedAfter = time.Hour
	requeueAfter     = 24 * time.Hour
	touchEvery       = time.Minute
	// evictIdleFor is how long the least recently used index must have gone unused before a new one replaces it, so
	// two shapes used in turn do not rebuild each other forever.
	evictIdleFor = 10 * time.Minute
)

type usage struct {
	uses     int
	lastUsed time.Time
	state    string
	attempts int
	changed  time.Time
	saved    time.Time // when lastUsed was last written
}

var (
	usageMu sync.Mutex
	usages  = map[string]*usage{}
)

func usageKey(base, target string) string { return base + ":" + target }

// loadUsage returns the cached usage of a target, reading it from the table on first sight. Call with usageMu held.
func loadUsage(app core.App, base, target string) *usage {
	key := usageKey(base, target)
	if u, ok := usages[key]; ok {
		return u
	}
	u := &usage{}
	var row struct {
		Uses     int    `db:"uses"`
		LastUsed string `db:"lastUsed"`
		State    string `db:"state"`
		Attempts int    `db:"attempts"`
		Changed  string `db:"changed"`
	}
	err := app.DB().NewQuery("SELECT uses, lastUsed, state, attempts, changed FROM base_index_usage WHERE base = {:b} AND target = {:t}").
		Bind(dbx.Params{"b": base, "t": target}).One(&row)
	if err == nil {
		u.uses, u.state, u.attempts = row.Uses, row.State, row.Attempts
		u.lastUsed, _ = time.Parse(time.RFC3339, row.LastUsed)
		u.changed, _ = time.Parse(time.RFC3339, row.Changed)
		u.saved = u.lastUsed
	}
	usages[key] = u
	return u
}

func saveUsage(app core.App, base, target string, u *usage) {
	u.saved = u.lastUsed
	_, err := app.DB().NewQuery(`INSERT INTO base_index_usage (base, target, uses, lastUsed, state, attempts, changed)
		VALUES ({:b}, {:t}, {:u}, {:l}, {:s}, {:a}, {:c})
		ON CONFLICT (base, target) DO UPDATE SET uses = excluded.uses, lastUsed = excluded.lastUsed, state = excluded.state, attempts = excluded.attempts, changed = excluded.changed`).
		Bind(dbx.Params{"b": base, "t": target, "u": u.uses, "l": stamp(u.lastUsed), "s": u.state, "a": u.attempts, "c": stamp(u.changed)}).Execute()
	if err != nil {
		app.Logger().Warn("save index usage", "base", base, "target", target, "error", err)
	}
}

func stamp(t time.Time) string {
	if t.IsZero() {
		return ""
	}
	return t.UTC().Format(time.RFC3339)
}

// recordUse counts one use of a target that has no index yet and queues its job when it is due: at the needed number
// of uses, or again when an earlier job failed or vanished.
func recordUse(app core.App, base, target string, need int) {
	m := jobs.Get(app)
	if m == nil {
		return
	}
	now := clock()
	usageMu.Lock()
	u := loadUsage(app, base, target)
	u.uses++
	u.lastUsed = now
	due := false
	switch u.state {
	case stateCounting:
		due = u.uses >= need
	case stateQueued:
		due = now.Sub(u.changed) > requeueAfter
	case stateFailed:
		due = now.Sub(u.changed) > retryFailedAfter && u.attempts < maxIndexAttempts
	case stateBuilt: // the index was dropped behind our back (a restore from backup): count again
		u.state, u.uses = stateCounting, 1
		due = need <= 1
	}
	write := due || u.state == stateCounting || now.Sub(u.saved) > touchEvery
	if due {
		u.state, u.changed = stateQueued, now
	}
	snapshot := *u
	usageMu.Unlock()
	if write {
		saveUsage(app, base, target, &snapshot)
	}
	if due {
		_, _ = m.Enqueue(context.Background(), HotIndexJob, base+":"+target, now)
	}
}

// touchIndex records a use of an index that exists (for the least recently used choice), at most once a minute.
func touchIndex(app core.App, base, target string) {
	now := clock()
	usageMu.Lock()
	u := loadUsage(app, base, target)
	u.lastUsed = now
	if u.state != stateBuilt {
		u.state, u.changed = stateBuilt, now
		u.saved = time.Time{}
	}
	write := now.Sub(u.saved) > touchEvery
	snapshot := *u
	usageMu.Unlock()
	if write {
		saveUsage(app, base, target, &snapshot)
	}
}

// markIndex records the outcome of an index job.
func markIndex(app core.App, base, target, state string) {
	now := clock()
	usageMu.Lock()
	u := loadUsage(app, base, target)
	u.state, u.changed = state, now
	switch state {
	case stateBuilt:
		u.attempts = 0
		if u.lastUsed.IsZero() {
			u.lastUsed = now
		}
	case stateFailed:
		u.attempts++
	}
	snapshot := *u
	usageMu.Unlock()
	saveUsage(app, base, target, &snapshot)
}

// forgetUsage drops what is known about targets of a base (all of them when targets is empty).
func forgetUsage(app core.App, base string, targets []string) {
	usageMu.Lock()
	for key := range usages {
		b, t, _ := strings.Cut(key, ":")
		if b != base {
			continue
		}
		if len(targets) == 0 || slices.Contains(targets, t) {
			delete(usages, key)
		}
	}
	usageMu.Unlock()
	if len(targets) == 0 {
		_, _ = app.DB().NewQuery("DELETE FROM base_index_usage WHERE base = {:b}").Bind(dbx.Params{"b": base}).Execute()
		return
	}
	for _, t := range targets {
		_, _ = app.DB().NewQuery("DELETE FROM base_index_usage WHERE base = {:b} AND target = {:t}").Bind(dbx.Params{"b": base, "t": t}).Execute()
	}
}

// makeRoom makes sure a base can take one more hot (chart false) or chart index: under the cap it can; at the cap the
// least recently used index of that kind is dropped if it has been idle for evictIdleFor. False when there is no room.
func makeRoom(app core.App, base string, chart bool) bool {
	hot := hotFields(app, base)
	limit := hotMaxPerBase
	if chart {
		limit = chartMaxPerBase
	}
	if countIndexes(hot, chart) < limit {
		return true
	}
	victim, idle := "", time.Duration(0)
	for name := range hot {
		if chartKeyPattern.MatchString(name) != chart {
			continue
		}
		target := name
		if chart {
			target = chartTargetOfKey(app, base, name)
		}
		usageMu.Lock()
		last := loadUsage(app, base, target).lastUsed
		usageMu.Unlock()
		if d := clock().Sub(last); victim == "" || d > idle {
			victim, idle = name, d
		}
	}
	if victim == "" || idle < evictIdleFor {
		return false
	}
	if _, err := app.DB().NewQuery("DROP INDEX IF EXISTS " + hotIndexName(base, victim)).Execute(); err != nil {
		app.Logger().Warn("evict a base index", "base", base, "index", victim, "error", err)
		return false
	}
	target := victim
	if chart {
		target = chartTargetOfKey(app, base, victim)
	}
	forgetUsage(app, base, []string{target}) // it counts from zero if it is wanted again
	forgetHot(base)
	return true
}

// chartTargetOfKey finds the registry target of a chart index by its key (the target holds the spec, the name a hash).
func chartTargetOfKey(app core.App, base, key string) string {
	for _, spec := range chartSpecsOf(app, base) {
		if spec.key() == key {
			return chartTarget(spec)
		}
	}
	return "~?" + key
}

// chartSpecsOf lists the chart index shapes the registry knows for a base (built or not).
func chartSpecsOf(app core.App, base string) []chartSpec {
	var targets []string
	err := app.DB().NewQuery("SELECT target FROM base_index_usage WHERE base = {:b} AND substr(target, 1, 1) = '~'").
		Bind(dbx.Params{"b": base}).Column(&targets)
	if err != nil {
		return nil
	}
	var out []chartSpec
	for _, t := range targets {
		if spec, ok := parseChartSpec(strings.TrimPrefix(t, "~")); ok {
			out = append(out, spec)
		}
	}
	return out
}

// dropFieldIndexes drops the hot index of a field and every chart index that reads it (the field was deleted or
// changed type), and forgets their usage.
func dropFieldIndexes(app core.App, base, field string) error {
	if !itemIDPattern.MatchString(base) || !fieldIDPattern.MatchString(field) {
		return nil
	}
	var gone []string
	for _, name := range indexNames(app, base) {
		key := strings.TrimPrefix(name, hotPrefix+base+"_")
		switch {
		case key == field:
			gone = append(gone, field)
		case chartKeyPattern.MatchString(key):
			var sql string
			if err := app.DB().NewQuery("SELECT COALESCE(sql, '') FROM sqlite_master WHERE type = 'index' AND name = {:n}").Bind(dbx.Params{"n": name}).Row(&sql); err != nil {
				return err
			}
			if !strings.Contains(sql, `'$."`+field+`"`) {
				continue
			}
			gone = append(gone, chartTargetOfKey(app, base, key))
		default:
			continue
		}
		if _, err := app.DB().NewQuery("DROP INDEX IF EXISTS " + name).Execute(); err != nil {
			return fmt.Errorf("drop index %s: %w", name, err)
		}
	}
	for _, spec := range chartSpecsOf(app, base) { // shapes still counting towards an index
		if spec.mentions(field) && !slices.Contains(gone, chartTarget(spec)) {
			gone = append(gone, chartTarget(spec))
		}
	}
	if !slices.Contains(gone, field) {
		gone = append(gone, field)
	}
	forgetUsage(app, base, gone)
	forgetHot(base)
	return nil
}

// Optimize lets SQLite refresh the statistics of tables whose size changed a lot (bounded work per table), so the
// planner's choices follow the data as it grows. Run nightly, after the purge of trashed rows.
func Optimize(app core.App) error {
	return app.RunInTransaction(func(tx core.App) error {
		if _, err := tx.DB().NewQuery("PRAGMA analysis_limit = 1000").Execute(); err != nil {
			return fmt.Errorf("set the analysis limit: %w", err)
		}
		if _, err := tx.DB().NewQuery("PRAGMA optimize = 0x10002").Execute(); err != nil {
			return fmt.Errorf("optimize the database: %w", err)
		}
		return nil
	})
}
