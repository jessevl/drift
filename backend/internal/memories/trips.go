// @file trips.go
// @description The Trips generator: runs of geotagged photos far from home. Home is the 0.5 degree cell with most photos in the last 12 months; a trip is a run with gaps under 36 hours, every photo over 50 km from home, at least 2 calendar days and 10 photos.
// Used by: Generate.
//
// One ordered pass over the geotagged photos (idx_items_gps), no per-photo query. A trip is titled by the city of its
// median coordinate, by the region when it spans several cities of one, or by its two most frequent cities when it
// crosses countries (internal/places).
// Without 20 geotagged photos in the last 12 months no home can be told, and no trips are made.
package memories

import (
	"drift/internal/photoscope"
	"fmt"
	"math"
	"sort"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/places"
)

// Trip detection parameters.
const (
	homeWindow     = 365 * 24 * time.Hour
	minHomePhotos  = 20
	awayKm         = 50
	maxGap         = 36 * time.Hour
	minTripPhotos  = 10
	minTripDays    = 2
	maxTripsKept   = 40
	boxPad         = 0.01 // degrees added around a trip's bounding box
	crossCountries = 2    // photos a country needs before it counts as part of the trip
)

type geoPhoto struct {
	photo
	T time.Time
}

func loadGeo(app core.App, workspace string) ([]geoPhoto, error) {
	var rows []struct {
		ID        string  `db:"id"`
		TakenAt   string  `db:"takenAt"`
		ThumbHash string  `db:"thumbHash"`
		Lat       float64 `db:"lat"`
		Lon       float64 `db:"lon"`
	}
	err := app.DB().NewQuery(`SELECT id, takenLocal AS takenAt, thumbHash, lat, lon FROM items
		WHERE workspace = {:ws} AND (lat != 0 OR lon != 0) AND deleted = '' AND type = 'file' AND hidden = 0 AND ` + photoscope.Condition("items") + `
		ORDER BY takenLocal, id`).Bind(dbx.Params{"ws": workspace}).All(&rows)
	if err != nil {
		return nil, fmt.Errorf("load geotagged photos: %w", err)
	}
	out := make([]geoPhoto, 0, len(rows))
	for _, r := range rows {
		if t, ok := parseTime(r.TakenAt); ok {
			out = append(out, geoPhoto{photo{ID: r.ID, TakenAt: r.TakenAt, ThumbHash: r.ThumbHash, Lat: r.Lat, Lon: r.Lon}, t})
		}
	}
	return out, nil
}

// findHome returns the mean position of the photos of the busiest 0.5 degree cell of the last 12 months.
func findHome(rows []geoPhoto, now time.Time) (lat, lon float64, ok bool) {
	type cellKey struct{ la, lo int }
	counts := map[cellKey]int{}
	recent := 0
	for _, p := range rows {
		if now.Sub(p.T) > homeWindow || p.T.After(now) {
			continue
		}
		recent++
		counts[cellKey{int(math.Floor(p.Lat * 2)), int(math.Floor(p.Lon * 2))}]++
	}
	if recent < minHomePhotos {
		return 0, 0, false
	}
	var best cellKey
	bestN := 0
	for k, n := range counts {
		if n > bestN || (n == bestN && (k.la < best.la || (k.la == best.la && k.lo < best.lo))) {
			best, bestN = k, n
		}
	}
	var sumLat, sumLon float64
	for _, p := range rows {
		if now.Sub(p.T) > homeWindow || p.T.After(now) {
			continue
		}
		if (cellKey{int(math.Floor(p.Lat * 2)), int(math.Floor(p.Lon * 2))}) == best {
			sumLat += p.Lat
			sumLon += p.Lon
		}
	}
	return sumLat / float64(bestN), sumLon / float64(bestN), true
}

// findRuns splits the photos (oldest first) into trips.
func findRuns(rows []geoPhoto, homeLat, homeLon float64) [][]geoPhoto {
	var runs [][]geoPhoto
	var cur []geoPhoto
	flush := func() {
		if validRun(cur) {
			runs = append(runs, cur)
		}
		cur = nil
	}
	for _, p := range rows {
		if places.Haversine(homeLat, homeLon, p.Lat, p.Lon) <= awayKm {
			flush()
			continue
		}
		if len(cur) > 0 && p.T.Sub(cur[len(cur)-1].T) >= maxGap {
			flush()
		}
		cur = append(cur, p)
	}
	flush()
	return runs
}

func validRun(run []geoPhoto) bool {
	if len(run) < minTripPhotos {
		return false
	}
	days := map[string]bool{}
	for _, p := range run {
		days[p.T.Format("2006-01-02")] = true
	}
	return len(days) >= minTripDays
}

func median(v []float64) float64 {
	s := append([]float64(nil), v...)
	sort.Float64s(s)
	return s[len(s)/2]
}

