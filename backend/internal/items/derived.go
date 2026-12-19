// @file derived.go
// @description Derived fields of native items: docText, excerpt and previewStructured, computed from doc on every save.
// Ported from planneer@a73f6b2:backend/hooks.go:registerPageDerivedFieldsHook
//
// Planneer derived bodyText and previewStructured for pages only; Drift derives them for every native type.
// Used by: the create and update hooks.
package items

import (
	"encoding/json"
	"strings"

	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/preview"
	"drift/internal/types"
)

const (
	previewBlocks = 4   // blocks kept in previewStructured
	excerptRunes  = 200 // length of the excerpt
)

// docString returns the document as stored, or "" when there is none.
func docString(rec *core.Record) string {
	doc := strings.TrimSpace(rec.GetString("doc"))
	if doc == "null" {
		return ""
	}
	return doc
}

// referencedJSON is what item_assets is derived from: the document, then the cover. The cover (an `asset:<sha>` image) is
// metadata of every type, so a folder's cover counts too; both are JSON values, which assets.References reads in turn.
func referencedJSON(tx core.App, rec *core.Record) string {
	cover := strings.TrimSpace(rec.GetString("cover"))
	if cover == "null" {
		cover = ""
	}
	return docString(rec) + "\n" + cover + "\n" + thumbnailReferences(rec.GetString("type"), rec.GetString("thumbs")) + baseAssetText(tx, rec)
}

// thumbnailReferences lists a whiteboard's thumbnail as an asset reference, so the PNG is refcounted with the board
// and readable by the workspace's members (a blob is readable only while an item references it). Other types get
// their thumbnails from the thumbnail job, which points at the file's own version blob.
func thumbnailReferences(itemType, thumbsJSON string) string {
	if itemType != types.TypeWhiteboard {
		return ""
	}
	var thumbs map[string]string
	if err := json.Unmarshal([]byte(thumbsJSON), &thumbs); err != nil {
		return ""
	}
	refs := make([]string, 0, len(thumbs))
	for _, sha := range thumbs {
		refs = append(refs, "asset:"+sha)
	}
	encoded, _ := json.Marshal(refs)
	return string(encoded)
}

// deriveFields fills docText, excerpt and previewStructured from the document and returns the document length,
// which is the item's size. Items of other types are left alone: their text comes from extraction jobs.
func deriveFields(rec *core.Record) int64 {
	itemType := rec.GetString("type")
	if !types.IsNative(itemType) {
		return int64(rec.GetInt("size"))
	}

	doc := docString(rec)
	if itemType == types.TypeSmart || itemType == types.TypeAlbum {
		// A smart folder or album has no text of its own: its excerpt is the rule sentence, written by its hook.
		rec.Set("docText", "")
		rec.Set("previewStructured", nil)
		return int64(len(doc))
	}
	var text string
	var blocks []preview.Block
	switch itemType {
	case types.TypePage:
		derived := preview.Derive(doc, previewBlocks)
		text, blocks = derived.BodyText, derived.Blocks
	case types.TypeWhiteboard:
		text = preview.WhiteboardText(doc)
	case types.TypeTasks:
		text = preview.TasksText(doc)
	case types.TypeBase:
		text = preview.BaseText(doc)
	}

	rec.Set("docText", text)
	rec.Set("excerpt", preview.Excerpt(text, excerptRunes))
	if len(blocks) == 0 {
		rec.Set("previewStructured", nil)
	} else {
		rec.Set("previewStructured", blocks)
	}
	if itemType == types.TypeBase { // a base's size is its schema plus its rows' bytes, which change by deltas
		return int64(len(doc)) + baseRowBytesOf(rec.GetString("meta"))
	}
	return int64(len(doc))
}
