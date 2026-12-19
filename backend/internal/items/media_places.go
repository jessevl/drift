// @file media_places.go
// @description Places in the media timeline: the Places chip condition, photos near a coordinate (bounding box from idx_items_gps, then haversine), and GET /api/media/places, the place names behind the day headers and the Months cards.
// Used by: browse_routes.go, media.go (mediaWhere), internal/memories.
//
// "Has a position" is `(lat != 0 OR lon != 0)`, the condition of idx_items_gps (see migrations/023a_photo_gps.go):
// PocketBase number columns cannot be NULL. Queries repeat it verbatim so the partial index is usable.
package items

import (
	"drift/internal/photoscope"
	"net/http"
	"sort"
	"strings"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"

	"drift/internal/places"
	"drift/internal/workspaces"
)

// placesCondition is "this file has a GPS position".
const placesCondition = "(lat != 0 OR lon != 0)"

// noLocationCondition is its complement: a file the timeline filter "No location" keeps.
const noLocationCondition = "(lat = 0 AND lon = 0)"

// NearMedia returns the ids of the workspace's geotagged photos and videos within radiusKm of a point, newest first.
// The bounding box is answered by idx_items_gps; the exact distance is a haversine filter on the few rows it returns.
func NearMedia(app core.App, workspace string, lat, lon, radiusKm float64, limit int) ([]string, error) {
	box := places.BoxAround(lat, lon, radiusKm)
	where := "workspace = {:ws} AND " + placesCondition + " AND deleted = '' AND " + photoscope.Condition("items") + " AND lat BETWEEN {:minLat} AND {:maxLat} AND " + box.LonCondition("lon")
	params := dbx.Params{"ws": workspace, "minLat": box.MinLat, "maxLat": box.MaxLat}
	box.BindLon(params)
	var rows []struct {
		ID      string  `db:"id"`
		Lat     float64 `db:"lat"`
		Lon     float64 `db:"lon"`
		TakenAt string  `db:"takenAt"`
	}
	if err := app.DB().NewQuery("SELECT id, lat, lon, takenAt FROM items WHERE " + where).Bind(params).All(&rows); err != nil {
		return nil, err
	}
	kept := rows[:0]
	for _, r := range rows {
		if places.Haversine(lat, lon, r.Lat, r.Lon) <= radiusKm {
			kept = append(kept, r)
		}
	}
	sort.Slice(kept, func(i, j int) bool {
		if kept[i].TakenAt != kept[j].TakenAt {
			return kept[i].TakenAt > kept[j].TakenAt
		}
		return kept[i].ID > kept[j].ID
	})
	if limit > 0 && len(kept) > limit {
		kept = kept[:limit]
	}
	ids := make([]string, len(kept))
	for i, r := range kept {
		ids[i] = r.ID
	}
	return ids, nil
}

// PlaceCount is a place name and how many photos carry it.
type PlaceCount struct {
	Place string `json:"place"`
	Count int    `json:"count"`
}

// Limits of GET /api/media/places.
const (
	maxPlaceDays   = 400
	maxPlaceMonths = 60
)

