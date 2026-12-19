// @file pending.go
// @description Pending block patches: the changed block ids of a page patch, held briefly so the realtime hook can add them to the item's broadcast.
// Ported from planneer@a73f6b2:backend/hooks.go (PendingPatchData, MergePendingPatch, DeletePendingPatch)
//
// Written before the save, read by realtime.Filter while the save's messages are delivered, deleted shortly after.
// Used by: routes.go (writes) and internal/realtime (reads).
package patch

import (
	"encoding/json"
	"sync"
)

// PendingPatchData holds block changes to inject into realtime broadcasts.
type PendingPatchData struct {
	ChangedBlocks map[string]json.RawMessage `json:"changedBlocks"`
	DeletedBlocks []string                   `json:"deletedBlocks"`
	BlockOrders   map[string]int             `json:"blockOrders"` // Block ID -> new order (for reordering)
}

// pendingPatches stores patch data keyed by item id.
var pendingPatches sync.Map

// pendingPatchesMu protects read-modify-write operations on pendingPatches.
var pendingPatchesMu sync.Mutex

// MergePendingPatch adds new block changes to any existing pending patch for a page.
// This handles the race condition where multiple rapid saves occur before the broadcast is delivered.
// The block data is deep-copied so the patch does not alias the request buffer.
func MergePendingPatch(pageId string, newBlocks map[string]json.RawMessage, newDeleted []string, newBlockOrders map[string]int) {
	pendingPatchesMu.Lock()
	defer pendingPatchesMu.Unlock()

	copiedBlocks := make(map[string]json.RawMessage, len(newBlocks))
	for k, v := range newBlocks {
		copied := make(json.RawMessage, len(v))
		copy(copied, v)
		copiedBlocks[k] = copied
	}

	copiedDeleted := make([]string, len(newDeleted))
	copy(copiedDeleted, newDeleted)

	copiedBlockOrders := make(map[string]int, len(newBlockOrders))
	for k, v := range newBlockOrders {
		copiedBlockOrders[k] = v
	}

	existing, ok := pendingPatches.Load(pageId)
	if !ok {
		pendingPatches.Store(pageId, PendingPatchData{
			ChangedBlocks: copiedBlocks,
			DeletedBlocks: copiedDeleted,
			BlockOrders:   copiedBlockOrders,
		})
		return
	}

	patch := existing.(PendingPatchData)

	// Merge changed blocks (new values override old)
	if patch.ChangedBlocks == nil {
		patch.ChangedBlocks = make(map[string]json.RawMessage)
	}
	for k, v := range copiedBlocks {
		patch.ChangedBlocks[k] = v
	}

	// Merge block orders (new values override old)
	if patch.BlockOrders == nil {
		patch.BlockOrders = make(map[string]int)
	}
	for k, v := range copiedBlockOrders {
		patch.BlockOrders[k] = v
	}

	// Merge deleted blocks (deduplicate)
	deletedSet := make(map[string]bool)
	for _, d := range patch.DeletedBlocks {
		deletedSet[d] = true
	}
	for _, d := range copiedDeleted {
		deletedSet[d] = true
	}
	// Remove from deleted if it was re-added
	for k := range copiedBlocks {
		delete(deletedSet, k)
	}
	patch.DeletedBlocks = make([]string, 0, len(deletedSet))
	for d := range deletedSet {
		patch.DeletedBlocks = append(patch.DeletedBlocks, d)
	}
	// Also remove from changedBlocks if it's being deleted
	for _, d := range copiedDeleted {
		delete(patch.ChangedBlocks, d)
	}
	// Remove from blockOrders if deleted
	for _, d := range copiedDeleted {
		delete(patch.BlockOrders, d)
	}

	pendingPatches.Store(pageId, patch)
}

// DeletePendingPatch removes the pending patch for a page.
func DeletePendingPatch(pageId string) {
	pendingPatches.Delete(pageId)
}

// Pending returns the pending patch of a page, if there is one. Every client receiving the broadcast reads it,
// so reading does not remove it.
func Pending(pageId string) (PendingPatchData, bool) {
	v, ok := pendingPatches.Load(pageId)
	if !ok {
		return PendingPatchData{}, false
	}
	return v.(PendingPatchData), true
}
