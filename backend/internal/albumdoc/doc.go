// @file doc.go
// @description The document of an album (`.dalbum`): a manual album (a list kept in `album_items`, the document only holds its cover and sort) or a smart album (a smart-folder rule document that may show photos and videos only).
// Used by: internal/items (validation, excerpt), internal/types/pkg (package validation), internal/albums.
//
// A leaf package like internal/smart, so the item hooks and the package reader can validate without importing the endpoints.
// `entries` exists only in packages: a downloaded manual album lists its photos by content hash and name, and an upload
// resolves them to photos of the workspace (the document stored on the item never keeps them).
package albumdoc

import (
	"bytes"
	"encoding/json"
	"fmt"

	"drift/internal/smart"
)

// Kinds and sorts.
const (
	KindManual = "manual"
	KindSmart  = "smart"

	SortTaken  = "taken"
	SortAdded  = "added"
	SortManual = "manual"
)

// EmptyDoc is the document of a new manual album.
const EmptyDoc = `{"version":1,"kind":"manual","sort":"taken"}`

// MaxEntries bounds a package's photo list.
const MaxEntries = 100_000

// Entry is one photo of a packaged manual album.
type Entry struct {
	SHA256 string `json:"sha256"`
	Name   string `json:"name"`
}

// Doc is the album document.
type Doc struct {
	Version int    `json:"version"`
	Kind    string `json:"kind"`
	// Cover is a photo id; for a manual album it must be a member (checked by the cover endpoint).
	Cover string `json:"cover,omitempty"`
	// Sort orders a manual album.
	Sort string `json:"sort,omitempty"`
	// Rules is the smart album's rule document.
	Rules   json.RawMessage `json:"rules,omitempty"`
	Entries []Entry         `json:"entries,omitempty"`
}

// Parse reads and validates an album document; unknown keys are errors.
func Parse(raw []byte) (Doc, error) {
	var d Doc
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&d); err != nil {
		return d, fmt.Errorf("album document: %v", err)
	}
	return d, d.Validate()
}

// Validate checks the document.
func (d Doc) Validate() error {
	if d.Version != 1 {
		return fmt.Errorf("album document: version must be 1")
	}
	switch d.Kind {
	case KindManual:
		switch d.Sort {
		case SortTaken, SortAdded, SortManual:
		default:
			return fmt.Errorf("album document: sort must be taken, added or manual")
		}
		if len(d.Rules) > 0 {
			return fmt.Errorf("album document: a manual album has no rules")
		}
		if len(d.Entries) > MaxEntries {
			return fmt.Errorf("album document: too many entries")
		}
	case KindSmart:
		if len(d.Entries) > 0 || d.Sort != "" {
			return fmt.Errorf("album document: a smart album has rules, not a list")
		}
		rules, err := d.SmartDoc()
		if err != nil {
			return err
		}
		if len(rules.Show) != 1 || rules.Show[0] != "photo" {
			return fmt.Errorf("album document: a smart album shows photos only (show: [\"photo\"])")
		}
	default:
		return fmt.Errorf("album document: kind must be manual or smart")
	}
	return nil
}

// SmartDoc parses the rules of a smart album.
func (d Doc) SmartDoc() (smart.Doc, error) {
	if len(d.Rules) == 0 {
		return smart.Doc{}, fmt.Errorf("album document: a smart album needs rules")
	}
	return smart.Parse(d.Rules)
}
