// @file state.go
// @description Per-request state carried in the request context: the If-Match header of a PUT, the outcome the response writer reports, and the listing cache that makes PROPFIND depth 1 cheap.
// Used by: server.go (creates it), fs.go and files.go (use it).
//
// The WebDAV library asks for every child of a listed folder again by path (Stat, then OpenFile and Stat for each
// property request). Readdir remembers the nodes it just loaded, so those follow-up lookups cost no SQL.
package webdav

import (
	"context"
	"sync"
)

type stateKey struct{}

// outcome is what the filesystem tells the response writer about a failed or unusual write. The library maps every
// filesystem error to a generic status (405 for a failed PUT), so the real one travels out of band.
type outcome struct {
	status   int    // replaces the library's error status when set
	message  string // logged, and sent as the response body of a replaced error status
	conflict string // the path of the conflict copy a PUT created instead of overwriting
	etag     string // the ETag of that copy
}

type reqState struct {
	mu      sync.Mutex
	ifMatch string
	out     outcome
	nodes   map[string]*node
	lastErr error
}

// noteError remembers the library's last error for the request log.
func (s *reqState) noteError(err error) {
	s.mu.Lock()
	s.lastErr = err
	s.mu.Unlock()
}

// errSuffix is ": error text" for the request log, or "".
func (s *reqState) errSuffix() string {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.lastErr == nil {
		return ""
	}
	return ": " + s.lastErr.Error()
}

func withState(ctx context.Context, st *reqState) context.Context {
	return context.WithValue(ctx, stateKey{}, st)
}

// stateOf returns the request's state; callers outside a request (tests) get an empty one.
func stateOf(ctx context.Context) *reqState {
	if st, ok := ctx.Value(stateKey{}).(*reqState); ok {
		return st
	}
	return &reqState{}
}

func (s *reqState) listed(key string) *node {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.nodes[key]
}

func (s *reqState) remember(key string, n *node) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.nodes == nil {
		s.nodes = map[string]*node{}
	}
	s.nodes[key] = n
}

// forget drops the listing cache; every write calls it, so a Stat after a write sees the new state.
func (s *reqState) forget() {
	s.mu.Lock()
	s.nodes = nil
	s.mu.Unlock()
}

func (s *reqState) fail(status int, message string) {
	s.mu.Lock()
	s.out.status, s.out.message = status, message
	s.mu.Unlock()
}

func (s *reqState) outcome() outcome {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.out
}
