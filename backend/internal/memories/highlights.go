// @file highlights.go
// @description The Highlights generator: a memory per month (the last 12 complete months, and the current one after day 20) with at least 40 photos that are not screenshots, and the deterministic story selection behind it.
// Used by: Generate, GET /api/memories/{id}/items (story order).
//
// Selection, with no scoring model: favourites first, then one photo per day round-robin across the days of the month
// (so ten shots of one afternoon do not fill the story), skipping near-duplicates (the stored `thumbHash` equal or within
// a small distance of one already chosen) and keeping videos to one in five. The title says "Highlights", never "Best".
package memories

import (
	"drift/internal/photoscope"
	"encoding/base64"
	"fmt"
	"sort"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

// Highlights parameters.
const (
	minHighlightPhotos = 40
	highlightMonths    = 12
	currentMonthAfter  = 20 // the current month counts once this day has passed
	storyLength        = 30
	// nearDuplicateDistance is the mean absolute difference per byte below which two thumb hashes are one picture.
	nearDuplicateDistance = 1.5
)

// nearDuplicate compares two stored thumb hashes (base64). Unknown hashes are never duplicates.
func nearDuplicate(a, b string) bool {
	if a == "" || b == "" {
		return false
	}
	if a == b {
		return true
	}
	da, errA := base64.StdEncoding.DecodeString(a)
	db, errB := base64.StdEncoding.DecodeString(b)
	if errA != nil || errB != nil || len(da) != len(db) || len(da) == 0 {
		return false
	}
	sum := 0
	for i := range da {
		d := int(da[i]) - int(db[i])
		if d < 0 {
			d = -d
		}
		sum += d
	}
	return float64(sum)/float64(len(da)) < nearDuplicateDistance
}

// selectStory chooses up to `limit` photos from a month, oldest first in, story order out.
func selectStory(photos []photo, fav favourites, limit int) []photo {
	var chosen []photo
	videos := 0
	taken := map[string]bool{}
	try := func(p photo) bool {
		if taken[p.ID] {
			return false
		}
		if p.Video && (videos+1)*5 > len(chosen)+1 {
			return false
		}
		for _, c := range chosen {
			if nearDuplicate(c.ThumbHash, p.ThumbHash) {
				return false
			}
		}
		taken[p.ID] = true
		chosen = append(chosen, p)
		if p.Video {
			videos++
		}
		return true
	}
	for _, p := range photos {
		if len(chosen) >= limit {
			return chosen
		}
		if fav.byID[p.ID] {
			try(p)
		}
	}
	// Round robin over the days: round r takes the r-th remaining photo of each day, in day order.
	byDay := map[string][]photo{}
	var days []string
	for _, p := range photos {
		day := p.TakenAt[:min(10, len(p.TakenAt))]
		if _, ok := byDay[day]; !ok {
			days = append(days, day)
		}
		byDay[day] = append(byDay[day], p)
	}
	sort.Strings(days)
	for round := 0; len(chosen) < limit; round++ {
		progressed := false
		for _, day := range days {
			list := byDay[day]
			if round >= len(list) {
				continue
			}
			progressed = true
			if len(chosen) >= limit {
				break
			}
			try(list[round])
		}
		if !progressed {
			break
		}
	}
	return chosen
}

// StoryIDs returns the photos of a Highlights memory in story order.
func (r Rules) StoryIDs(app core.App, workspace string, fav favourites) ([]string, error) {
	photos, err := r.Photos(app, workspace)
	if err != nil {
		return nil, err
	}
	story := selectStory(photos, fav, storyLength)
	ids := make([]string, len(story))
	for i, p := range story {
		ids[i] = p.ID
	}
	return ids, nil
}

// monthCount counts the photos and videos of [from, to) that are not screenshots using two index-only counts.
func monthCount(app core.App, workspace string, from, to time.Time) (int, error) {
	p := dbx.Params{"ws": workspace, "from": dbTime(from), "to": dbTime(to)}
	var total, shots int
	if err := app.DB().NewQuery(`SELECT COUNT(*) FROM items INDEXED BY idx_items_media_local WHERE workspace = {:ws} AND type = 'file'
		AND (mime LIKE 'image/%' OR mime LIKE 'video/%') AND deleted = '' AND takenLocal >= {:from} AND takenLocal < {:to} AND ` + photoscope.Condition("items")).Bind(p).Row(&total); err != nil {
		return 0, fmt.Errorf("count month: %w", err)
	}
	if err := app.DB().NewQuery(`SELECT COUNT(*) FROM items INDEXED BY idx_items_screens_local WHERE workspace = {:ws} AND type = 'file'
		AND mime LIKE 'image/%' AND deleted = '' AND json_extract(meta, '$.screenshot') = 1 AND takenLocal >= {:from} AND takenLocal < {:to} AND ` + photoscope.Condition("items")).Bind(p).Row(&shots); err != nil {
		return 0, fmt.Errorf("count screenshots: %w", err)
	}
	return total - shots, nil
}

func highlights(app core.App, workspace string, now time.Time, fav favourites, have map[string]existing) ([]candidate, error) {
	thisMonth := time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, time.UTC)
	var months []time.Time
	for i := highlightMonths; i >= 1; i-- {
		months = append(months, thisMonth.AddDate(0, -i, 0))
	}
	if now.Day() > currentMonthAfter {
		months = append(months, thisMonth)
	}
	var out []candidate
	for _, from := range months {
		to := from.AddDate(0, 1, 0)
		n, err := monthCount(app, workspace, from, to)
		if err != nil {
			return nil, err
		}
		if n < minHighlightPhotos {
			continue
		}
		rules := Rules{Version: 1, From: dbTime(from), To: dbTime(to), NoScreenshots: true, Order: "highlights"}
		c := candidate{
			Kind: KindHighlights, Key: fmt.Sprintf("%s:%s_%s", KindHighlights, from.Format("2006-01-02"), to.AddDate(0, 0, -1).Format("2006-01-02")),
			Kicker: "Highlights", Title: monthYear(from), Start: from, End: to, Rules: rules, Count: n,
		}
		favFraction := float64(fav.inRange(rules.From, rules.To)) / float64(n)
		c.Score = score(KindHighlights, now, to, n, favFraction)
		if ex, ok := have[c.Key]; ok && ex.Count == n && ex.CoverAlive {
			c.keep = true // the story is computed when opened; the stored cover is still right
		} else {
			ids, err := rules.StoryIDs(app, workspace, fav)
			if err != nil {
				return nil, err
			}
			if len(ids) > 0 {
				c.Cover = ids[0]
			}
		}
		out = append(out, c)
	}
	return out, nil
}
