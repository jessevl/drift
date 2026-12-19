// @file onthisday.go
// @description The On this day generator: photos taken on a day's month and day (plus or minus one, by local capture time) in earlier years, one memory per year with at least three photos, the three most recent years, for each of the server's yesterday, today and tomorrow.
// Used by: Generate.
//
// One query on idx_items_media_md_local (a seek per day of the window). A window that straddles New Year belongs to the year
// of the middle day, so 31 December and 2 January of two neighbouring years are not two memories.
package memories

import (
	"fmt"
	"sort"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

const (
	minOnThisDayPhotos = 3
	maxOnThisDayYears  = 3
)

// dayRow is a photo near one of the days On this day looks at.
type dayRow struct {
	ID         string `db:"id"`
	TakenAt    string `db:"takenAt"` // the local capture time
	ThumbHash  string `db:"thumbHash"`
	Mime       string `db:"mime"`
	Screenshot int    `db:"shot"`
}

func onThisDay(app core.App, workspace string, now time.Time, fav favourites, _ map[string]existing) ([]candidate, error) {
	// A viewer's today is within a day of the server's whatever their zone (UTC-12 to UTC+14), so a card is generated for
	// each of the three days and the endpoint shows the one that is today in the viewer's zone. Each looks at its day and
	// the one on either side: the five days around the server's today are read once.
	today := startOfDay(now)
	var window [5]string
	for i := range window {
		window[i] = mmdd(today.AddDate(0, 0, i-2))
	}
	var rows []dayRow
	err := app.DB().NewQuery(`SELECT id, takenLocal AS takenAt, thumbHash, mime,
			COALESCE(json_extract(CASE WHEN json_valid(meta) THEN meta ELSE '{}' END, '$.screenshot'), 0) AS shot
		FROM items WHERE ` + mediaBase + ` AND substr(takenLocal, 6, 5) IN ({:a}, {:b}, {:c}, {:d}, {:e})`).
		Bind(dbx.Params{"ws": workspace, "a": window[0], "b": window[1], "c": window[2], "d": window[3], "e": window[4]}).All(&rows)
	if err != nil {
		return nil, fmt.Errorf("on this day: %w", err)
	}
	var out []candidate
	for d := -1; d <= 1; d++ {
		out = append(out, onThisDayOf(startOfDay(today.AddDate(0, 0, d)), now, fav, rows)...)
	}
	return out, nil
}

// onThisDayOf builds the memories for one calendar day (the viewer's "today") from the photos near it.
func onThisDayOf(today, now time.Time, fav favourites, rows []dayRow) []candidate {
	days := [3]string{mmdd(today.AddDate(0, 0, -1)), mmdd(today), mmdd(today.AddDate(0, 0, 1))}
	byYear := map[int][]photo{}
	for _, r := range rows {
		t, ok := parseTime(r.TakenAt)
		if !ok || r.Screenshot == 1 {
			continue
		}
		if md := mmdd(t); md != days[0] && md != days[1] && md != days[2] {
			continue // near another of the three days only
		}
		anchor := t.Year()
		switch {
		case mmdd(t) == days[0] && days[0] > days[1]: // 31 December seen from 1 January
			anchor++
		case mmdd(t) == days[2] && days[2] < days[1]: // 1 January seen from 31 December
			anchor--
		}
		if anchor >= today.Year() {
			continue
		}
		byYear[anchor] = append(byYear[anchor], photo{ID: r.ID, TakenAt: r.TakenAt, ThumbHash: r.ThumbHash, Video: len(r.Mime) > 6 && r.Mime[:6] == "video/"})
	}
	var years []int
	for y, photos := range byYear {
		if len(photos) >= minOnThisDayPhotos {
			years = append(years, y)
		}
	}
	sort.Sort(sort.Reverse(sort.IntSlice(years)))
	if len(years) > maxOnThisDayYears {
		years = years[:maxOnThisDayYears]
	}

	var out []candidate
	for _, y := range years {
		target := time.Date(y, today.Month(), today.Day(), 0, 0, 0, 0, time.UTC)
		photos := byYear[y]
		sort.Slice(photos, func(i, j int) bool {
			if photos[i].TakenAt != photos[j].TakenAt {
				return photos[i].TakenAt < photos[j].TakenAt
			}
			return photos[i].ID < photos[j].ID
		})
		from, to := target.AddDate(0, 0, -1), target.AddDate(0, 0, 2)
		favs := 0
		for _, p := range photos {
			if fav.byID[p.ID] {
				favs++
			}
		}
		out = append(out, candidate{
			Kind: KindOnThisDay, Key: KindOnThisDay + ":" + target.Format("2006-01-02"),
			Kicker: "On this day", Title: target.Format("2 January 2006"),
			Start: from, End: to,
			Rules: Rules{Version: 1, From: dbTime(from), To: dbTime(to), NoScreenshots: true, Order: "taken", Day: mmdd(today)},
			Count: len(photos), Cover: pickCover(photos, fav, target.Add(12*time.Hour)),
			Score: score(KindOnThisDay, now, to, len(photos), float64(favs)/float64(len(photos))),
		})
	}
	return out
}
