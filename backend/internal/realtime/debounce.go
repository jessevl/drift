// @file debounce.go
// @description Collects "this folder changed" signals and hands them out in batches, so a bulk operation sends one message per folder per interval.
// Used by: hub.go. The interval is driven by the caller, so tests control time with a fake clock.
package realtime

import "sync"

// Change is the accumulated signal for one folder.
type Change struct {
	Workspace string
	// Folder is the folder id, or RootPrefix + workspace id for the workspace root.
	Folder string
	// Count is how many changes were collected since the last batch.
	Count int
}

// RootPrefix starts the folder key of a workspace root, which has no item id.
const RootPrefix = "root:"

// StructurePrefix starts the key of a workspace's structure signal: something in the workspace was moved, copied,
// trashed, restored, promoted or demoted by a service that writes with SQL, so no per-item event went out.
const StructurePrefix = "structure:"

// StructureKey returns the key (and, after TopicPrefix, the topic) of a workspace's structure signal.
func StructureKey(workspace string) string { return StructurePrefix + workspace }

// FolderKey returns the key under which changes of a folder are announced; "" means the workspace root.
func FolderKey(workspace, folder string) string {
	if folder == "" {
		return RootPrefix + workspace
	}
	return folder
}

// Debouncer accumulates changes until Take is called.
type Debouncer struct {
	mu      sync.Mutex
	pending map[string]*Change
	// wake, if set, is signalled (without blocking) when a change is added, so the hub flushes only when there is something.
	wake chan<- struct{}
}

// NewDebouncer creates an empty debouncer.
func NewDebouncer() *Debouncer {
	return &Debouncer{pending: make(map[string]*Change)}
}

// Add records one change in each of the folders (use "" for the workspace root). Duplicates in one call count once.
func (d *Debouncer) Add(workspace string, folders ...string) {
	d.mu.Lock()
	defer d.mu.Unlock()
	signal(d.wake)
	seen := make(map[string]bool, len(folders))
	for _, f := range folders {
		key := FolderKey(workspace, f)
		if seen[key] {
			continue
		}
		seen[key] = true
		c := d.pending[key]
		if c == nil {
			c = &Change{Workspace: workspace, Folder: key}
			d.pending[key] = c
		}
		c.Count++
	}
}

// Take returns the collected changes, one per folder, and starts over.
func (d *Debouncer) Take() []Change {
	d.mu.Lock()
	defer d.mu.Unlock()
	if len(d.pending) == 0 {
		return nil
	}
	out := make([]Change, 0, len(d.pending))
	for _, c := range d.pending {
		out = append(out, *c)
	}
	d.pending = make(map[string]*Change)
	return out
}

// signal wakes a listener without ever blocking the writer.
func signal(c chan<- struct{}) {
	if c == nil {
		return
	}
	select {
	case c <- struct{}{}:
	default:
	}
}
