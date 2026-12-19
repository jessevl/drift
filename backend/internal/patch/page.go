// @file page.go
// @description Applies a block-level patch to a page document: changed blocks, table rows and meta, block order, deletions.
// Ported from planneer@a73f6b2:backend/routes.go (handlePagePatch, the document part)
//
// Planneer also applied page metadata here; in Drift metadata is a plain record update, so a patch only touches the document.
// Used by: routes.go.
package patch

import (
	"encoding/json"
	"fmt"
	"strings"
)

// PageBody is the body of PATCH /api/items/{id}/patch.
type PageBody struct {
	// Blocks maps block id to the whole block. Keys of the form "table:row:row" and "table:meta" address parts of a table.
	Blocks map[string]json.RawMessage `json:"blocks"`
	// Deleted lists block ids, or "table:row:row" keys.
	Deleted []string `json:"deleted"`
	// BlockOrders maps block id to its new meta.order, for reordering without sending the blocks.
	BlockOrders map[string]int `json:"blockOrders"`
	// Base is the version (the item's `updated`, in Unix milliseconds) the sender last saw; 0 means none (see update).
	Base int64 `json:"base"`
}

// ApplyPage applies the patch to the page document and returns the new document. doc may be empty for a new page.
// Order: blocks (and table parts), then orders, then deletions, so a patch that moves and
// deletes the same block ends with the block gone.
func ApplyPage(doc json.RawMessage, body PageBody) (json.RawMessage, error) {
	content := make(map[string]json.RawMessage)
	if trimmed := strings.TrimSpace(string(doc)); trimmed != "" && trimmed != "null" {
		if err := json.Unmarshal(doc, &content); err != nil {
			return nil, fmt.Errorf("stored page document is not an object: %w", err)
		}
	}

	for k, v := range body.Blocks {
		if tableID, rowID, ok := splitRowKey(k); ok {
			applyTableRowChange(content, tableID, rowID, v)
			continue
		}
		if strings.HasSuffix(k, metaSuffix) {
			applyTableMetaChange(content, strings.TrimSuffix(k, metaSuffix), v)
			continue
		}
		content[k] = v
	}

	// Order-only updates change just meta.order of an existing block.
	for blockID, order := range body.BlockOrders {
		existing, ok := content[blockID]
		if !ok {
			continue
		}
		var block map[string]any
		if err := json.Unmarshal(existing, &block); err != nil {
			continue
		}
		meta, ok := block["meta"].(map[string]any)
		if !ok {
			meta = make(map[string]any)
		}
		meta["order"] = order
		block["meta"] = meta
		if updated, err := json.Marshal(block); err == nil {
			content[blockID] = updated
		}
	}

	for _, k := range body.Deleted {
		if tableID, rowID, ok := splitRowKey(k); ok {
			deleteTableRow(content, tableID, rowID)
			continue
		}
		delete(content, k)
	}

	return json.Marshal(content)
}
