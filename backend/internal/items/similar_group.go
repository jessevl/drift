// @file similar_group.go
// @description Turns a set of look-alike photos into a group the Duplicates view shows: the members as tiles, the facts that decide which copy to keep, and the suggested copy.
// Used by: similar.go and duplicates.go.
//
// The suggestion is chosen by, in order: pixels, format (HEIC and camera raw above JPEG above re-encoded WebP and the
// rest), capture date and GPS present, favourite or in an album, then the earliest upload. Each step only breaks the
// ties of the one before it, so a big original always beats a small copy that happens to be a favourite; keeping moves the
// favourite and the album places to the kept copy anyway.
package items

import (
	"strings"

	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/thumbs"
)

// PhotoFacts are what one member of a group shows next to its name.
type PhotoFacts struct {
	Pixels   float64 `json:"pixels"`
	Favorite bool    `json:"favorite"`
	Albums   int     `json:"albums"`
	Date     bool    `json:"date"`
	GPS      bool    `json:"gps"`
}

// formatRank orders file types by how much of the original they keep.
func formatRank(mime string) int {
	mime = strings.ToLower(mime)
	switch {
	case strings.Contains(mime, "heic"), strings.Contains(mime, "heif"), thumbs.KindOf(mime) == thumbs.KindRaw:
		return 3
	case mime == "image/jpeg", mime == "image/png", mime == "image/tiff":
		return 2
	}
	return 1
}

// suggest returns the index of the copy to keep.
func suggest(rows []photoRow, facts []PhotoFacts) int {
	better := func(i, j int) bool { // is i better than j
		a, b := rows[i], rows[j]
		switch {
		case facts[i].Pixels != facts[j].Pixels:
			return facts[i].Pixels > facts[j].Pixels
		case formatRank(a.Mime) != formatRank(b.Mime):
			return formatRank(a.Mime) > formatRank(b.Mime)
		}
		meta := func(f PhotoFacts) int {
			n := 0
			if f.Date {
				n++
			}
			if f.GPS {
				n++
			}
			return n
		}
		if meta(facts[i]) != meta(facts[j]) {
			return meta(facts[i]) > meta(facts[j])
		}
		keep := func(f PhotoFacts) bool { return f.Favorite || f.Albums > 0 }
		if keep(facts[i]) != keep(facts[j]) {
			return keep(facts[i])
		}
		if a.Created != b.Created {
			return a.Created < b.Created
		}
		return a.ID < b.ID
	}
	best := 0
	for i := 1; i < len(rows); i++ {
		if better(i, best) {
			best = i
		}
	}
	return best
}

// factsOf reads the favourite, album, date and position facts of the members (rows, in order).
func factsOf(app core.App, rows []photoRow) ([]PhotoFacts, error) {
	ids := make([]string, len(rows))
	for i, r := range rows {
		ids[i] = r.ID
	}
	in, params := inClause("i.id", ids)
	var got []struct {
		ID    string `db:"id"`
		Fav   int    `db:"fav"`
		Album int    `db:"albums"`
		Date  int    `db:"hasDate"`
		GPS   int    `db:"hasGPS"`
	}
	err := app.DB().NewQuery(`SELECT i.id AS id,
			EXISTS (SELECT 1 FROM user_item_state s WHERE s.item = i.id AND s.starred = 1) AS fav,
			(SELECT COUNT(*) FROM album_items a WHERE a.item = i.id) AS albums,
			(i.takenOffset IS NOT NULL OR json_extract(i.meta, '$.exif') IS NOT NULL) AS hasDate,
			(i.lat != 0 OR i.lon != 0) AS hasGPS
		FROM items i WHERE ` + in).Bind(params).All(&got)
	if err != nil {
		return nil, err
	}
	byID := map[string]PhotoFacts{}
	for _, g := range got {
		byID[g.ID] = PhotoFacts{Favorite: g.Fav == 1, Albums: g.Album, Date: g.Date == 1, GPS: g.GPS == 1}
	}
	out := make([]PhotoFacts, len(rows))
	for i, r := range rows {
		f := byID[r.ID]
		f.Pixels = r.width * r.height
		out[i] = f
	}
	return out, nil
}

// buildGroup makes the group of rows (newest first) with its suggestion and the bytes keeping it would free.
func buildGroup(app core.App, kind string, rows []photoRow) (*PhotoGroup, error) {
	if len(rows) > maxPhotoGroupItems {
		rows = rows[:maxPhotoGroupItems]
	}
	facts, err := factsOf(app, rows)
	if err != nil {
		return nil, err
	}
	best := suggest(rows, facts)
	ids := make([]string, len(rows))
	var bytes float64
	keepSHA := rows[best].blobKey()
	freed := map[string]bool{}
	for i, r := range rows {
		ids[i] = r.ID
		// Files that share the kept copy's bytes free nothing, and one blob is counted once.
		if k := r.blobKey(); k != keepSHA && !freed[k] {
			freed[k] = true
			bytes += r.Size
		}
	}
	items, err := listItemsByIDShaped(app.DB(), ids, ShapeTiles)
	if err != nil {
		return nil, err
	}
	// Keep the members and their facts aligned when a row vanished between the queries.
	factsByID := map[string]PhotoFacts{}
	for i, r := range rows {
		factsByID[r.ID] = facts[i]
	}
	outFacts := make([]PhotoFacts, len(items))
	for i, it := range items {
		outFacts[i] = factsByID[it.ID]
	}
	return &PhotoGroup{ID: rows[0].ID, Kind: kind, Suggested: rows[best].ID, Count: len(items), Bytes: bytes, Items: items, Facts: outFacts}, nil
}
