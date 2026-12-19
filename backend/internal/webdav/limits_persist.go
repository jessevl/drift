// @file limits_persist.go
// @description Keeps the WebDAV limiters (the token bucket per app password, the failed sign-in counter per address) in the
// `rate_limits` table, so a restart neither refills every bucket nor forgets the failures.
// Used by: server.go, internal/server (flush on shutdown).
//
// Same table and write pattern as the other limiters (Frameer's go/ratelimit, migration 032f): the maps in
// memory stay the only thing a request touches; changes are written at most once per flushEvery in their own goroutine, and
// Flush writes synchronously for shutdown. A token bucket row holds the time of its last refill in `windowStart` and its
// tokens in thousandths in `count`; a failure row holds the oldest failure inside the window and the number of failures
// (reloaded as that many failures at that time, which can release an address early but never holds it longer).
package webdav

import (
	"fmt"
	"log"
	"sync"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

// Bucket names in rate_limits.
const (
	bucketTokens   = "dav-tokens"
	bucketFailures = "dav-failures"
)

// flushEvery is how often changed state is written; a crash loses at most this much.
const flushEvery = 5 * time.Second

type limitRow struct {
	Key         string `db:"key"`
	WindowStart int64  `db:"windowStart"`
	Count       int64  `db:"count"`
}

// persister writes one limiter's rows, throttled.
type persister struct {
	app    core.App
	bucket string
	now    func() time.Time

	mu        sync.Mutex // guards the fields below
	dirty     bool
	flushing  bool
	lastFlush time.Time
	writeMu   sync.Mutex // serializes the writes of this bucket
}

func load(app core.App, bucket string) ([]limitRow, error) {
	var rows []limitRow
	if err := app.DB().NewQuery("SELECT key, windowStart, count FROM rate_limits WHERE bucket = {:b}").
		Bind(dbx.Params{"b": bucket}).All(&rows); err != nil {
		return nil, fmt.Errorf("load rate limits %s: %w", bucket, err)
	}
	return rows, nil
}

// touched notes a change and starts a write when one is due. save collects the rows to write; it runs without p.mu held.
func (p *persister) touched(save func() []limitRow) {
	if p == nil {
		return
	}
	now := p.now()
	p.mu.Lock()
	p.dirty = true
	if p.flushing || now.Sub(p.lastFlush) < flushEvery {
		p.mu.Unlock()
		return
	}
	p.flushing, p.lastFlush = true, now
	p.mu.Unlock()
	go func() {
		if err := p.flush(save); err != nil {
			log.Printf("[webdav] %v", err)
		}
		p.mu.Lock()
		p.flushing = false
		p.mu.Unlock()
	}()
}

// flush writes the rows if anything changed since the last write.
func (p *persister) flush(save func() []limitRow) error {
	if p == nil {
		return nil
	}
	p.mu.Lock()
	if !p.dirty {
		p.mu.Unlock()
		return nil
	}
	p.dirty = false
	p.mu.Unlock()

	rows := save()
	p.writeMu.Lock()
	defer p.writeMu.Unlock()
	err := p.app.RunInTransaction(func(tx core.App) error {
		if _, err := tx.DB().NewQuery("DELETE FROM rate_limits WHERE bucket = {:b}").Bind(dbx.Params{"b": p.bucket}).Execute(); err != nil {
			return err
		}
		for _, r := range rows {
			if _, err := tx.DB().NewQuery("INSERT INTO rate_limits (bucket, key, windowStart, count) VALUES ({:b}, {:k}, {:s}, {:c})").
				Bind(dbx.Params{"b": p.bucket, "k": r.Key, "s": r.WindowStart, "c": r.Count}).Execute(); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		p.mu.Lock()
		p.dirty = true
		p.mu.Unlock()
		return fmt.Errorf("save rate limits %s: %w", p.bucket, err)
	}
	return nil
}

// persist loads the stored buckets and writes later changes back. Call it once, before the limiter serves.
func (b *buckets) persist(app core.App) error {
	rows, err := load(app, bucketTokens)
	if err != nil {
		return err
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	now := b.now()
	for _, r := range rows {
		at := time.UnixMilli(r.WindowStart)
		if at.After(now) || r.Count < 0 {
			continue
		}
		// A bucket idle for a minute is full again and is not worth a row.
		if now.Sub(at) > time.Minute {
			continue
		}
		b.m[r.Key] = &bucket{tokens: min(b.max, float64(r.Count)/1000), at: at}
	}
	b.store = &persister{app: app, bucket: bucketTokens, now: b.now}
	return nil
}

// rows is the state to write: the buckets that were used in the last minute.
func (b *buckets) rows() []limitRow {
	b.mu.Lock()
	defer b.mu.Unlock()
	now := b.now()
	out := make([]limitRow, 0, len(b.m))
	for key, bk := range b.m {
		if now.Sub(bk.at) > time.Minute {
			continue
		}
		out = append(out, limitRow{Key: key, WindowStart: bk.at.UnixMilli(), Count: int64(bk.tokens * 1000)})
	}
	return out
}

// persist loads the stored failures and writes later changes back. Call it once, before the counter serves.
func (c *failureCounter) persist(app core.App) error {
	rows, err := load(app, bucketFailures)
	if err != nil {
		return err
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	now := c.now()
	for _, r := range rows {
		start := time.UnixMilli(r.WindowStart)
		if now.Sub(start) >= c.window || r.Count <= 0 {
			continue
		}
		events := make([]time.Time, min(r.Count, int64(c.limit)))
		for i := range events {
			events[i] = start
		}
		c.fails[r.Key] = events
	}
	c.store = &persister{app: app, bucket: bucketFailures, now: c.now}
	return nil
}

// rows is the state to write: per address the oldest failure inside the window and how many there are.
func (c *failureCounter) rows() []limitRow {
	c.mu.Lock()
	defer c.mu.Unlock()
	keys := make([]string, 0, len(c.fails))
	for key := range c.fails {
		keys = append(keys, key)
	}
	out := make([]limitRow, 0, len(keys))
	for _, key := range keys {
		if recent := c.recent(key); len(recent) > 0 {
			out = append(out, limitRow{Key: key, WindowStart: recent[0].UnixMilli(), Count: int64(len(recent))})
		}
	}
	return out
}

// PersistLimits loads the limiters' stored state and keeps writing it back (see the file comment).
func (s *Server) PersistLimits() error {
	if err := s.limits.persist(s.app); err != nil {
		return err
	}
	return s.failures.persist(s.app)
}

// Flush writes the limiters' pending state now; the terminate hook calls it.
func (s *Server) Flush() error {
	var first error
	if err := s.limits.store.flush(s.limits.rows); err != nil {
		first = err
	}
	if err := s.failures.store.flush(s.failures.rows); err != nil && first == nil {
		first = err
	}
	return first
}