// MediaPlaces groups the named places of geotagged photos by day or month between two dates (inclusive), most photos first.
// Labels are built here, from the stored ids, in lang ("" is English; see places.PickLanguage): two photos 3 km and 9 km
// from the same city have different stored refs and the same label, so they count together.
func MediaPlaces(app core.App, workspace, by, from, to, lang string) (map[string][]PlaceCount, error) {
	start, err1 := time.Parse("2006-01-02", from)
	end, err2 := time.Parse("2006-01-02", to)
	if err1 != nil || err2 != nil || end.Before(start) {
		return nil, errInvalid("from and to must be YYYY-MM-DD dates, from first")
	}
	keyLen := 10
	switch by {
	case "day":
		if end.Sub(start) > maxPlaceDays*24*time.Hour {
			return nil, errInvalid("too many days")
		}
	case "month":
		keyLen = 7
		if end.Sub(start) > maxPlaceMonths*31*24*time.Hour {
			return nil, errInvalid("too many months")
		}
	default:
		return nil, errInvalid("by must be day or month")
	}
	var rows []struct {
		Key   string `db:"k"`
		Place string `db:"place"`
		N     int    `db:"n"`
	}
	err := app.DB().NewQuery(`SELECT substr(takenLocal, 1, {:len}) AS k, json_extract(meta, '$.place') AS place, COUNT(*) AS n
		FROM items WHERE workspace = {:ws} AND type = 'file' AND (mime LIKE 'image/%' OR mime LIKE 'video/%') AND deleted = '' AND hidden = 0 AND timelineHidden = 0
			AND ` + photoscope.Condition("items") + ` AND ` + placesCondition + ` AND takenLocal >= {:from} AND takenLocal < {:to} AND json_extract(meta, '$.place') IS NOT NULL
		GROUP BY k, place`).
		Bind(dbx.Params{"len": keyLen, "ws": workspace, "from": start.Format(dbTimeLayout), "to": end.AddDate(0, 0, 1).Format(dbTimeLayout)}).All(&rows)
	if err != nil {
		return nil, err
	}
	counts := map[string]map[string]int{}
	for _, r := range rows {
		label := places.LabelOf(r.Place, lang, places.FormDay)
		if label == "" {
			continue
		}
		if counts[r.Key] == nil {
			counts[r.Key] = map[string]int{}
		}
		counts[r.Key][label] += r.N
	}
	out := map[string][]PlaceCount{}
	for key, byLabel := range counts {
		list := make([]PlaceCount, 0, len(byLabel))
		for label, n := range byLabel {
			list = append(list, PlaceCount{Place: label, Count: n})
		}
		sort.Slice(list, func(i, j int) bool {
			if list[i].Count != list[j].Count {
				return list[i].Count > list[j].Count
			}
			return strings.Compare(list[i].Place, list[j].Place) < 0
		})
		out[key] = list
	}
	return out, nil
}

func mediaPlaces(e *core.RequestEvent) error {
	q := e.Request.URL.Query()
	if _, err := workspaces.RequireMember(e, q.Get("workspace"), workspaces.RoleMember); err != nil {
		return err
	}
	lang := places.PickLanguage(e.Request.Header.Get("Accept-Language"))
	groups, err := MediaPlaces(e.App, q.Get("workspace"), q.Get("by"), q.Get("from"), q.Get("to"), lang)
	if err != nil {
		return err
	}
	e.Response.Header().Set("Cache-Control", "private, no-cache")
	e.Response.Header().Set("Vary", "Accept-Language, Authorization")
	return e.JSON(http.StatusOK, map[string]any{"groups": groups})
}

// ItemPlace is the place of one photo as the info panel shows it.
type ItemPlace struct {
	// Label is the day-header form ("Sintra, Portugal"), Info the panel form ("Rua Augusta · Sintra · Lisbon · Portugal").
	Label  string `json:"label"`
	Info   string `json:"info"`
	Level  string `json:"level,omitempty"`
	Source string `json:"source,omitempty"`
}

// mediaPlace answers GET /api/media/place?workspace=&item=: the place of one photo, in the viewer's language. 404 when it has none.
func mediaPlace(e *core.RequestEvent) error {
	q := e.Request.URL.Query()
	if _, err := workspaces.RequireMember(e, q.Get("workspace"), workspaces.RoleMember); err != nil {
		return err
	}
	var raw string
	err := e.App.DB().NewQuery(`SELECT COALESCE(json_extract(meta, '$.place'), '') FROM items
		WHERE id = {:id} AND workspace = {:ws} AND type = 'file' AND deleted = '' AND ` + placesCondition).
		Bind(dbx.Params{"id": q.Get("item"), "ws": q.Get("workspace")}).Row(&raw)
	ref, ok := places.ParseRef(raw)
	if err != nil || !ok {
		return router.NewNotFoundError("This photo has no place", nil)
	}
	lang := places.PickLanguage(e.Request.Header.Get("Accept-Language"))
	e.Response.Header().Set("Cache-Control", "private, no-cache")
	e.Response.Header().Set("Vary", "Accept-Language, Authorization")
	return e.JSON(http.StatusOK, ItemPlace{
		Label: ref.Label(lang, places.FormDay, ""), Info: ref.Label(lang, places.FormInfo, places.CachedDetail(e.App, ref.Cell)),
		Level: ref.Level, Source: ref.Source,
	})
}

