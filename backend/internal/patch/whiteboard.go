// @file whiteboard.go
// @description Element-level merge for whiteboards, using Excalidraw's reconcile rule.
// Based on the Excalidraw reconcile rule (version, then versionNonce); there is no Planneer counterpart.
//
// An element patch is order-independent: the higher version wins, and on equal versions the lower versionNonce wins,
// so every server that sees the same patches in any order ends with the same elements.
// Used by: routes.go.
package patch

import (
	"encoding/json"
	"fmt"
	"strings"
)

// ElementsBody is the body of PATCH /api/items/{id}/elements.
type ElementsBody struct {
	Elements map[string]json.RawMessage `json:"elements"`
	// Deleted lists element ids to turn into tombstones. Clients that track versions send tombstones as elements
	// (isDeleted true, a bumped version), which merge order-independently; this list is for the simple case.
	Deleted  []string        `json:"deleted"`
	AppState json.RawMessage `json:"appState"`
	// Files adds images to the board: file id -> {"asset": "asset:<sha256>", ...}. A file is immutable (its id is a hash
	// of its content in Excalidraw), so an id the board already has is kept and the rest is added; a patch never removes
	// a file, since an element deleted on one device may come back through an undo on another.
	Files map[string]json.RawMessage `json:"files"`
	// Base is the version (the item's `updated`, in Unix milliseconds) the sender last saw; 0 means none (see update).
	Base int64 `json:"base"`
}

// element holds the fields the merge decides on; the rest of the element is kept as it came.
type element struct {
	Version      int64 `json:"version"`
	VersionNonce int64 `json:"versionNonce"`
	IsDeleted    bool  `json:"isDeleted"`
}

func parseElement(raw json.RawMessage) (element, map[string]json.RawMessage, error) {
	var meta element
	if err := json.Unmarshal(raw, &meta); err != nil {
		return meta, nil, err
	}
	var full map[string]json.RawMessage
	if err := json.Unmarshal(raw, &full); err != nil {
		return meta, nil, err
	}
	return meta, full, nil
}

// incomingWins reports whether the incoming element replaces the stored one.
func incomingWins(stored, incoming element) bool {
	if incoming.Version != stored.Version {
		return incoming.Version > stored.Version
	}
	return incoming.VersionNonce < stored.VersionNonce
}

// ApplyElements merges the patch into the whiteboard document and returns the new document.
func ApplyElements(doc json.RawMessage, body ElementsBody) (json.RawMessage, error) {
	var top map[string]json.RawMessage
	if trimmed := strings.TrimSpace(string(doc)); trimmed != "" && trimmed != "null" {
		if err := json.Unmarshal(doc, &top); err != nil {
			return nil, fmt.Errorf("stored whiteboard document is not an object: %w", err)
		}
	}
	if top == nil {
		top = make(map[string]json.RawMessage)
	}
	elements := make(map[string]json.RawMessage)
	if raw, ok := top["elements"]; ok {
		if err := json.Unmarshal(raw, &elements); err != nil {
			return nil, fmt.Errorf("stored whiteboard elements are not an object: %w", err)
		}
		if elements == nil { // "elements": null
			elements = make(map[string]json.RawMessage)
		}
	}

	for id, raw := range body.Elements {
		incoming, _, err := parseElement(raw)
		if err != nil {
			return nil, fmt.Errorf("element %s: %w", id, err)
		}
		if stored, ok := elements[id]; ok {
			current, _, err := parseElement(stored)
			if err == nil && !incomingWins(current, incoming) {
				continue
			}
		}
		elements[id] = raw
	}

	for _, id := range body.Deleted {
		tombstone, err := tombstoneOf(id, elements[id])
		if err != nil {
			return nil, err
		}
		elements[id] = tombstone
	}

	encoded, err := json.Marshal(elements)
	if err != nil {
		return nil, err
	}
	top["elements"] = encoded
	if _, ok := top["appState"]; !ok {
		top["appState"] = json.RawMessage(`{}`)
	}
	if _, ok := top["files"]; !ok {
		top["files"] = json.RawMessage(`{}`)
	}
	if len(body.AppState) > 0 && string(body.AppState) != "null" {
		top["appState"] = body.AppState
	}
	if len(body.Files) > 0 {
		files := make(map[string]json.RawMessage)
		if err := json.Unmarshal(top["files"], &files); err != nil {
			return nil, fmt.Errorf("stored whiteboard files are not an object: %w", err)
		}
		if files == nil { // "files": null
			files = make(map[string]json.RawMessage)
		}
		for id, raw := range body.Files {
			if _, ok := files[id]; !ok {
				files[id] = raw
			}
		}
		encoded, err := json.Marshal(files)
		if err != nil {
			return nil, err
		}
		top["files"] = encoded
	}
	return json.Marshal(top)
}

// tombstoneOf marks an element deleted and keeps its version. An element that was never seen becomes a bare tombstone.
func tombstoneOf(id string, stored json.RawMessage) (json.RawMessage, error) {
	full := map[string]json.RawMessage{}
	if len(stored) > 0 {
		if err := json.Unmarshal(stored, &full); err != nil {
			return nil, fmt.Errorf("element %s: %w", id, err)
		}
	} else {
		full["id"] = mustJSON(id)
		full["type"] = mustJSON("rectangle")
		full["version"] = mustJSON(0)
		full["versionNonce"] = mustJSON(0)
	}
	full["isDeleted"] = json.RawMessage(`true`)
	return json.Marshal(full)
}

func mustJSON(v any) json.RawMessage {
	b, _ := json.Marshal(v)
	return b
}
