// @file places.go
// @description Offline place names, tier 1 and 2: a city table (the embedded GeoNames `cities15000`, or the `cities1000` pack when installed) on a 0.5 degree grid, `Nearest` for a coordinate and `Search` for the place picker.
// Used by: internal/extract (meta.place), internal/memories (trip titles), internal/items (near queries), the places search endpoint.
//
// Data: GeoNames, CC BY 4.0 (https://www.geonames.org). It is data, not code, so it sits next to AGPL-3.0 without conflict; the
// attribution is in the README and the About page. Nothing here uses the network; `scripts/update-places.sh` refreshes the files by hand.
// geocode.go decides what a coordinate is called (borders first, then the city); labels.go renders the names.
package places

import (
	"bufio"
	"bytes"
	"compress/gzip"
	_ "embed"
	"math"
	"sort"
	"strconv"
	"strings"
	"sync/atomic"
)

//go:embed cities.tsv.gz
var citiesGz []byte

//go:embed countries.tsv
var countriesTSV string

// Place is a city of the table.
type Place struct {
	City       string  `json:"city"`
	Country    string  `json:"country"`
	CountryISO string  `json:"countryCode"`
	Lat        float64 `json:"lat"`
	Lon        float64 `json:"lon"`
	Population int     `json:"population"`
	GeonameID  int     `json:"geonameId,omitempty"`
	// Admin1 is the GeoNames first-level division code of the country ("14"), "" when unknown.
	Admin1 string `json:"admin1,omitempty"`
}

// Label is "Lisbon, Portugal".
func (p Place) Label() string {
	if p.Country == "" {
		return p.City
	}
	return p.City + ", " + p.Country
}

// Match is a city and how far it is from the asked coordinate.
type Match struct {
	Place
	DistanceKm float64 `json:"distanceKm"`
}

// DefaultRadiusKm is how far a city may be to name a photo.
const DefaultRadiusKm = 25

const (
	cell = 0.5 // degrees
	cols = int32(360 / cell)
)

// table is one city table with its indexes.
type table struct {
	cities []Place
	folded []string // lower-case, diacritics removed, parallel to cities
	byRank []int32  // indexes ordered by population, descending
	grid   map[int32][]int32
	byID   map[int]int32
	// names holds localized city names by language and geonameId (pack only).
	names map[string]map[int]string
}

var (
	bundledLazy = newLazy(buildBundled)
	// active is the table in use: the pack's when one is installed, else the embedded one.
	active atomic.Pointer[table]
	// packVersion describes the installed pack for Version ("" for none).
	packVersion atomic.Value
)

var (
	countryNames = map[string]string{} // ISO code -> English name
	countryIDs   = map[string]int{}    // ISO code -> geonameId
)

func init() {
	for _, line := range strings.Split(countriesTSV, "\n") {
		if f := strings.Split(line, "\t"); len(f) >= 2 {
			countryNames[f[0]] = strings.TrimSpace(f[1])
			if len(f) >= 3 {
				countryIDs[f[0]], _ = strconv.Atoi(strings.TrimSpace(f[2]))
			}
		}
	}
}

// build indexes a list of cities.
func build(cities []Place) *table {
	t := &table{cities: cities, grid: map[int32][]int32{}, byID: map[int]int32{}, folded: make([]string, len(cities))}
	for i, p := range cities {
		t.folded[i] = fold(p.City)
		k := cellRow(p.Lat)*1000 + cellCol(p.Lon)
		t.grid[k] = append(t.grid[k], int32(i))
		if p.GeonameID != 0 {
			t.byID[p.GeonameID] = int32(i)
		}
	}
	t.byRank = make([]int32, len(cities))
	for i := range t.byRank {
		t.byRank[i] = int32(i)
	}
	sort.SliceStable(t.byRank, func(a, b int) bool {
		pa, pb := t.cities[t.byRank[a]], t.cities[t.byRank[b]]
		if pa.Population != pb.Population {
			return pa.Population > pb.Population
		}
		return pa.City < pb.City
	})
	return t
}

func load() *table { return bundledLazy.get() }

func buildBundled() *table {
	{
		var cities []Place
		if zr, err := gzip.NewReader(bytes.NewReader(citiesGz)); err == nil {
			sc := bufio.NewScanner(zr)
			for sc.Scan() {
				f := strings.Split(sc.Text(), "\t")
				if len(f) < 5 {
					continue
				}
				lat, e1 := strconv.ParseFloat(f[2], 64)
				lon, e2 := strconv.ParseFloat(f[3], 64)
				pop, _ := strconv.Atoi(f[4])
				if e1 != nil || e2 != nil {
					continue
				}
				p := Place{City: f[0], CountryISO: f[1], Country: countryNames[f[1]], Lat: lat, Lon: lon, Population: pop}
				if len(f) >= 7 {
					p.GeonameID, _ = strconv.Atoi(f[5])
					p.Admin1 = f[6]
				}
				cities = append(cities, p)
			}
		}
		return build(cities)
	}
}

// current is the table in use.
func current() *table {
	if t := active.Load(); t != nil {
		return t
	}
	return load()
}

func cellRow(lat float64) int32 { return int32(math.Floor((lat + 90) / cell)) }

