// @file labels.go
// @description Builds the words of a place at read time from a Ref: "Sintra, Portugal" for a day header, "Sintra · Lisbon · Portugal" for the info panel, "Sintra" for a month card or a trip title, in the viewer's language when a pack carries the names.
// Used by: internal/items (media places, the item place endpoint), internal/memories (trip titles).
//
// English comes from the embedded tables; other languages come from the `places` pack (names.<lang>.tsv.gz). A name that
// no installed table knows (a city of a pack that was removed since) degrades the label to the region or the country,
// never to a blank, until the geo-relabel job has run.
package places

import (
	"sort"
	"strconv"
	"strings"
)

// Form is how much of a place a label shows.
type Form int

const (
	// FormDay is "Sintra, Portugal": a day header and a month card's detail.
	FormDay Form = iota
	// FormInfo is "Sintra · Lisbon · Portugal": the info panel.
	FormInfo
	// FormCity is "Sintra": a month card, a trip title.
	FormCity
)

// localName is the name of a geonameId in a language, "" when the table has none.
func (t *table) localName(lang string, id int) string {
	if lang == "" || id == 0 {
		return ""
	}
	return t.names[lang][id]
}

// cityName finds the city of a ref in the active table (then the embedded one).
func cityName(id int, lang string) string {
	if id == 0 {
		return ""
	}
	for _, t := range []*table{current(), load()} {
		if i, ok := t.byID[id]; ok {
			if n := t.localName(lang, id); n != "" {
				return n
			}
			return t.cities[i].City
		}
	}
	return ""
}

func regionName(key, lang string) string {
	if key == "" {
		return ""
	}
	g := geo()
	if n := current().localName(lang, g.admin1ID[key]); n != "" {
		return n
	}
	return g.admin1Name[key]
}

func countryName(cc, lang string) string {
	if cc == "" {
		return ""
	}
	if n := current().localName(lang, countryIDs[cc]); n != "" {
		return n
	}
	if n := countryNames[cc]; n != "" {
		return n
	}
	return cc
}

// Label renders a ref. detail is a street or landmark name from the street service ("" without one).
func (r Ref) Label(lang string, f Form, detail string) string {
	if r.Legacy() {
		switch {
		case f == FormCity || r.legacyCountry == "":
			return r.legacyCity
		case f == FormInfo:
			return r.legacyCity + " · " + r.legacyCountry
		}
		return r.legacyCity + ", " + r.legacyCountry
	}
	level := r.Level
	city := ""
	if level == LevelCity || level == LevelNear {
		city = cityName(r.GeonameID, lang)
		if city == "" { // its table is gone: fall back to what the ids still say
			level = LevelRegion
			if r.Admin1 == "" {
				level = LevelCountry
			}
		}
	}
	region := regionName(r.Admin1, lang)
	if region == "" && level == LevelRegion {
		level = LevelCountry
	}
	country := countryName(r.CC, lang)
	if level == LevelNear {
		city = "Near " + city
	}
	var parts []string
	switch level {
	case LevelSea:
		return r.Sea
	case LevelCity, LevelNear:
		switch f {
		case FormCity:
			return city
		case FormDay:
			parts = []string{city, country}
		default:
			parts = []string{city, region, country}
		}
	case LevelRegion:
		switch f {
		case FormCity:
			return region
		default:
			parts = []string{region, country}
		}
	default:
		return country
	}
	if f == FormInfo && detail != "" {
		parts = append([]string{detail}, parts...)
	}
	sep := ", "
	if f == FormInfo {
		sep = " · "
	}
	return strings.Join(distinct(parts), sep)
}

// distinct drops empty parts and parts equal to the one before them ("Singapore, Singapore").
func distinct(parts []string) []string {
	var out []string
	for _, p := range parts {
		if p == "" || (len(out) > 0 && strings.EqualFold(out[len(out)-1], p)) {
			continue
		}
		out = append(out, p)
	}
	return out
}

// LabelOf renders a stored meta.place value; "" when it is empty or unreadable.
func LabelOf(raw, lang string, f Form) string {
	r, ok := ParseRef(raw)
	if !ok {
		return ""
	}
	return r.Label(lang, f, "")
}

// PickLanguage chooses the language of labels from an Accept-Language header: the first listed language the installed
// pack has names for, "" (English) when there is none.
func PickLanguage(header string) string {
	t := current()
	if len(t.names) == 0 || header == "" {
		return ""
	}
	type cand struct {
		lang string
		q    float64
		pos  int
	}
	var cands []cand
	for i, part := range strings.Split(header, ",") {
		tag, params, _ := strings.Cut(strings.TrimSpace(part), ";")
		q := 1.0
		if _, v, ok := strings.Cut(strings.TrimSpace(params), "q="); ok {
			if f, err := strconv.ParseFloat(v, 64); err == nil {
				q = f
			}
		}
		primary, _, _ := strings.Cut(strings.ToLower(strings.TrimSpace(tag)), "-")
		if primary != "" && primary != "*" && q > 0 {
			cands = append(cands, cand{primary, q, i})
		}
	}
	sort.SliceStable(cands, func(a, b int) bool { return cands[a].q > cands[b].q })
	for _, c := range cands {
		if _, ok := t.names[c.lang]; ok {
			return c.lang
		}
		if c.lang == "en" {
			return ""
		}
	}
	return ""
}

// CityName is the bare name of the ref's city ("Évora", never "Near Évora"), "" for a ref without one or whose table is gone.
func (r Ref) CityName(lang string) string {
	if r.Level != LevelCity && r.Level != LevelNear {
		return ""
	}
	return cityName(r.GeonameID, lang)
}
