// @file epoch.go
// @description A counter that changes whenever an item is renamed, moved, trashed, restored or promoted, so caches of "path to item" (WebDAV) know when to drop their entries.
// Used by: internal/webdav (path cache); bumped by move, trash, page folder and rename code.
//
// It is global rather than per workspace: structure changes are rare next to reads, and one counter cannot be
// forgotten when a new code path starts changing names.
package items

import "sync/atomic"

var structureEpoch atomic.Uint64

// Epoch returns the current structure epoch.
func Epoch() uint64 { return structureEpoch.Load() }

func bumpEpoch() { structureEpoch.Add(1) }
