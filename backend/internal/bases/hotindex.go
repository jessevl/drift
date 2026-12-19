// @file hotindex.go
// @description Hot field indexes: a partial expression index per frequently sorted or filtered field of a big base, created by a background job after the third use (queued when a view is saved with the field as its group, for the headers).
// Used by: query (hotFields, noteUse), aggregate, the `baseindex` job, indexlife (usage, eviction), indexhooks.
//
// Without the index the same query still works (a filtered scan of one base's rows). With it, a sort or filter on the
// field walks the index. The index holds the field's expression exactly as the query writes it: a date's start (so a
// day range filter is a range of the index), a text field's value with NOCASE (what the text sort and "is" compare
// with), a computed value from `calc` when its formula says it yields a number, a date or a text, or a row column. The
// only place identifiers enter SQL is here, in chartindex.go and in filter.go (literal paths): field and base ids are
// validated against `^[A-Za-z0-9_]+$` and a base's own schema first, at most hotMaxPerBase hot indexes and
// chartMaxPerBase chart indexes per base (the least recently used one makes room, see indexlife.go).
package bases

import (
	"context"
	"fmt"
	"regexp"
	"strings"
	"sync"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/jobs"
	"drift/internal/notify"
)

// HotIndexJob is the job type that creates a hot index; the target is "<baseId>:<fieldId>".
const HotIndexJob = "baseindex"

const (
	hotThreshold    = 10_000 // rows a base needs before indexes are considered
	hotUses         = 3      // sorted or filtered queries on a field before its index is created
	hotGroupUses    = 1      // grouped queries: the headers of a grid are asked for on every open, so the first use queues the index
	hotMaxPerBase   = 8
	chartMaxPerBase = 8
	hotCacheTTL     = 30 * time.Second
)

const hotPrefix = "idx_br_"

// chartKeyPattern is the suffix of a chart index name (chartSpec.key); every other suffix is a field id.
var chartKeyPattern = regexp.MustCompile(`^c[0-9a-f]{12}$`)

var (
	hotMu    sync.Mutex
	hotCache = map[string]hotEntry{}
)

type hotEntry struct {
	fields map[string]bool
	at     time.Time
}

func hotIndexName(base, field string) string { return hotPrefix + base + "_" + field }

// hotFields lists the fields of a base that have an expression index, and the keys of its chart indexes (cached for a
// short while).
func hotFields(app core.App, base string) map[string]bool {
	hotMu.Lock()
	if e, ok := hotCache[base]; ok && time.Since(e.at) < hotCacheTTL {
		hotMu.Unlock()
		return e.fields
	}
	hotMu.Unlock()

	fields := map[string]bool{}
	for _, n := range indexNames(app, base) {
		fields[strings.TrimPrefix(n, hotPrefix+base+"_")] = true
	}
	hotMu.Lock()
	hotCache[base] = hotEntry{fields: fields, at: time.Now()}
	hotMu.Unlock()
	return fields
}

// indexNames lists the hot and chart index names of a base.
func indexNames(app core.App, base string) []string {
	var names []string
	prefix := hotPrefix + base + "_"
	err := app.DB().NewQuery("SELECT name FROM sqlite_master WHERE type = 'index' AND substr(name, 1, {:n}) = {:p}").
		Bind(dbx.Params{"n": len(prefix), "p": prefix}).Column(&names)
	if err != nil {
		return nil
	}
	out := names[:0]
	for _, n := range names {
		if fieldIDPattern.MatchString(strings.TrimPrefix(n, prefix)) {
			out = append(out, n)
		}
	}
	return out
}

// countIndexes counts a base's hot indexes (chart false) or chart indexes (chart true).
func countIndexes(hot map[string]bool, chart bool) int {
	n := 0
	for k := range hot {
		if chartKeyPattern.MatchString(k) == chart {
			n++
		}
	}
	return n
}

func forgetHot(base string) {
	hotMu.Lock()
	delete(hotCache, base)
	hotMu.Unlock()
}

