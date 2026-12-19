// @file memory.go
// @description Memory policy of the server process: a default soft memory limit (GOMEMLIMIT overrides it), a debounced release of freed memory to the operating system after heavy work, and an optional pprof listener for measuring (DRIFT_PPROF).
// Used by: cmd/drift (Configure), internal/jobs (ReleaseSoon after every job).
//
// Go keeps memory it freed for a while, and a server that decoded a 12 MP photo or read a library's search vectors
// would idle at the size of its busiest moment. The soft limit makes the collector work harder before the process grows
// past it (it never kills anything), and FreeOSMemory after a job gives the pages back so the container shows what it
// really uses.
package memory

import (
	"log"
	"net"
	"net/http"
	"net/http/pprof"
	"runtime/debug"
	"strconv"
	"strings"
	"sync"
	"time"
)

// DefaultLimit is the soft memory limit when GOMEMLIMIT is not set: decoding and scaling one photo, the search vectors of
// a large library (about 80 MB for 100,000 photos, internal/compass) and the usual server work fit inside it, and a
// process that wants more spends CPU on collection instead of growing. It is not a hard cap.
const DefaultLimit int64 = 192 << 20

// Configure sets the soft memory limit from the environment: GOMEMLIMIT wins (the runtime already applied it), then
// DRIFT_MEMORY_LIMIT_MB, then DefaultLimit. It returns the limit in bytes.
func Configure(getenv func(string) string) int64 {
	if v := strings.TrimSpace(getenv("GOMEMLIMIT")); v != "" {
		return debug.SetMemoryLimit(-1)
	}
	limit := DefaultLimit
	if v := strings.TrimSpace(getenv("DRIFT_MEMORY_LIMIT_MB")); v != "" {
		if mb, err := strconv.Atoi(v); err == nil && mb > 0 {
			limit = int64(mb) << 20
		}
	}
	debug.SetMemoryLimit(limit)
	return limit
}

var (
	mu    sync.Mutex
	timer *time.Timer
	// releaseDelay is how long ReleaseSoon waits for further work before it releases (tests shorten it).
	releaseDelay = 5 * time.Second
)

// ReleaseSoon schedules a collection and a return of free memory to the operating system, a few seconds after the
// last call: a burst of jobs releases once, at the end.
func ReleaseSoon() {
	mu.Lock()
	defer mu.Unlock()
	if timer == nil {
		timer = time.AfterFunc(releaseDelay, debug.FreeOSMemory)
		return
	}
	timer.Reset(releaseDelay)
}

// ServePprof starts the pprof handlers on addr (a loopback address such as 127.0.0.1:6060) in the background, for
// DRIFT_PPROF. It refuses a non-loopback host: the profiles expose internals.
func ServePprof(addr string) {
	host, _, err := net.SplitHostPort(addr)
	if err != nil || (host != "127.0.0.1" && host != "localhost" && host != "::1") {
		log.Printf("[memory] DRIFT_PPROF=%q ignored: use a loopback address such as 127.0.0.1:6060", addr)
		return
	}
	mux := http.NewServeMux()
	mux.HandleFunc("/debug/pprof/", pprof.Index)
	mux.HandleFunc("/debug/pprof/cmdline", pprof.Cmdline)
	mux.HandleFunc("/debug/pprof/profile", pprof.Profile)
	mux.HandleFunc("/debug/pprof/symbol", pprof.Symbol)
	mux.HandleFunc("/debug/pprof/trace", pprof.Trace)
	go func() {
		srv := &http.Server{Addr: addr, Handler: mux, ReadHeaderTimeout: 10 * time.Second}
		if err := srv.ListenAndServe(); err != nil {
			log.Printf("[memory] pprof listener: %v", err)
		}
	}()
}
