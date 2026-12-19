// @file words.go
// @description The search words of a photo or video: where it was taken (city, region and country in English and the pack languages), the camera make and model, and the month and year ("June 2024"), so typing "Portugal", "Sony" or "June 2024" finds it. They are stored in `docText`, which the full-text index already covers; a photo or video has no other text.
// Used by: internal/extract (after extraction and the backfill), internal/items (a location set by hand).
package mediawords

import (
	"encoding/json"
	"strings"
	"time"

	"drift/internal/places"
)

// Words builds the words from an item's `meta` JSON and its `takenAt` ("2026-09-12 14:03:00.000Z"). Empty when nothing is known.
func Words(meta, takenAt string) string {
	var parts []string
	var m struct {
		Place json.RawMessage `json:"place"`
		Exif  struct {
			Camera string `json:"camera"`
		} `json:"exif"`
	}
	if meta != "" && json.Unmarshal([]byte(meta), &m) == nil {
		if ref, ok := places.ParseRef(string(m.Place)); ok {
			if w := ref.Words(); w != "" {
				parts = append(parts, w)
			}
		}
		if cam := strings.TrimSpace(m.Exif.Camera); cam != "" {
			parts = append(parts, cam)
		}
	}
	if len(takenAt) >= 7 {
		if t, err := time.Parse("2006-01", takenAt[:7]); err == nil {
			parts = append(parts, t.Month().String()+" "+t.Format("2006"))
		}
	}
	return strings.Join(parts, " ")
}