// hotIndexable reports whether a field can have a hot index, and the collation the index needs: NOCASE for text (the
// sort and the "is" filter compare text without case), none otherwise. Lists cannot (their filters look inside the
// list), nor computed fields whose type is unknown.
func hotIndexable(d *Doc, fd FieldDef) (collate string, ok bool) {
	if !fieldIDPattern.MatchString(fd.ID) || fd.multiple() || fd.Type == TypeAttachment {
		return "", false
	}
	switch {
	case fd.Type.textual():
		return " COLLATE NOCASE", true
	case fd.Type == TypeAutoNumber:
		return "", true
	case fd.Type.computed():
		switch d.resultType(fd) { // config.resultType, written by the document hook (calctypes.go)
		case "number", "date", "boolean":
			return "", true
		case "text":
			return " COLLATE NOCASE", true
		}
		return "", false
	}
	return "", true
}

// hotIndexSQL is the CREATE INDEX statement of a field's hot index (ids validated by the caller).
func hotIndexSQL(b *Base, fd FieldDef) (string, bool) {
	base := b.ID
	collate, ok := hotIndexable(b.Doc, fd)
	if !ok {
		return "", false
	}
	c := newCompiler(b.Doc, "", "", nil)
	c.lit = map[string]bool{fd.ID: true}
	expr := unaliased(c.valueExpr(fd))
	return "CREATE INDEX IF NOT EXISTS " + hotIndexName(base, fd.ID) + " ON base_rows (" + expr + collate + ", `order`, id) WHERE base = '" + base + "' AND deleted = ''", true
}

// noteUse counts a sort or filter on fields of a big base and queues the index job on the third use.
func noteUse(app core.App, b *Base, fields []string) { noteUses(app, b, fields, hotUses) }

// noteGroupUse queues the index of a field the headers are grouped by on its first use (indexhooks.go calls it when a
// view is saved with the field, so the index exists before the first request): without the index the grouped count
// reads every row's JSON (362 ms at 100k rows), with it an index scan (about 11 ms).
func noteGroupUse(app core.App, b *Base, field string) {
	noteUses(app, b, []string{field}, hotGroupUses)
}

func noteUses(app core.App, b *Base, fields []string, uses int) {
	if b.RowCount < hotThreshold {
		return
	}
	hot := hotFields(app, b.ID)
	for _, f := range fields {
		fd, ok := b.Doc.field(f)
		if !ok {
			continue
		}
		if _, ok := hotIndexable(b.Doc, fd); !ok {
			continue
		}
		if hot[f] {
			touchIndex(app, b.ID, f)
			continue
		}
		recordUse(app, b.ID, f, uses)
	}
}

// createHotIndex builds the index for one field of one base if it is still wanted.
func createHotIndex(app core.App, target string) error {
	base, field, ok := strings.Cut(target, ":")
	if spec, isChart := strings.CutPrefix(field, "~"); ok && isChart {
		return createChartIndex(app, base, spec)
	}
	if !ok || !itemIDPattern.MatchString(base) || !fieldIDPattern.MatchString(field) {
		return fmt.Errorf("invalid index target %q", target)
	}
	b, err := LoadBase(app.DB(), base)
	if err != nil {
		return nil // the base is gone: nothing to index
	}
	fd, ok := b.Doc.field(field)
	if !ok {
		return nil
	}
	stmt, ok := hotIndexSQL(b, fd)
	if !ok {
		return nil
	}
	if !makeRoom(app, base, false) {
		return nil
	}
	if _, err := app.DB().NewQuery(stmt).Execute(); err != nil {
		return fmt.Errorf("create the index of %s.%s: %w", base, field, err)
	}
	forgetHot(base)
	markIndex(app, base, field, stateBuilt)
	return nil
}

// noteChartUse counts an aggregate shape on a big base and queues its chart index on the third use.
func noteChartUse(app core.App, b *Base, spec chartSpec) {
	if b.RowCount < hotThreshold {
		return
	}
	recordUse(app, b.ID, chartTarget(spec), hotUses)
}

// chartTarget is the job and registry target of a chart index (`~` and the spec's text).
func chartTarget(spec chartSpec) string { return "~" + spec.String() }

// createChartIndex builds the chart index of a spec text if the base and its fields still allow it.
func createChartIndex(app core.App, base, text string) error {
	spec, ok := parseChartSpec(text)
	if !ok || !itemIDPattern.MatchString(base) {
		return fmt.Errorf("invalid chart index target %q", base+":~"+text)
	}
	b, err := LoadBase(app.DB(), base)
	if err != nil {
		return nil // the base is gone: nothing to index
	}
	exprs, ok := spec.exprs(b)
	if !ok || !makeRoom(app, base, true) {
		return nil
	}
	if _, err := app.DB().NewQuery(chartIndexSQL(base, spec, exprs)).Execute(); err != nil {
		return fmt.Errorf("create the chart index of %s (%s): %w", base, text, err)
	}
	forgetHot(base)
	markIndex(app, base, chartTarget(spec), stateBuilt)
	return nil
}

