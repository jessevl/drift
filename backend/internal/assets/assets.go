// @file assets.go
// @description Inline asset references: finds asset:<sha256> in documents and keeps item_assets and blob reference counts exact.
// Used by: internal/items (on every save of a native item) and copy.
//
// Documents reference inline images and PDFs as "asset:<sha256>". item_assets lists which blobs an item uses; it
// drives access control, reference counts and garbage collection, and is derived from the document, never written by clients.
package assets

import (
	"encoding/json"
	"io"
	"regexp"
	"sort"
	"strings"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/blobs"
)

var refPattern = regexp.MustCompile(`^asset:([0-9a-f]{64})$`)

// References returns the distinct hashes a document references, sorted. It walks every string value, so references
// are found wherever an editor block, a whiteboard file or a future type puts them. Invalid JSON yields none.
func References(doc string) []string {
	if !strings.Contains(doc, "asset:") {
		return nil
	}
	seen := map[string]bool{}
	dec := json.NewDecoder(strings.NewReader(doc))
	for {
		tok, err := dec.Token()
		if err == io.EOF {
			break
		}
		if err != nil {
			return sortedKeys(seen) // keep what was found before the syntax error
		}
		// Keys are strings too, but only values can hold references; a key like "asset:..." is harmless to include.
		if s, ok := tok.(string); ok {
			if m := refPattern.FindStringSubmatch(s); m != nil {
				seen[m[1]] = true
			}
		}
	}
	return sortedKeys(seen)
}

func sortedKeys(m map[string]bool) []string {
	if len(m) == 0 {
		return nil
	}
	out := make([]string, 0, len(m))
	for k := range m {
		out = append(out, k)
	}
	sort.Strings(out)
	return out
}

// Rebuild makes the item's item_assets rows match the references in doc and adjusts reference counts by the
// difference: +1 for every added reference, -1 for every removed one. Hashes without a blob row in the workspace get
// a placeholder row, which the later upload fills in. Run it inside the transaction of the save.
func Rebuild(tx core.App, itemID, workspace, doc string, now time.Time) error {
	want := References(doc)

	var current []struct {
		Blob string `db:"blob"`
		SHA  string `db:"sha"`
	}
	err := tx.DB().NewQuery(`SELECT a.blob AS blob, b.sha256 AS sha FROM item_assets a JOIN blobs b ON b.id = a.blob WHERE a.item = {:item}`).
		Bind(dbx.Params{"item": itemID}).All(&current)
	if err != nil {
		return err
	}
	have := make(map[string]string, len(current))
	for _, c := range current {
		have[c.SHA] = c.Blob
	}
	wantSet := make(map[string]bool, len(want))
	for _, sha := range want {
		wantSet[sha] = true
	}

	for sha, blobID := range have {
		if wantSet[sha] {
			continue
		}
		if _, err := tx.DB().NewQuery("DELETE FROM item_assets WHERE item = {:item} AND blob = {:blob}").Bind(dbx.Params{"item": itemID, "blob": blobID}).Execute(); err != nil {
			return err
		}
		if err := blobs.AdjustRef(tx, blobID, -1, now); err != nil {
			return err
		}
	}
	for _, sha := range want {
		if _, ok := have[sha]; ok {
			continue
		}
		blobID, err := blobs.EnsureRow(tx, workspace, sha, now)
		if err != nil {
			return err
		}
		if _, err := tx.DB().NewQuery("INSERT INTO item_assets (id, item, blob) VALUES ({:id}, {:item}, {:blob})").
			Bind(dbx.Params{"id": core.GenerateDefaultRandomId(), "item": itemID, "blob": blobID}).Execute(); err != nil {
			return err
		}
		if err := blobs.AdjustRef(tx, blobID, +1, now); err != nil {
			return err
		}
	}
	return nil
}
