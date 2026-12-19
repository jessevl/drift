// @file state.go
// @description The in-memory edit state of versioned items: what is dirty, who edited, when the last snapshot was taken, and the per-person editing sessions that feed the activity log.
// Used by: internal/items (hooks call Touch after every document save), triggers.go, internal/versions.
//
// A save costs one map update. The only database writes on the write path are the activity row of a new editing
// session and its refresh at most once a minute; they run in the transaction of the save. Everything else (the
// snapshots) happens later, in jobs.
package doclog

import (
	"context"
	"log"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/activity"
	"drift/internal/blobs"
	"drift/internal/jobs"
)

// Defaults of the triggers; the idle window can be shortened for tests with DRIFT_DOC_SNAPSHOT_IDLE.
const (
	DefaultIdle      = 5 * time.Minute
	LongSession      = 30 * time.Minute
	LeaveGuard       = 60 * time.Second
	SessionGap       = 30 * time.Minute
	SessionFlushEach = 60 * time.Second
)

// JobSnapshot is the job type that takes one automatic or leave snapshot.
const JobSnapshot = "doc_snapshot"

const storeKey = "drift.doclog"

type editState struct {
	workspace      string
	dirty          bool
	queued         bool
	firstEdit      time.Time
	lastEdit       time.Time
	lastSnapshotAt time.Time
	lastEditor     string
	editors        []string
	baseline       string // the document before the first edit of a page that has no history yet
	timer          *time.Timer
}

type sessionKey struct{ actor, item string }

type session struct {
	// row is nil for a session that opened no row of its own: the person's first edits of a page they just created belong to its "created" row (until absorbUntil).
	row         *activity.EditSession
	absorbUntil time.Time
	lastEdit    time.Time
	lastWrite   time.Time
}

// Tracker owns the edit state of one app.
type Tracker struct {
	app   core.App
	store *blobs.Store

	// Now is the clock (tests replace it).
	Now func() time.Time
	// Idle is how long after the last edit a snapshot is taken.
	Idle time.Duration
	// UseTimers schedules the idle snapshot exactly instead of waiting for the next sweep (the server sets it).
	UseTimers bool
	// Enqueue schedules a snapshot job; tests replace it.
	Enqueue func(tx core.App, workspace, item, kind string)
	// Writes counts the database writes made on the edit path (activity rows), for the "no write per patch" test.
	Writes atomic.Int64

	mu       sync.Mutex
	quiet    map[string]bool // items whose saves open no editing session (a restore writes its own activity row)
	states   map[string]*editState
	sessions map[sessionKey]*session
}

// New creates the tracker and makes it reachable through Get.
func New(app core.App, store *blobs.Store) *Tracker {
	t := &Tracker{
		app: app, store: store, Now: time.Now, Idle: DefaultIdle,
		quiet: map[string]bool{}, states: map[string]*editState{}, sessions: map[sessionKey]*session{},
	}
	t.Enqueue = t.enqueueJob
	app.Store().Set(storeKey, t)
	return t
}

// Get returns the tracker created for the app, or nil (tests without history).
func Get(app core.App) *Tracker {
	t, _ := app.Store().Get(storeKey).(*Tracker)
	return t
}

func (t *Tracker) enqueueJob(tx core.App, workspace, item, kind string) {
	m := jobs.Get(t.app)
	var poke func()
	if m != nil {
		poke = m.Poke
	}
	_, err := jobs.Enqueue(context.Background(), tx, t.Now(), jobs.Spec{
		Type: JobSnapshot, Target: item, Workspace: workspace, Payload: `{"kind":"` + kind + `"}`,
	}, poke)
	if err != nil {
		log.Printf("[doclog] queue snapshot of %s: %v", item, err)
	}
}

// Edit describes one save of a versioned document.
type Edit struct {
	Workspace, Item, Type, Name, Parent string
	// Actor is the person who saved; empty for server writes.
	Actor string
	// Original is the document before the save (kept as the baseline of a page without history).
	Original string
}

// Touch records a save. tx is the transaction of the save: the activity row and a long-session job commit with it.
func (t *Tracker) Touch(tx core.App, e Edit) {
	now := t.Now()
	t.mu.Lock()
	st := t.states[e.Item]
	if st == nil {
		st = &editState{workspace: e.Workspace}
		if s := strings.TrimSpace(e.Original); s != "" && s != "null" && s != "{}" {
			st.baseline = e.Original
		}
		t.states[e.Item] = st
	}
	if !st.dirty {
		st.dirty, st.firstEdit = true, now
	}
	st.lastEdit = now
	if e.Actor != "" {
		st.lastEditor = e.Actor
		if !contains(st.editors, e.Actor) {
			st.editors = append(st.editors, e.Actor)
		}
	}
	ref := st.lastSnapshotAt
	if st.firstEdit.After(ref) {
		ref = st.firstEdit
	}
	long := !st.queued && now.Sub(ref) >= LongSession
	if long {
		st.queued = true
	}
	if t.UseTimers {
		t.armLocked(e.Item, st)
	}
	t.mu.Unlock()

	if long {
		t.Enqueue(tx, e.Workspace, e.Item, KindAuto)
	}
	t.mu.Lock()
	quiet := t.quiet[e.Item]
	t.mu.Unlock()
	if e.Actor != "" && !quiet {
		t.touchSession(tx, e, now)
	}
}

