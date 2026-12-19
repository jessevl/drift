// @file lazy.go
// @description A value built on first use and dropped again after it has not been used for a while: the embedded city table and the Natural Earth borders (about 10 MB between them) are only needed while photos are being located, not while the server idles.
// Used by: places.go (the bundled table), geodata.go (the borders).
//
// There is no polling: the single timer exists only while the value is loaded, and when it fires it either drops the value
// or sleeps for what is left of the idle time.
package places

import (
	"sync"
	"sync/atomic"
	"time"

	"drift/internal/memory"
)

// idleUnload is how long an unused embedded table stays in memory.
const idleUnload = 5 * time.Minute

type lazy[T any] struct {
	build func() *T
	idle  time.Duration

	mu    sync.Mutex
	v     atomic.Pointer[T]
	last  atomic.Int64 // unix nanoseconds of the latest use
	timer *time.Timer
}

func newLazy[T any](build func() *T) *lazy[T] { return &lazy[T]{build: build, idle: idleUnload} }

func (l *lazy[T]) get() *T {
	if p := l.v.Load(); p != nil {
		l.last.Store(time.Now().UnixNano())
		return p
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	if p := l.v.Load(); p != nil {
		return p
	}
	p := l.build()
	l.last.Store(time.Now().UnixNano())
	l.v.Store(p)
	l.timer = time.AfterFunc(l.idle, l.check)
	return p
}

// check drops the value when it was idle for the whole time, else waits for the rest.
func (l *lazy[T]) check() {
	l.mu.Lock()
	defer l.mu.Unlock()
	if rest := l.idle - time.Since(time.Unix(0, l.last.Load())); rest > 0 {
		l.timer = time.AfterFunc(rest, l.check)
		return
	}
	l.v.Store(nil)
	l.timer = nil
	memory.ReleaseSoon()
}

// loaded reports whether the value is in memory (tests).
func (l *lazy[T]) loaded() bool { return l.v.Load() != nil }
