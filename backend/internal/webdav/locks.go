// @file locks.go
// @description The WebDAV lock system of one workspace: the library's in-memory lock table plus a small index of the live locks by path, so the document editor can ask "is this item locked by a desktop client?" without a lock token.
// Used by: server.go (locksFor, ItemLocked); the answer feeds internal/office (a locked file opens read-only in the document editor).
//
// The library's MemLS keys locks by path and cannot be enumerated or probed without a token, so every Create,
// Refresh and Unlock is mirrored here. Locks stay in memory (no schema change) and do not survive a restart;
// an expired lock is ignored on lookup and dropped on the next write.
package webdav

import (
	"context"
	"strings"
	"sync"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"golang.org/x/net/webdav"
)

// heldLock is one live lock, by the folded path it was taken on.
type heldLock struct {
	root      string
	zeroDepth bool
	expires   time.Time // the zero time never expires (infinite timeout)
}

// trackedLocks wraps the library's lock system and remembers where each lock is.
type trackedLocks struct {
	webdav.LockSystem
	mu   sync.Mutex
	held map[string]heldLock // by token
}

func newTrackedLocks() *trackedLocks {
	return &trackedLocks{LockSystem: webdav.NewMemLS(), held: map[string]heldLock{}}
}

func expiry(now time.Time, d time.Duration) time.Time {
	if d < 0 {
		return time.Time{}
	}
	return now.Add(d)
}

// Create takes a lock and records it.
func (t *trackedLocks) Create(now time.Time, details webdav.LockDetails) (string, error) {
	token, err := t.LockSystem.Create(now, details)
	if err != nil {
		return "", err
	}
	t.mu.Lock()
	t.sweep(now)
	t.held[token] = heldLock{root: fold(cleanPath(details.Root)), zeroDepth: details.ZeroDepth, expires: expiry(now, details.Duration)}
	t.mu.Unlock()
	return token, nil
}

// Refresh extends a lock and its record.
func (t *trackedLocks) Refresh(now time.Time, token string, duration time.Duration) (webdav.LockDetails, error) {
	details, err := t.LockSystem.Refresh(now, token, duration)
	if err != nil {
		return details, err
	}
	t.mu.Lock()
	if h, ok := t.held[token]; ok {
		h.expires = expiry(now, details.Duration)
		t.held[token] = h
	}
	t.mu.Unlock()
	return details, nil
}

// Unlock releases a lock and forgets it.
func (t *trackedLocks) Unlock(now time.Time, token string) error {
	err := t.LockSystem.Unlock(now, token)
	if err == nil {
		t.mu.Lock()
		delete(t.held, token)
		t.mu.Unlock()
	}
	return err
}

// sweep drops expired records; the caller holds mu.
func (t *trackedLocks) sweep(now time.Time) {
	for token, h := range t.held {
		if !h.expires.IsZero() && !h.expires.After(now) {
			delete(t.held, token)
		}
	}
}

// covers reports whether a live lock applies to the folded path: taken on it, or on an ancestor with infinite depth.
func (t *trackedLocks) covers(p string, now time.Time) bool {
	t.mu.Lock()
	defer t.mu.Unlock()
	for _, h := range t.held {
		if !h.expires.IsZero() && !h.expires.After(now) {
			continue
		}
		if h.root == p || (!h.zeroDepth && (h.root == "/" || strings.HasPrefix(p, h.root+"/"))) {
			return true
		}
	}
	return false
}

func (t *trackedLocks) any(now time.Time) bool {
	t.mu.Lock()
	defer t.mu.Unlock()
	for _, h := range t.held {
		if h.expires.IsZero() || h.expires.After(now) {
			return true
		}
	}
	return false
}

// ItemLocked reports whether a desktop client holds a WebDAV lock that covers the item (on the file or on a folder
// above it). It is cheap when the workspace has no locks, which is the normal case.
func (s *Server) ItemLocked(ctx context.Context, workspace, item string) bool {
	v, ok := s.locks.Load(workspace)
	if !ok {
		return false
	}
	locks, ok := v.(*trackedLocks)
	now := time.Now()
	if !ok || !locks.any(now) {
		return false
	}
	p, err := s.itemPath(ctx, workspace, item)
	return err == nil && locks.covers(fold(p), now)
}

// itemPath is the WebDAV path of a live item ("/Folder/File.docx"), built from the names along its ancestors.
func (s *Server) itemPath(ctx context.Context, workspace, item string) (string, error) {
	var parts []string
	for id := item; id != ""; {
		var row struct {
			Name   string `db:"name"`
			Parent string `db:"parent"`
		}
		if err := s.app.DB().NewQuery("SELECT name, parent FROM items WHERE id = {:id} AND workspace = {:ws} AND deleted = ''").
			Bind(dbx.Params{"id": id, "ws": workspace}).WithContext(ctx).One(&row); err != nil {
			return "", err
		}
		parts = append([]string{row.Name}, parts...)
		id = row.Parent
	}
	return cleanPath(strings.Join(parts, "/")), nil
}