// cellCol wraps longitudes, so the antimeridian is no seam.
func cellCol(lon float64) int32 {
	c := int32(math.Floor((lon+180)/cell)) % cols
	if c < 0 {
		c += cols
	}
	return c
}

// Haversine is the great-circle distance in kilometres.
func Haversine(lat1, lon1, lat2, lon2 float64) float64 {
	const r = 6371.0088
	rad := math.Pi / 180
	dLat := (lat2 - lat1) * rad
	dLon := (lon2 - lon1) * rad
	a := math.Sin(dLat/2)*math.Sin(dLat/2) + math.Cos(lat1*rad)*math.Cos(lat2*rad)*math.Sin(dLon/2)*math.Sin(dLon/2)
	return 2 * r * math.Asin(math.Min(1, math.Sqrt(a)))
}

// Nearest names a coordinate: the most populous city within DefaultRadiusKm, which beats a nearer small town (a photo
// taken in a suburb is "Lisbon", not the suburb). False in the middle of nowhere.
func Nearest(lat, lon float64) (Match, bool) {
	return nearest(lat, lon, DefaultRadiusKm, true)
}

// NearestAny is the closest city within radiusKm, whatever its size (trip titles for places far from any large city).
func NearestAny(lat, lon, radiusKm float64) (Match, bool) {
	return nearest(lat, lon, radiusKm, false)
}

func nearest(lat, lon, radiusKm float64, byPopulation bool) (Match, bool) {
	return nearestIn(lat, lon, radiusKm, byPopulation, "")
}

// nearestIn is nearest restricted to one country ("" for any).
func nearestIn(lat, lon, radiusKm float64, byPopulation bool, cc string) (Match, bool) {
	return nearestOn(current(), lat, lon, radiusKm, byPopulation, cc)
}

func nearestOn(t *table, lat, lon, radiusKm float64, byPopulation bool, cc string) (Match, bool) {
	if math.IsNaN(lat) || math.IsNaN(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180 {
		return Match{}, false
	}
	dLat := radiusKm / 111.0
	dLon := 180.0
	if cosLat := math.Cos(lat * math.Pi / 180); cosLat > 0.001 {
		dLon = math.Min(180, radiusKm/(111.0*cosLat))
	}
	r0, r1 := cellRow(math.Max(-90, lat-dLat)), cellRow(math.Min(90, lat+dLat))
	n := min(cols, 2*(int32(math.Ceil(dLon/cell))+1)+1)
	start := cellCol(lon) - n/2
	var best Match
	found := false
	for r := r0; r <= r1; r++ {
		for k := int32(0); k < n; k++ {
			c := (start + k) % cols
			if c < 0 {
				c += cols
			}
			for _, i := range t.grid[r*1000+c] {
				p := t.cities[i]
				if cc != "" && p.CountryISO != cc {
					continue
				}
				d := Haversine(lat, lon, p.Lat, p.Lon)
				if d > radiusKm {
					continue
				}
				better := !found
				if found {
					if byPopulation {
						better = p.Population > best.Population || (p.Population == best.Population && d < best.DistanceKm)
					} else {
						better = d < best.DistanceKm
					}
				}
				if better {
					best, found = Match{Place: p, DistanceKm: d}, true
				}
			}
		}
	}
	return best, found
}

// Search finds cities whose name starts with q (diacritics and case ignored), most populous first, then those that
// merely contain it. Used by the place picker.
func Search(q string, limit int) []Place {
	q = fold(strings.TrimSpace(q))
	if q == "" || limit < 1 {
		return nil
	}
	t := current()
	var out, rest []Place
	for _, i := range t.byRank {
		name := t.folded[i]
		switch {
		case strings.HasPrefix(name, q):
			out = append(out, t.cities[i])
		case len(q) >= 3 && strings.Contains(name, q) && len(rest) < limit:
			rest = append(rest, t.cities[i])
		}
		if len(out) >= limit {
			break
		}
	}
	out = append(out, rest...)
	if len(out) > limit {
		out = out[:limit]
	}
	return out
}

// Count is the number of cities in the table.
func Count() int { return len(current().cities) }

var foldReplacer = strings.NewReplacer(
	"à", "a", "á", "a", "â", "a", "ã", "a", "ä", "a", "å", "a", "ā", "a", "ă", "a", "ą", "a",
	"ç", "c", "ć", "c", "č", "c", "ď", "d", "đ", "d",
	"è", "e", "é", "e", "ê", "e", "ë", "e", "ē", "e", "ė", "e", "ę", "e", "ě", "e",
	"ğ", "g", "ì", "i", "í", "i", "î", "i", "ï", "i", "ī", "i", "İ", "i", "ı", "i",
	"ł", "l", "ľ", "l", "ñ", "n", "ń", "n", "ň", "n",
	"ò", "o", "ó", "o", "ô", "o", "õ", "o", "ö", "o", "ø", "o", "ō", "o", "ő", "o",
	"ř", "r", "ś", "s", "š", "s", "ş", "s", "ș", "s", "ß", "ss", "ť", "t", "ț", "t",
	"ù", "u", "ú", "u", "û", "u", "ü", "u", "ū", "u", "ů", "u", "ű", "u",
	"ý", "y", "ÿ", "y", "ź", "z", "ž", "z", "ż", "z", "æ", "ae", "œ", "oe",
)

func fold(s string) string { return foldReplacer.Replace(strings.ToLower(s)) }
