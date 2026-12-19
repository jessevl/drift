// @file revision.go
// @description The in-memory revision of each workspace: bumped whenever items or per-user item state change, so a smart folder's answer can be validated with an ETag and an unchanged workspace is answered without a query.
// Used by: the engine's hooks and ETags, and the item copy path (raw SQL writes that no record hook sees).
//
// No schema: it resets on restart, and the process id in the ETag makes a restart look like a change to every client,
// so a counter that went back to zero can never match an old validator.
package smart

import (
	"sync"
	"sync/atomic"

	"ganigeorgiev.com/pocketbase/pocketbase/tools/security"
)

var (
	revisions sync.Map // workspace id -> *atomic.Uint64
	global    atomic.Uint64
	process   = security.RandomString(6)
)

// Touch records that something a smart folder can match changed in the workspace ("" bumps every workspace).
func Touch(workspace string) {
	if workspace == "" {
		global.Add(1)
		return
	}
	c, _ := revisions.LoadOrStore(workspace, new(atomic.Uint64))
	c.(*atomic.Uint64).Add(1)
}

// Revision is the workspace's current revision.
func Revision(workspace string) uint64 {
	n := global.Load()
	if c, ok := revisions.Load(workspace); ok {
		n += c.(*atomic.Uint64).Load()
	}
	return n
}

// ProcessID identifies this server process in validators.
func ProcessID() string { return process }
