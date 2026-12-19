// @file geocode.go
// @description Decides what a coordinate is called, offline: borders first (country, region), then the city, which must be in that country; far from any city it is "near" the closest one in the country, or the region, or the country; outside every country it is a sea, or a city on the coast. The answer is a Ref of ids, never a label.
// Used by: internal/extract (meta.place), the geo-relabel job, internal/memories (trip titles), labels.go.
//
// Why ids: a label depends on the viewer's language and on which packs are installed, and both change after the photo
// was read. Storing {geonameId, admin1, cc, distKm, level, source} lets labels.go build the words at read time, so
// installing a pack or switching language rewrites no items (and the geo-relabel job only refines the ids).
package places

import (
	"encoding/json"
	"math"
	"strconv"
	"strings"
	"sync/atomic"
)

// Levels of a Ref, finest first.
const (
	LevelCity    = "city"    // a city within DefaultRadiusKm, in the country the point is in
	LevelNear    = "near"    // no such city; the closest city of the country within NearRadiusKm
	LevelRegion  = "region"  // far from every city: the first-level division
	LevelCountry = "country" // far from every city and no region polygon known
	LevelSea     = "sea"     // outside every country: a marine area
)

// Sources of a Ref: which table named the city.
const (
	SourceBundled = "bundled"
	SourcePack    = "pack"
)

// NearRadiusKm is how far "Near X" reaches.
const NearRadiusKm = 100

// regionRadiusKm is how far the region of the closest city stands in for a missing region polygon.
const regionRadiusKm = 150

// geocoderVersion changes when the rules or the embedded data change; the geo-relabel job runs again for every photo then.
const geocoderVersion = "1"

// Ref is what meta.place stores.
type Ref struct {
	GeonameID int    `json:"geonameId,omitempty"`
	Admin1    string `json:"admin1,omitempty"`
	CC        string `json:"cc,omitempty"`
	DistKm    int    `json:"distKm,omitempty"`
	Level     string `json:"level,omitempty"`
	Source    string `json:"source,omitempty"`
	Sea       string `json:"sea,omitempty"`
	// Cell is the geo_cache key of the street service's answer (see service.go), when a service is set.
	Cell string `json:"cell,omitempty"`
	// V is the geocoder version (Version) that made the ref.
	V string `json:"v,omitempty"`

	// Legacy values: a stored "Lisbon, Portugal" or {city, country}, shown as written.
	legacyCity, legacyCountry string
}

var serviceOn atomic.Bool

// SetServiceEnabled tells Locate to add the cache cell of the street service to new refs.
func SetServiceEnabled(on bool) { serviceOn.Store(on) }

// Version names the geocoder state: the rules and data version, the installed pack and whether a street service is set.
func Version() string {
	v := geocoderVersion
	if p, _ := packVersion.Load().(string); p != "" {
		v += "+" + p
	}
	if serviceOn.Load() {
		v += "+svc" // refs carry the cache cell of the street service
	}
	return v
}

