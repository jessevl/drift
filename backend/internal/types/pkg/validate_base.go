// @file validate_base.go
// @description Shape check of a base's document (schema and views), run by the reader before a `.dbase` package or JSON file is accepted.
// Used by: validate.go (ValidateDoc).
package pkg

import (
	"encoding/json"
	"fmt"
	"regexp"
)

// maxBaseDoc is the largest schema-and-views document of a base (the same cap the item hooks enforce).
const maxBaseDoc = 500_000

var baseIDPattern = regexp.MustCompile(`^[A-Za-z0-9_]{1,40}$`)

// validateBase expects {"version": 1, "primaryField": "<id>", "fields": {"<id>": {"type": "..."}}, "fieldOrder": [...],
// "views": {"<id>": {"type": "..."}}, "viewOrder": [...]}. Field types and view settings are the client's to evolve,
// so only the structure and the ids are checked; rows are validated against the fields when they are written.
func validateBase(doc json.RawMessage) error {
	if len(doc) > maxBaseDoc {
		return fmt.Errorf("a base's fields and views may take %d bytes, this has %d", maxBaseDoc, len(doc))
	}
	obj, err := decodeObject(doc, "doc")
	if err != nil {
		return err
	}
	var version int
	if raw, ok := obj["version"]; !ok || json.Unmarshal(raw, &version) != nil || version != 1 {
		return fmt.Errorf("doc.version must be 1")
	}
	for _, key := range []string{"fields", "views"} {
		raw, ok := obj[key]
		if !ok {
			return fmt.Errorf("doc needs %q", key)
		}
		entries, err := decodeObject(raw, "doc."+key)
		if err != nil {
			return err
		}
		for id, entry := range entries {
			if !baseIDPattern.MatchString(id) {
				return fmt.Errorf("doc.%s has the invalid id %q", key, id)
			}
			item, err := decodeObject(entry, "doc."+key+"."+id)
			if err != nil {
				return err
			}
			if _, err := requireString(item, "type", "doc."+key+"."+id); err != nil {
				return err
			}
		}
	}
	for _, key := range []string{"fieldOrder", "viewOrder"} {
		if raw, ok := obj[key]; ok {
			if _, err := decodeArray(raw, "doc."+key); err != nil {
				return err
			}
		}
	}
	return nil
}
