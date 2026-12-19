// @file tables.go
// @description Row and meta operations on advanced-table blocks inside a page document.
// Ported from planneer@a73f6b2:backend/routes.go (applyTableRowChange, applyTableMetaChange, deleteTableRow)
//
// A patch addresses table parts with granular keys: "tableId:row:rowId" for one row, "tableId:meta" for the table's props.
// Used by: page.go.
package patch

import (
	"encoding/json"
	"log"
	"strings"
)

const (
	rowSeparator = ":row:"
	metaSuffix   = ":meta"
)

// splitRowKey parses "tableId:row:rowId".
func splitRowKey(key string) (tableID, rowID string, ok bool) {
	if !strings.Contains(key, rowSeparator) {
		return "", "", false
	}
	parts := strings.Split(key, rowSeparator)
	if len(parts) != 2 {
		return "", "", false
	}
	return parts[0], parts[1], true
}

// tableElement loads the table block and its first element (value[0]).
func tableElement(content map[string]json.RawMessage, tableID string) (block map[string]any, value []any, element map[string]any, ok bool) {
	existing, exists := content[tableID]
	if !exists {
		log.Printf("[patch] table block %s not found", tableID)
		return nil, nil, nil, false
	}
	if err := json.Unmarshal(existing, &block); err != nil {
		log.Printf("[patch] table block %s is not an object: %v", tableID, err)
		return nil, nil, nil, false
	}
	value, ok = block["value"].([]any)
	if !ok || len(value) == 0 {
		log.Printf("[patch] table block %s has invalid value structure", tableID)
		return nil, nil, nil, false
	}
	element, ok = value[0].(map[string]any)
	if !ok {
		log.Printf("[patch] table block %s has invalid table element", tableID)
		return nil, nil, nil, false
	}
	return block, value, element, true
}

// store writes the modified table element back into the block and the block back into the document.
func storeTable(content map[string]json.RawMessage, tableID string, block map[string]any, value []any, element map[string]any) {
	value[0] = element
	block["value"] = value
	if updated, err := json.Marshal(block); err == nil {
		content[tableID] = updated
	}
}

// applyTableRowChange merges a row into an advanced-table block's children, replacing the row with the same id or appending.
func applyTableRowChange(content map[string]json.RawMessage, tableID, rowID string, rowData json.RawMessage) {
	block, value, element, ok := tableElement(content, tableID)
	if !ok {
		return
	}
	children, ok := element["children"].([]any)
	if !ok {
		children = make([]any, 0)
	}

	var newRow map[string]any
	if err := json.Unmarshal(rowData, &newRow); err != nil {
		log.Printf("[patch] row %s of table %s is not an object: %v", rowID, tableID, err)
		return
	}

	found := false
	for i, child := range children {
		if row, ok := child.(map[string]any); ok && row["id"] == rowID {
			children[i] = newRow
			found = true
			break
		}
	}
	if !found {
		children = append(children, newRow)
	}
	element["children"] = children
	storeTable(content, tableID, block, value, element)
}

// applyTableMetaChange replaces an advanced-table block's element props.
func applyTableMetaChange(content map[string]json.RawMessage, tableID string, metaData json.RawMessage) {
	block, value, element, ok := tableElement(content, tableID)
	if !ok {
		return
	}
	var newProps map[string]any
	if err := json.Unmarshal(metaData, &newProps); err != nil {
		log.Printf("[patch] meta of table %s is not an object: %v", tableID, err)
		return
	}
	element["props"] = newProps
	storeTable(content, tableID, block, value, element)
}

// deleteTableRow removes a row from an advanced-table block's children.
func deleteTableRow(content map[string]json.RawMessage, tableID, rowID string) {
	existing, exists := content[tableID]
	if !exists {
		return
	}
	var block map[string]any
	if err := json.Unmarshal(existing, &block); err != nil {
		return
	}
	value, ok := block["value"].([]any)
	if !ok || len(value) == 0 {
		return
	}
	element, ok := value[0].(map[string]any)
	if !ok {
		return
	}
	children, ok := element["children"].([]any)
	if !ok {
		return
	}
	kept := make([]any, 0, len(children))
	for _, child := range children {
		if row, ok := child.(map[string]any); ok && row["id"] != rowID {
			kept = append(kept, row)
		}
	}
	element["children"] = kept
	storeTable(content, tableID, block, value, element)
}
