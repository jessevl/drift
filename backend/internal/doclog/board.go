// @file board.go
// @description Whiteboard documents in the history: telling a board's document from a page's, counting a board's live elements for the version list, and the text a board holds.
// Used by: Stats (snapshot.go), internal/versions.
//
// A board's document is {"elements": {"<id>": element}, "appState": {...}, "files": {...}}; a page's document is a map of
// blocks, none of which is called `appState`, so the pair of keys tells them apart without the item's type.
package doclog

import (
	"encoding/json"
	"unicode/utf8"

	"drift/internal/preview"
)

// IsBoard reports whether the document has a whiteboard's shape.
func IsBoard(doc string) bool {
	var top map[string]json.RawMessage
	if json.Unmarshal([]byte(doc), &top) != nil {
		return false
	}
	_, hasElements := top["elements"]
	_, hasAppState := top["appState"]
	return hasElements && hasAppState
}

// boardStats counts the elements that are not deleted and the characters of the board's text.
func boardStats(doc string) (elements, textLen int) {
	var parsed struct {
		Elements map[string]struct {
			IsDeleted bool `json:"isDeleted"`
		} `json:"elements"`
	}
	if json.Unmarshal([]byte(doc), &parsed) != nil {
		return 0, 0
	}
	for _, el := range parsed.Elements {
		if !el.IsDeleted {
			elements++
		}
	}
	return elements, utf8.RuneCountInString(preview.WhiteboardText(doc))
}
