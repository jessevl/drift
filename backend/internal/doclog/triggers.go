// @file triggers.go
// @description When snapshots are taken: the idle sweep, the snapshot job, the leave checkpoint, the restart recovery, and the manual and restore-point snapshots.
// Used by: internal/server (RegisterJobs), internal/versions (checkpoint, named, restore).
//
// Idle (5 minutes after the last edit) and long session (30 minutes since the last snapshot while edits keep coming)
// are decided from the in-memory state; the snapshot itself always runs in a job so a request never waits for it.
package doclog

import (
	"context"
	"encoding/json"
	"fmt"
	"log"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/jobs"
)

// SweepSchedule runs the idle sweep every minute.
const SweepSchedule = "* * * * *"

// RegisterJobs registers the snapshot job and the scheduled sweep, thinning and (via Recover) the restart recovery.
func (t *Tracker) RegisterJobs(m *jobs.Manager) {
	m.Register(JobSnapshot, func(ctx context.Context, job jobs.Job) error {
		var p struct {
			Kind string `json:"kind"`
		}
		_ = json.Unmarshal([]byte(job.Payload), &p)
		if p.Kind != KindLeave {
			p.Kind = KindAuto
		}
		return t.Snapshot(ctx, job.Target, p.Kind)
	}, jobs.Options{Concurrency: 2, MaxAttempts: 3})
	jobs.Every(t.app, "drift_doc_snapshot_sweep", SweepSchedule, func() error {
		t.Sweep()
		return nil
	})
	jobs.Every(t.app, "drift_doc_versions_thin", ThinSchedule, func() error {
		res, err := t.Thin(context.Background(), t.Now())
		if res.Removed > 0 {
			log.Printf("[doclog] thinned %d page snapshots in %d pages", res.Removed, res.Items)
		}
		return err
	})
}

// Sweep queues a snapshot for every item whose last edit is older than the idle window, flushes finished editing
// sessions, and forgets clean items. It is cheap: a scan of the in-memory map.
func (t *Tracker) Sweep() {
	now := t.Now()
	type due struct{ workspace, item string }
	var queue []due
	t.mu.Lock()
	for item, st := range t.states {
		switch {
		case st.dirty && !st.queued && now.Sub(st.lastEdit) >= t.Idle:
			st.queued = true
			queue = append(queue, due{st.workspace, item})
		case !st.dirty && !st.queued && now.Sub(st.lastEdit) > time.Hour:
			if st.timer != nil {
				st.timer.Stop()
			}
			delete(t.states, item)
		}
	}
	t.mu.Unlock()
	for _, d := range queue {
		t.Enqueue(t.app, d.workspace, d.item, KindAuto)
	}
	t.flushSessions(now)
}

// Recover rebuilds the dirty state after a restart from items.updated: pages edited in the last day whose newest
// snapshot is older than their last save. The sweep then snapshots them like any idle page.
func (t *Tracker) Recover() error {
	var rows []struct {
		ID        string `db:"id"`
		Workspace string `db:"workspace"`
		Updated   string `db:"updated"`
		UpdatedBy string `db:"updatedBy"`
	}
	err := t.app.DB().NewQuery(`SELECT i.id, i.workspace, i.updated, COALESCE(i.updatedBy, '') AS updatedBy FROM items i
		WHERE i.type = 'page' AND i.deleted = '' AND i.updated > {:since}
		  AND NOT EXISTS (SELECT 1 FROM doc_versions v WHERE v.item = i.id AND v.created >= i.updated)`).
		Bind(dbx.Params{"since": stamp(t.Now().Add(-24 * time.Hour))}).All(&rows)
	if err != nil {
		return fmt.Errorf("recover edit state: %w", err)
	}
	t.mu.Lock()
	defer t.mu.Unlock()
	for _, r := range rows {
		if t.states[r.ID] != nil {
			continue
		}
		at := parseStamp(r.Updated)
		st := &editState{workspace: r.Workspace, dirty: true, firstEdit: at, lastEdit: at, lastEditor: r.UpdatedBy}
		if r.UpdatedBy != "" {
			st.editors = []string{r.UpdatedBy}
		}
		t.states[r.ID] = st
	}
	return nil
}

