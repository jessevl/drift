// @file validate.go
// @description Shape checks for each native document type, run by the reader before a document is accepted.
// Used by: reader.go, excalidraw.go.
package pkg

import (
	"bytes"
	"encoding/json"
	"fmt"
	"regexp"

	"drift/internal/albumdoc"
	"drift/internal/smart"
	"drift/internal/types"
)

// AssetRefPattern matches an inline asset reference inside documents: "asset:<sha256>".
var assetRefPattern = regexp.MustCompile(`^asset:[0-9a-f]{64}$`)

// rowLayoutKey is the non-block entry the editor stores in page documents.
const rowLayoutKey = "__rowLayout"

// ValidateDoc checks that doc has the shape the type requires. The shapes are deliberately loose about
// content (editor blocks, task fields, drawing elements evolve) and strict about structure.
func ValidateDoc(itemType string, doc json.RawMessage) error {
	var err error
	switch itemType {
	case types.TypePage:
		err = validatePage(doc)
	case types.TypeTasks:
		err = validateTasks(doc)
	case types.TypeWhiteboard:
		err = validateWhiteboard(doc)
	case types.TypeBase:
		err = validateBase(doc)
	case types.TypeSmart:
		_, err = smart.Parse(doc)
	case types.TypeAlbum:
		_, err = albumdoc.Parse(doc)
	default:
		err = fmt.Errorf("%q has no document", itemType)
	}
	if err != nil {
		return fmt.Errorf("%w: %s: %v", ErrInvalidDoc, itemType, err)
	}
	return nil
}

func decodeObject(raw json.RawMessage, what string) (map[string]json.RawMessage, error) {
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 || trimmed[0] != '{' {
		return nil, fmt.Errorf("%s must be an object", what)
	}
	var obj map[string]json.RawMessage
	if err := json.Unmarshal(trimmed, &obj); err != nil {
		return nil, fmt.Errorf("%s: %v", what, err)
	}
	return obj, nil
}

func decodeArray(raw json.RawMessage, what string) ([]json.RawMessage, error) {
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 || trimmed[0] != '[' {
		return nil, fmt.Errorf("%s must be an array", what)
	}
	var arr []json.RawMessage
	if err := json.Unmarshal(trimmed, &arr); err != nil {
		return nil, fmt.Errorf("%s: %v", what, err)
	}
	return arr, nil
}

func requireString(obj map[string]json.RawMessage, key, what string) (string, error) {
	raw, ok := obj[key]
	if !ok {
		return "", fmt.Errorf("%s needs %q", what, key)
	}
	var s string
	if err := json.Unmarshal(raw, &s); err != nil || s == "" {
		return "", fmt.Errorf("%s.%s must be a non-empty string", what, key)
	}
	return s, nil
}

// validatePage expects a Yoopta block map: {"<blockId>": {"type": "Paragraph", "value": [...], "meta": {"order": 0}}}.
func validatePage(doc json.RawMessage) error {
	blocks, err := decodeObject(doc, "doc")
	if err != nil {
		return err
	}
	for id, raw := range blocks {
		if id == rowLayoutKey { // the editor's row layout map, stored next to the blocks
			if _, err := decodeObject(raw, rowLayoutKey); err != nil {
				return err
			}
			continue
		}
		what := "block " + id
		block, err := decodeObject(raw, what)
		if err != nil {
			return err
		}
		if _, err := requireString(block, "type", what); err != nil {
			return err
		}
		if _, err := decodeArray(block["value"], what+".value"); err != nil {
			return err
		}
		if metaRaw, ok := block["meta"]; ok {
			meta, err := decodeObject(metaRaw, what+".meta")
			if err != nil {
				return err
			}
			for _, key := range []string{"order", "depth"} {
				if v, ok := meta[key]; ok {
					var n float64
					if json.Unmarshal(v, &n) != nil {
						return fmt.Errorf("%s.meta.%s must be a number", what, key)
					}
				}
			}
		}
	}
	return nil
}

// validateTasks expects {"sections": [...], "viewSettings": {...}, "tasks": [{"title": ...}, ...]}.
func validateTasks(doc json.RawMessage) error {
	obj, err := decodeObject(doc, "doc")
	if err != nil {
		return err
	}
	if _, err := decodeArray(obj["sections"], "sections"); err != nil {
		return err
	}
	if _, err := decodeObject(obj["viewSettings"], "viewSettings"); err != nil {
		return err
	}
	tasks, err := decodeArray(obj["tasks"], "tasks")
	if err != nil {
		return err
	}
	for i, raw := range tasks {
		what := fmt.Sprintf("tasks[%d]", i)
		task, err := decodeObject(raw, what)
		if err != nil {
			return err
		}
		if _, err := requireString(task, "title", what); err != nil {
			return err
		}
	}
	return nil
}

// validateWhiteboard expects {"elements": {"<id>": element}, "appState": {...}, "files": {"<id>": {"asset": "asset:<sha256>"}}}.
func validateWhiteboard(doc json.RawMessage) error {
	obj, err := decodeObject(doc, "doc")
	if err != nil {
		return err
	}

	elements, err := decodeObject(obj["elements"], "elements")
	if err != nil {
		return err
	}
	for id, raw := range elements {
		what := "element " + id
		el, err := decodeObject(raw, what)
		if err != nil {
			return err
		}
		if _, err := requireString(el, "type", what); err != nil {
			return err
		}
		if rawID, ok := el["id"]; ok {
			var elID string
			if json.Unmarshal(rawID, &elID) != nil || elID != id {
				return fmt.Errorf("%s: id does not match its key", what)
			}
		}
	}

	if _, err := decodeObject(obj["appState"], "appState"); err != nil {
		return err
	}

	files, err := decodeObject(obj["files"], "files")
	if err != nil {
		return err
	}
	for id, raw := range files {
		what := "file " + id
		file, err := decodeObject(raw, what)
		if err != nil {
			return err
		}
		ref, err := requireString(file, "asset", what)
		if err != nil {
			return err
		}
		if !assetRefPattern.MatchString(ref) {
			return fmt.Errorf("%s.asset %q is not an asset:<sha256> reference", what, ref)
		}
	}
	return nil
}
