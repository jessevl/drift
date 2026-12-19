// @file filter.go
// @description Pure filtering of realtime messages for items: strips heavy fields, drops messages the folder events replace, adds patch block ids.
// Ported from planneer@a73f6b2:backend/hooks.go (registerSSEHook)
//
// Planneer stripped `content` from page messages and injected the changed blocks. Drift strips `doc`, `docText` and
// `previewStructured` from every item message, injects only the changed block ids (clients fetch the blocks), and
// drops messages for files and for folders outside the sync set, which the debounced folder events cover.
// Used by: hub.go (OnRealtimeMessageSend).
package realtime

import (
	"bytes"
	"encoding/json"

	"drift/internal/patch"
	"drift/internal/types"
)

// strippedFields never travel in realtime messages: they can be megabytes and clients fetch them on demand.
var strippedFields = []string{"doc", "docText", "previewStructured"}

// PendingLookup finds the block patch being broadcast for an item.
type PendingLookup func(id string) (patch.PendingPatchData, bool)

// itemMarker is a cheap test that a message may be about an item, so other collections skip the JSON parse.
var itemMarker = []byte(`"collectionName":"items"`)

// Filter rewrites one realtime message. keep is false when the message must not be delivered. Messages that are not
// about items (or that cannot be parsed) are returned unchanged.
func Filter(data []byte, pending PendingLookup) (out []byte, keep bool) {
	if !bytes.Contains(data, itemMarker) {
		return data, true
	}
	var msg map[string]any
	if err := json.Unmarshal(data, &msg); err != nil {
		return data, true
	}
	record, ok := msg["record"].(map[string]any)
	if !ok || record["collectionName"] != "items" {
		return data, true
	}

	if dropped(record) {
		return nil, false
	}
	for _, f := range strippedFields {
		delete(record, f)
	}

	if id, _ := record["id"].(string); id != "" && pending != nil {
		if p, ok := pending(id); ok {
			if ids := changedIDs(p); len(ids) > 0 {
				msg["changedBlockIds"] = ids
			}
			if len(p.DeletedBlocks) > 0 {
				msg["deletedBlocks"] = p.DeletedBlocks
			}
			if len(p.BlockOrders) > 0 {
				msg["blockOrders"] = p.BlockOrders
			}
		}
	}

	encoded, err := json.Marshal(msg)
	if err != nil {
		return data, true
	}
	return encoded, true
}

// dropped reports whether the record has no per-record message: files, and folders without native items
// (a folder with nativeCount 0 is loaded on demand, so its clients rely on the folder events). Records that omit
// the fields (a subscription may pick fields) are kept.
func dropped(record map[string]any) bool {
	switch record["type"] {
	case types.TypeFile:
		return true
	case types.TypeFolder:
		n, ok := record["nativeCount"].(float64)
		return ok && n == 0
	}
	return false
}

func changedIDs(p patch.PendingPatchData) []string {
	ids := make([]string, 0, len(p.ChangedBlocks))
	for id := range p.ChangedBlocks {
		ids = append(ids, id)
	}
	return ids
}