// Snapshot takes the automatic (or leave) snapshot of an item now, attributing it to the people who edited since the
// last one, and resets the edit state.
func (t *Tracker) Snapshot(ctx context.Context, item, kind string) error {
	t.mu.Lock()
	var editors []string
	var by, baseline string
	var readAt, first time.Time
	if st := t.states[item]; st != nil {
		editors, by, baseline, readAt, first = append(editors, st.editors...), st.lastEditor, st.baseline, st.lastEdit, st.firstEdit
	}
	t.mu.Unlock()

	if by == "" {
		if it, ok, err := LoadItem(t.app.DB(), item); err == nil && ok {
			by = it.UpdatedBy
		}
	}
	if baseline != "" {
		var n int
		if err := t.app.DB().NewQuery(`SELECT COUNT(*) FROM doc_versions WHERE item = {:i}`).Bind(dbx.Params{"i": item}).Row(&n); err != nil {
			return err
		}
		if n == 0 {
			if _, err := t.Take(ctx, item, TakeOpts{Kind: KindAuto, Doc: &baseline, At: first.Add(-time.Second)}); err != nil {
				return err
			}
		}
	}
	taken, err := t.Take(ctx, item, TakeOpts{Kind: kind, CreatedBy: by, Editors: editors})
	if err != nil {
		return err
	}
	t.mu.Lock()
	if st := t.states[item]; st != nil {
		st.queued, st.baseline, st.editors = false, "", nil
		if taken != nil {
			st.lastSnapshotAt = t.Now()
		}
		if !st.lastEdit.After(readAt) {
			st.dirty = false
		} else {
			st.firstEdit = st.lastEdit // edits arrived while the snapshot ran: they open the next window
		}
	}
	t.mu.Unlock()
	return nil
}

// Checkpoint is the leave trigger: it queues a snapshot when the item has unsaved edits and the last snapshot is at
// least LeaveGuard old. It is idempotent.
func (t *Tracker) Checkpoint(workspace, item string) {
	now := t.Now()
	t.mu.Lock()
	st := t.states[item]
	ok := st != nil && st.dirty && !st.queued && now.Sub(st.lastSnapshotAt) >= LeaveGuard
	if ok {
		st.queued = true
	}
	t.mu.Unlock()
	if ok {
		t.Enqueue(t.app, workspace, item, KindLeave)
	}
}

// Named takes a named snapshot immediately, even when the document equals the latest snapshot.
func (t *Tracker) Named(ctx context.Context, item, label, actor string) (*Taken, error) {
	return t.Take(ctx, item, TakeOpts{Kind: KindNamed, Label: label, CreatedBy: actor, Editors: []string{actor}, Force: true})
}

// RestorePoint snapshots the current state before a restore, unless it equals the latest snapshot.
func (t *Tracker) RestorePoint(ctx context.Context, item, actor string) (*Taken, error) {
	t.mu.Lock()
	var editors []string
	if st := t.states[item]; st != nil {
		editors = append(editors, st.editors...)
	}
	t.mu.Unlock()
	if len(editors) == 0 && actor != "" {
		editors = []string{actor}
	}
	return t.Take(ctx, item, TakeOpts{Kind: KindRestorePoint, CreatedBy: actor, Editors: editors})
}

// AfterRestore ends the editing sessions of the item and clears its dirty flag: the restored document is a snapshot of
// its own, taken by the caller.
func (t *Tracker) AfterRestore(item string) {
	t.EndSessions(item)
	t.mu.Lock()
	if st := t.states[item]; st != nil {
		st.dirty, st.queued, st.baseline, st.editors = false, false, "", nil
		st.lastSnapshotAt = t.Now()
	}
	t.mu.Unlock()
}