// tripPlace names a run. A trip across countries gets its two most frequent cities; one that spans several cities of one
// region gets that region ("Alentejo"); otherwise it is the city of its median coordinate, or the closest city within 150 km.
func tripPlace(run []geoPhoto) string {
	lats, lons := make([]float64, len(run)), make([]float64, len(run))
	type seen struct {
		ref places.Ref
		n   int
	}
	cities := map[string]*seen{}
	countries := map[string]int{}
	regions := map[string]int{}
	cityRegion := map[string]string{}
	for i, p := range run {
		lats[i], lons[i] = p.Lat, p.Lon
		ref, ok := places.Locate(p.Lat, p.Lon)
		if !ok || ref.CC == "" {
			continue
		}
		countries[ref.CC]++
		if ref.Admin1 != "" {
			regions[ref.Admin1]++
		}
		if ref.GeonameID != 0 && (ref.Level == places.LevelCity || ref.Level == places.LevelNear) {
			k := fmt.Sprint(ref.GeonameID)
			if cities[k] == nil {
				cities[k] = &seen{ref: ref}
				cityRegion[k] = ref.Admin1
			}
			cities[k].n++
		}
	}
	real := 0
	for _, n := range countries {
		if n >= crossCountries {
			real++
		}
	}
	list := make([]*seen, 0, len(cities))
	for _, c := range cities {
		list = append(list, c)
	}
	sort.Slice(list, func(i, j int) bool {
		if list[i].n != list[j].n {
			return list[i].n > list[j].n
		}
		return list[i].ref.GeonameID < list[j].ref.GeonameID
	})
	name := func(r places.Ref) string {
		if c := r.CityName(""); c != "" { // a title says "Portimão", not "Near Portimão"
			return c
		}
		return r.Label("", places.FormCity, "")
	}
	if real >= 2 && len(list) >= 2 {
		return name(list[0].ref) + " and " + name(list[1].ref)
	}
	// Several real cities in the one region the trip mostly happened in: name the region.
	if top, n := topKey(regions); top != "" && n >= minTripPhotos/2 {
		inTop := 0
		for k, c := range cities {
			if cityRegion[k] == top && c.n >= crossCountries {
				inTop++
			}
		}
		if inTop >= 2 {
			return name(places.Ref{Level: places.LevelRegion, CC: top[:2], Admin1: top})
		}
	}
	lat, lon := median(lats), median(lons)
	if ref, ok := places.Locate(lat, lon); ok && ref.Level != places.LevelSea {
		if n := name(ref); n != "" && ref.Level != places.LevelCountry {
			return n
		}
	}
	if m, ok := places.NearestAny(lat, lon, 150); ok {
		return m.City
	}
	return ""
}

// topKey is the most frequent key of a count map (ties: the smaller key) and its count.
func topKey(m map[string]int) (string, int) {
	best, n := "", 0
	for k, c := range m {
		if c > n || (c == n && k < best) {
			best, n = k, c
		}
	}
	return best, n
}

func tripCandidate(run []geoPhoto, fav favourites, now time.Time) candidate {
	first, last := run[0].T, run[len(run)-1].T
	from, to := startOfDay(first), startOfDay(last).AddDate(0, 0, 1)
	box := places.Box{MinLat: run[0].Lat, MaxLat: run[0].Lat, MinLon: run[0].Lon, MaxLon: run[0].Lon}
	photos := make([]photo, len(run))
	for i, p := range run {
		box.MinLat, box.MaxLat = math.Min(box.MinLat, p.Lat), math.Max(box.MaxLat, p.Lat)
		box.MinLon, box.MaxLon = math.Min(box.MinLon, p.Lon), math.Max(box.MaxLon, p.Lon)
		photos[i] = p.photo
	}
	box.MinLat, box.MaxLat = math.Max(-90, box.MinLat-boxPad), math.Min(90, box.MaxLat+boxPad)
	box.MinLon, box.MaxLon = math.Max(-180, box.MinLon-boxPad), math.Min(180, box.MaxLon+boxPad)
	return candidate{
		Kind: KindTrip, Key: fmt.Sprintf("%s:%s_%s", KindTrip, from.Format("2006-01-02"), to.AddDate(0, 0, -1).Format("2006-01-02")),
		Kicker: "Trip", Title: joinNonEmpty(", ", tripPlace(run), monthYear(first)),
		Start: from, End: to,
		Rules: Rules{Version: 1, From: dbTime(from), To: dbTime(to), Near: &box, NoScreenshots: true, Order: "taken"},
		Count: len(run), Cover: pickCover(photos, fav, run[len(run)/2].T),
		Score: score(KindTrip, now, to, len(run), float64(fav.inRange(dbTime(from), dbTime(to)))/float64(len(run))),
	}
}

func trips(app core.App, workspace string, now time.Time, fav favourites, _ map[string]existing) ([]candidate, error) {
	rows, err := loadGeo(app, workspace)
	if err != nil {
		return nil, err
	}
	homeLat, homeLon, ok := findHome(rows, now)
	if !ok {
		return nil, nil
	}
	runs := findRuns(rows, homeLat, homeLon)
	if len(runs) > maxTripsKept {
		runs = runs[len(runs)-maxTripsKept:]
	}
	out := make([]candidate, 0, len(runs))
	for _, run := range runs {
		c := tripCandidate(run, fav, now)
		// The count is what the rules match, which is what a story shows.
		n, err := c.Rules.Count(app, workspace)
		if err != nil {
			return nil, err
		}
		if n > 0 {
			c.Count = n
		}
		out = append(out, c)
	}
	return out, nil
}
