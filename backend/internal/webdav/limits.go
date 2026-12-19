// @file limits.go
// @description Limits for the WebDAV endpoint: a token bucket per app password and a failed-sign-in counter per client address.
// Used by: server.go.
//
// A request only touches the maps in memory; limits_persist.go keeps them in the `rate_limits` table across restarts.
package webdav

import (
	"sync"
	"time"
)

// buckets is a token bucket per key: `rate` tokens a second, holding at most four seconds' worth.
type buckets struct {
	rate float64
	max  float64
	now  func() time.Time

	mu        sync.Mutex
	m         map[string]*bucket
	lastSweep time.Time
	store     *persister // nil until persist
}

type bucket struct {
	tokens float64
	at     time.Time
}

func newBuckets(perSecond int, now func() time.Time) *buckets {
	return &buckets{rate: float64(perSecond), max: float64(perSecond) * 4, now: now, m: map[string]*bucket{}}
}

// allow takes one token for key and reports whether there was one.
func (b *buckets) allow(key string) bool {
	b.mu.Lock()
	defer b.mu.Unlock()
	now := b.now()
	if now.Sub(b.lastSweep) > time.Minute {
		b.lastSweep = now
		for k, v := range b.m {
			if now.Sub(v.at) > time.Minute {
				delete(b.m, k)
			}
		}
	}
	bk, ok := b.m[key]
	if !ok {
		bk = &bucket{tokens: b.max, at: now}
		b.m[key] = bk
	}
	bk.tokens = min(b.max, bk.tokens+now.Sub(bk.at).Seconds()*b.rate)
	bk.at = now
	if bk.tokens < 1 {
		return false
	}
	bk.tokens--
	b.store.touched(b.rows)
	return true
}

// failureCounter blocks an address after too many failed sign-ins inside a window.
type failureCounter struct {
	limit  int
	window time.Duration
	now    func() time.Time

	mu    sync.Mutex
	fails map[string][]time.Time
	store *persister // nil until persist
}

func newFailureCounter(limit int, window time.Duration, now func() time.Time) *failureCounter {
	return &failureCounter{limit: limit, window: window, now: now, fails: map[string][]time.Time{}}
}

func (c *failureCounter) recent(key string) []time.Time {
	now := c.now()
	kept := c.fails[key][:0]
	for _, t := range c.fails[key] {
		if now.Sub(t) < c.window {
			kept = append(kept, t)
		}
	}
	if len(kept) == 0 {
		delete(c.fails, key)
	} else {
		c.fails[key] = kept
	}
	return kept
}

func (c *failureCounter) add(key string) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.fails[key] = append(c.recent(key), c.now())
	c.store.touched(c.rows)
}

func (c *failureCounter) blocked(key string) bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	return len(c.recent(key)) >= c.limit
}