// Locate names a coordinate. False when nothing can be said (open sea outside the marine areas, the poles).
func Locate(lat, lon float64) (Ref, bool) {
	if math.IsNaN(lat) || math.IsNaN(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180 {
		return Ref{}, false
	}
	ref, ok := locate(lat, lon)
	if !ok {
		return Ref{}, false
	}
	ref.V = Version()
	if serviceOn.Load() {
		ref.Cell = CellKey(lat, lon)
	}
	return ref, true
}

func locate(lat, lon float64) (Ref, bool) {
	g := geo()
	t := current()
	source := SourceBundled
	if active.Load() != nil {
		source = SourcePack
	}
	country, inCountry := g.countries.find(lat, lon)
	cc := ""
	if inCountry {
		cc = country.key
	}
	region := ""
	if cc != "" {
		if r, ok := g.regions.find(lat, lon); ok && strings.HasPrefix(r.key, cc+".") {
			region = r.key
		}
	}
	fromCity := func(m Match, level string) Ref {
		ref := Ref{GeonameID: m.GeonameID, CC: m.CountryISO, Level: level, Source: source, Admin1: region}
		if m.Admin1 != "" {
			ref.Admin1 = m.CountryISO + "." + m.Admin1
		}
		if level == LevelNear {
			ref.DistKm = int(math.Round(m.DistanceKm))
		}
		return ref
	}

	if cc == "" {
		// Outside the polygons: a beach the coastline missed, or the sea.
		if m, ok := t.nearest(lat, lon, DefaultRadiusKm, true, ""); ok {
			return fromCity(m, LevelCity), true
		}
		if s, ok := g.seas.find(lat, lon); ok {
			return Ref{Level: LevelSea, Sea: s.key, Source: source}, true
		}
		return Ref{}, false
	}
	if m, ok := t.nearest(lat, lon, DefaultRadiusKm, true, cc); ok {
		return fromCity(m, LevelCity), true
	}
	if m, ok := t.nearest(lat, lon, NearRadiusKm, false, cc); ok {
		return fromCity(m, LevelNear), true
	}
	if region != "" {
		return Ref{CC: cc, Admin1: region, Level: LevelRegion, Source: source}, true
	}
	// The 1:50m admin-1 file covers only the larger countries; elsewhere the closest city's region stands in for it.
	if m, ok := t.nearest(lat, lon, regionRadiusKm, false, cc); ok && m.Admin1 != "" {
		return Ref{CC: cc, Admin1: cc + "." + m.Admin1, Level: LevelRegion, Source: source}, true
	}
	return Ref{CC: cc, Level: LevelCountry, Source: source}, true
}

// nearest is the method form of nearestIn on one table.
func (t *table) nearest(lat, lon, radiusKm float64, byPopulation bool, cc string) (Match, bool) {
	return nearestOn(t, lat, lon, radiusKm, byPopulation, cc)
}

// CellKey is the geo_cache key of a coordinate: latitude and longitude in thousandths of a degree (about 111 m).
func CellKey(lat, lon float64) string {
	return strconv.FormatInt(int64(math.Round(lat*1000)), 10) + "," + strconv.FormatInt(int64(math.Round(lon*1000)), 10)
}

// CellCenter is the coordinate a cell key stands for.
func CellCenter(key string) (lat, lon float64, ok bool) {
	a, b, found := strings.Cut(key, ",")
	if !found {
		return 0, 0, false
	}
	la, e1 := strconv.ParseInt(a, 10, 64)
	lo, e2 := strconv.ParseInt(b, 10, 64)
	if e1 != nil || e2 != nil {
		return 0, 0, false
	}
	return float64(la) / 1000, float64(lo) / 1000, true
}

// JSON is the value stored under meta.place.
func (r Ref) JSON() string {
	b, _ := json.Marshal(r)
	return string(b)
}

// ParseRef reads a stored meta.place: the current object, an older {city, country} object or an older "City, Country" string.
func ParseRef(raw string) (Ref, bool) {
	raw = strings.TrimSpace(raw)
	if raw == "" || raw == "null" {
		return Ref{}, false
	}
	switch raw[0] {
	case '"':
		var s string
		if json.Unmarshal([]byte(raw), &s) != nil || s == "" {
			return Ref{}, false
		}
		city, country, _ := strings.Cut(s, ",")
		return Ref{legacyCity: strings.TrimSpace(city), legacyCountry: strings.TrimSpace(country)}, true
	case '{':
		var old struct {
			City    string `json:"city"`
			Country string `json:"country"`
		}
		_ = json.Unmarshal([]byte(raw), &old)
		if old.City != "" {
			return Ref{legacyCity: old.City, legacyCountry: old.Country}, true
		}
		var r Ref
		if json.Unmarshal([]byte(raw), &r) != nil || r.Level == "" {
			return Ref{}, false
		}
		return r, true
	}
	// A bare string that was extracted without its quotes by json_extract.
	city, country, _ := strings.Cut(raw, ",")
	return Ref{legacyCity: strings.TrimSpace(city), legacyCountry: strings.TrimSpace(country)}, true
}

// Legacy reports whether the ref is an older stored label rather than ids.
func (r Ref) Legacy() bool { return r.Level == "" }