// TilesByID returns the tiles shape of the given items, in that order (missing ids are skipped). Used by the memories
// endpoints for covers and story pages.
func TilesByID(app core.App, ids []string) ([]ListItem, error) {
	return listItemsByIDShaped(app.DB(), ids, ShapeTiles)
}

// MediaRevision moves whenever photos of the workspace change (see MediaChanged); caches validated by it stay current.
func MediaRevision(workspace string) uint64 { return mediaRevision(workspace) }

// fillMonthsOfPlaces counts the months of the Places chip. The per-month counters (media_months) know photos, videos and
// screenshots but not positions, so this reads the geotagged rows themselves: few next to all photos, and answered from
// idx_items_gps. Covers are one index seek per month asked for.
func fillMonthsOfPlaces(app core.App, q MediaQuery, s *MediaSummary, wanted map[string]bool) error {
	where, params, err := mediaWhere(q)
	if err != nil {
		return err
	}
	var rows []struct {
		Month string `db:"month"`
		N     int    `db:"n"`
	}
	if err := app.DB().NewQuery("SELECT substr(takenLocal, 1, 7) AS month, COUNT(*) AS n FROM items WHERE " + where +
		" GROUP BY month ORDER BY month DESC").Bind(params).All(&rows); err != nil {
		return err
	}
	for _, r := range rows {
		m := MediaMonth{Month: r.Month, Count: r.N}
		if wanted[r.Month] {
			cq := q
			cq.At, cq.Limit, cq.Cursor, cq.Dir = r.Month, "1", "", ""
			page, err := ListMediaQuery(app, cq)
			if err != nil {
				return err
			}
			if len(page.Items) == 1 && strings.HasPrefix(page.Items[0].TakenLocal, r.Month) {
				c := page.Items[0]
				m.Cover = &c
			}
		}
		s.Months = append(s.Months, m)
		s.Total += r.N
	}
	return nil
}

// fillMonthsWithoutLocation counts the months of the "No location" filter: the month counters know every photo and the
// geotagged rows are few (idx_items_gps), so a month's count is its counter minus its located photos, and no query scans
// the photos that have no position. Bytes and Videos are left out, as for the Places filter.
func fillMonthsWithoutLocation(app core.App, q MediaQuery, s *MediaSummary, wanted map[string]bool) error {
	all := &MediaSummary{}
	base := q
	base.NoLocation, base.Starred = false, false
	if err := fillMonthsFromCounters(app, base, all, nil); err != nil {
		return err
	}
	located := &MediaSummary{}
	pq := base
	pq.Places = true
	if err := fillMonthsOfPlaces(app, pq, located, nil); err != nil {
		return err
	}
	have := make(map[string]int, len(located.Months))
	for _, m := range located.Months {
		have[m.Month] = m.Count
	}
	for _, m := range all.Months {
		n := m.Count - have[m.Month]
		if n <= 0 {
			continue
		}
		out := MediaMonth{Month: m.Month, Count: n}
		if wanted[m.Month] {
			cq := q
			cq.At, cq.Limit, cq.Cursor, cq.Dir = m.Month, "1", "", ""
			page, err := ListMediaQuery(app, cq)
			if err != nil {
				return err
			}
			if len(page.Items) == 1 && strings.HasPrefix(page.Items[0].TakenLocal, m.Month) {
				c := page.Items[0]
				out.Cover = &c
			}
		}
		s.Months = append(s.Months, out)
		s.Total += n
	}
	return nil
}