// Quiet runs fn, during which saves of the item open no editing session. A restore uses it: it logs "restored" itself.
func (t *Tracker) Quiet(item string, fn func() error) error {
	t.mu.Lock()
	t.quiet[item] = true
	t.mu.Unlock()
	defer func() {
		t.mu.Lock()
		delete(t.quiet, item)
		t.mu.Unlock()
	}()
	return fn()
}

// armLocked (re)starts the idle timer of an item. The caller holds t.mu.
func (t *Tracker) armLocked(item string, st *editState) {
	if st.timer != nil {
		st.timer.Reset(t.Idle)
		return
	}
	st.timer = time.AfterFunc(t.Idle, func() { t.idleFired(item) })
}

func (t *Tracker) idleFired(item string) {
	t.mu.Lock()
	st := t.states[item]
	due := st != nil && st.dirty && !st.queued && t.Now().Sub(st.lastEdit) >= t.Idle
	workspace := ""
	if due {
		st.queued, workspace = true, st.workspace
	}
	t.mu.Unlock()
	if due {
		t.Enqueue(t.app, workspace, item, KindAuto)
	}
}

// touchSession keeps the person's editing session: the first save inserts the row, later saves update it at most once
// a minute, and a gap of SessionGap starts a new session.
func (t *Tracker) touchSession(tx core.App, e Edit, now time.Time) {
	key := sessionKey{e.Actor, e.Item}
	t.mu.Lock()
	defer t.mu.Unlock()
	s := t.sessions[key]
	if s != nil && now.Sub(s.lastEdit) > SessionGap {
		t.flushLocked(s, tx)
		delete(t.sessions, key)
		s = nil
	}
	if s != nil && s.row == nil && now.After(s.absorbUntil) {
		delete(t.sessions, key)
		s = nil
	}
	if s != nil && s.row == nil {
		s.lastEdit = now
		return
	}
	if s != nil {
		s.row.Data.Edits++
		s.row.Data.Last = now.UTC().Format("2006-01-02 15:04:05.000Z")
		s.lastEdit = now
		if now.Sub(s.lastWrite) >= SessionFlushEach {
			t.flushLocked(s, tx)
		}
		return
	}
	if until, fresh, err := activity.CreatedRecently(tx.DB(), e.Workspace, e.Actor, e.Item, now); err == nil && fresh {
		t.sessions[key] = &session{lastEdit: now, absorbUntil: until}
		return
	}
	row, err := activity.FindEdit(tx.DB(), e.Workspace, e.Actor, e.Item, now.Add(-SessionGap))
	if err == nil && row != nil {
		row.Data.Edits++
		row.Data.Last = now.UTC().Format("2006-01-02 15:04:05.000Z")
		err = activity.SaveEdit(tx.DB(), row)
		t.Writes.Add(1)
	} else if err == nil {
		row, err = activity.StartEdit(tx.DB(), e.Workspace, e.Item, e.Actor, e.Name, e.Type, e.Parent, now)
		t.Writes.Add(1)
	}
	if err != nil {
		log.Printf("[activity] edited %s: %v", e.Item, err)
		return
	}
	t.sessions[key] = &session{row: row, lastEdit: now, lastWrite: now}
}

// flushLocked writes the session row. The caller holds t.mu; the write runs on db, which is the caller's transaction on
// the edit path (the sweep never calls it while holding the lock, see flushSessions).
func (t *Tracker) flushLocked(s *session, tx core.App) {
	if s.row == nil {
		return
	}
	if err := activity.SaveEdit(tx.DB(), s.row); err != nil {
		log.Printf("[activity] update edited row %s: %v", s.row.ID, err)
	}
	t.Writes.Add(1)
	s.lastWrite = t.Now()
}

// EndSessions ends the editing sessions of everyone on an item (a restore does this), writing their final counts.
func (t *Tracker) EndSessions(item string) {
	var rows []*activity.EditSession
	t.mu.Lock()
	for key, s := range t.sessions {
		if key.item == item {
			if s.row != nil {
				cp := *s.row
				rows = append(rows, &cp)
			}
			delete(t.sessions, key)
		}
	}
	t.mu.Unlock()
	for _, r := range rows {
		if err := activity.SaveEdit(t.app.DB(), r); err != nil {
			log.Printf("[activity] end edited row %s: %v", r.ID, err)
		}
	}
}

// flushSessions writes sessions that stopped changing and drops the ones past the gap. It is called by the sweep and
// never holds the lock during a write (a save holds the database writer while it waits for the lock).
func (t *Tracker) flushSessions(now time.Time) {
	var rows []*activity.EditSession
	t.mu.Lock()
	for key, s := range t.sessions {
		if s.row != nil && s.lastWrite.Before(s.lastEdit) && now.Sub(s.lastEdit) >= SessionFlushEach {
			cp := *s.row // a copy: the next save may change the row while this one is written
			rows = append(rows, &cp)
			s.lastWrite = now
		}
		if now.Sub(s.lastEdit) > SessionGap {
			delete(t.sessions, key)
		}
	}
	t.mu.Unlock()
	for _, r := range rows {
		if err := activity.SaveEdit(t.app.DB(), r); err != nil {
			log.Printf("[activity] flush edited row %s: %v", r.ID, err)
		}
	}
}

func contains(list []string, s string) bool {
	for _, v := range list {
		if v == s {
			return true
		}
	}
	return false
}