// EnsureChartIndex creates the chart index of a median chart now (the job does the same after the third use).
func EnsureChartIndex(app core.App, base string, groups []GroupSpec, field string) error {
	return EnsureChartIndexFor(app, base, groups, []Measure{{Agg: "median", Field: field}})
}

// EnsureChartIndexFor creates the chart index of an aggregate shape (its groups and measures) now.
func EnsureChartIndexFor(app core.App, base string, groups []GroupSpec, measures []Measure) error {
	b, err := LoadBase(app.DB(), base)
	if err != nil {
		return err
	}
	spec, ok := chartSpecOf(b, groups, measures)
	if !ok {
		return nil
	}
	return createChartIndex(app, base, spec.String())
}

// EnsureHotIndex creates the hot index of one field now (the job does the same after the third use).
func EnsureHotIndex(app core.App, base, field string) error {
	return createHotIndex(app, base+":"+field)
}

// runIndexJob is the body of the `baseindex` job: it builds the index and records a failure, which a later use retries
// (indexlife.go).
func runIndexJob(app core.App, target string) error {
	err := createHotIndex(app, target)
	if err != nil {
		if base, t, ok := strings.Cut(target, ":"); ok {
			markIndex(app, base, t, stateFailed)
		}
	}
	return err
}

// RegisterJobs binds the hot-index job, the recompute job, the daily purge of trashed rows and the after-midnight
// recompute of volatile formulas (volatile.go).
func RegisterJobs(app core.App, m *jobs.Manager) {
	m.Register(HotIndexJob, func(ctx context.Context, job jobs.Job) error {
		return runIndexJob(app, job.Target)
	}, jobs.Options{Concurrency: 1, MaxAttempts: 2, Priority: -10})
	m.Register(CalcJob, func(ctx context.Context, job jobs.Job) error {
		return RecalcAll(app, job.Target)
	}, jobs.Options{Concurrency: 1, MaxAttempts: 2, Priority: -5})
	m.Register(ConvertJobType, func(ctx context.Context, job jobs.Job) error {
		return ResumeConversions(app, job.Target)
	}, jobs.Options{Concurrency: 1, MaxAttempts: 3, Priority: -5})
	jobs.Every(app, "drift_bases_volatile", VolatileSchedule, func() error {
		_, err := EnqueueVolatile(app, clock())
		return err
	})
	jobs.Every(app, "drift_base_rows_purge", "20 3 * * *", func() error {
		if _, err := PurgeTrashedRows(app, dbTime(clock().Add(-30*24*time.Hour))); err != nil {
			return err
		}
		if _, err := PurgeOldEvents(app, dbTime(clock().Add(-HistoryRetention*24*time.Hour))); err != nil {
			return err
		}
		if err := notify.Prune(app, dbTime(clock().Add(-90*24*time.Hour)), dbTime(clock().Add(-180*24*time.Hour))); err != nil {
			return err
		}
		return Optimize(app)
	})
}

// PurgeTrashedRows deletes rows trashed before cutoff, in chunks of 1,000 so no single statement holds the writer
// for long. Trashed rows are not part of the counters, so nothing else changes.
func PurgeTrashedRows(app core.App, cutoff string) (int64, error) {
	var total int64
	for {
		res, err := app.DB().NewQuery("DELETE FROM base_rows WHERE id IN (SELECT id FROM base_rows WHERE deleted != '' AND deleted < {:cutoff} LIMIT 1000)").
			Bind(dbx.Params{"cutoff": cutoff}).Execute()
		if err != nil {
			return total, fmt.Errorf("purge trashed rows: %w", err)
		}
		n, _ := res.RowsAffected()
		total += n
		if n < 1000 {
			// Tombstones of relation cells point at rows that can no longer come back.
			if _, err := app.DB().NewQuery("DELETE FROM base_links WHERE kind = '" + tombKind + "' AND NOT EXISTS (SELECT 1 FROM base_rows r WHERE r.id = base_links.target)").Execute(); err != nil {
				return total, fmt.Errorf("purge link tombstones: %w", err)
			}
			return total, PurgeOrphanComments(app)
		}
	}
}
