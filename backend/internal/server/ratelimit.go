// @file ratelimit.go
// @description The rate limiters, from Frameer's Go kit (ratelimit): sliding windows keyed by a string (client IP,
// user id, link), kept in the rate_limits table (migration 032f) across restarts and written on shutdown.
// Used by: auth rate limiting middleware, user lookup, the device and sharing routes, server.go (flush on terminate).
package server

import (
	"time"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"github.com/jessevl/frameer/go/ratelimit"
)

// RateLimiter allows at most limit events per key within any window.
type RateLimiter = ratelimit.Limiter

// registerFlusher adds f (the WebDAV server's limits) to what flushLimiters writes.
func registerFlusher(app core.App, f ratelimit.Flusher) { ratelimit.Register(app, f) }

// persistentLimiter makes a limiter whose windows survive restarts and registers it for flushLimiters.
func persistentLimiter(app core.App, bucket string, limit int, window time.Duration) (*RateLimiter, error) {
	return ratelimit.Persistent(app, bucket, ratelimit.New(limit, window))
}

// flushLimiters writes the pending windows of every limiter of app; the terminate hook calls it.
func flushLimiters(app core.App) { ratelimit.FlushAll(app) }
