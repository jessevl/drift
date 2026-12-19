// @file geocode_test.go
// @description The tier 1 geocoder on the embedded data: country before city, no city across a border, near/region/country far from cities, seas, the stored ref and the labels built from it (including old values).
package places

import (
	"strings"
	"testing"
)

func mustLocate(t *testing.T, lat, lon float64) Ref {
	t.Helper()
	r, ok := Locate(lat, lon)
	if !ok {
		t.Fatalf("(%v, %v) was not located", lat, lon)
	}
	return r
}

func TestLocateCity(t *testing.T) {
	r := mustLocate(t, 38.7223, -9.1393)
	if r.Level != LevelCity || r.CC != "PT" || r.Source != SourceBundled || r.V != Version() || r.GeonameID == 0 {
		t.Errorf("Lisbon: %+v", r)
	}
	if got := r.Label("", FormDay, ""); got != "Lisbon, Portugal" {
		t.Errorf("day label %q", got)
	}
	if got := r.Label("", FormCity, ""); got != "Lisbon" {
		t.Errorf("city label %q", got)
	}
	info := r.Label("", FormInfo, "")
	if !strings.HasPrefix(info, "Lisbon · ") || !strings.HasSuffix(info, " · Portugal") {
		t.Errorf("info label %q", info)
	}
}

func TestCityMustBeInTheCountry(t *testing.T) {
	// Annemasse (France) is six kilometres from Geneva, the larger city across the border.
	r := mustLocate(t, 46.1935, 6.2365)
	if r.CC != "FR" || r.Level != LevelCity {
		t.Fatalf("got %+v", r)
	}
	if got := r.Label("", FormCity, ""); got == "Geneva" || got == "" {
		t.Errorf("label %q", got)
	}
	// And Geneva itself stays Swiss.
	if g := mustLocate(t, 46.2044, 6.1432); g.CC != "CH" {
		t.Errorf("Geneva: %+v", g)
	}
}

func TestFarFromCitiesIsNearRegionOrCountry(t *testing.T) {
	// Algarve interior between towns, then the Sahara.
	far := mustLocate(t, 23, 10)
	if far.Level != LevelRegion && far.Level != LevelCountry && far.Level != LevelNear {
		t.Errorf("Sahara: %+v", far)
	}
	if far.CC != "DZ" {
		t.Errorf("Sahara country: %+v", far)
	}
	// Somewhere in the Nullarbor: Australia has region polygons, so a far point is its state, not a city.
	r := mustLocate(t, -31.5, 128)
	if r.Level != LevelRegion || r.CC != "AU" {
		t.Fatalf("Nullarbor: %+v", r)
	}
	if got := r.Label("", FormDay, ""); got != "Western Australia, Australia" && got != "South Australia, Australia" {
		t.Errorf("Nullarbor label %q", got)
	}
}

func TestNearLabel(t *testing.T) {
	// The Algarve hills: between the 25 km and 100 km rings of Portimao.
	r := mustLocate(t, 37.4, -8.4)
	if r.Level != LevelNear || r.DistKm < DefaultRadiusKm || r.DistKm > NearRadiusKm {
		t.Fatalf("got %+v", r)
	}
	if got := r.Label("", FormDay, ""); got != "Near Portimão, Portugal" {
		t.Errorf("label %q", got)
	}
	if got := r.Label("", FormCity, ""); got != "Near Portimão" {
		t.Errorf("city label %q", got)
	}
}

func TestSeas(t *testing.T) {
	r := mustLocate(t, 30, -40)
	if r.Level != LevelSea || !strings.Contains(r.Sea, "Atlantic") {
		t.Errorf("mid Atlantic: %+v", r)
	}
	if got := r.Label("", FormDay, ""); !strings.Contains(got, "Atlantic") {
		t.Errorf("label %q", got)
	}
	if m := mustLocate(t, 36, 18); m.Level != LevelSea {
		t.Errorf("Ionian: %+v", m)
	}
	if p, ok := Locate(-90, 0); !ok || p.CC != "AQ" || p.Level != LevelCountry {
		t.Errorf("the South Pole: %+v %v", p, ok)
	}
	if _, ok := Locate(95, 0); ok {
		t.Error("out of range resolved")
	}
}

func TestCoastIsACityNotTheSea(t *testing.T) {
	// A beach point just off the 1:50m coastline of Copacabana still names Rio.
	r := mustLocate(t, -22.99, -43.19)
	if r.Level != LevelCity || r.CC != "BR" {
		t.Errorf("Rio: %+v", r)
	}
}

func TestRefRoundTripAndOldValues(t *testing.T) {
	r := mustLocate(t, 48.8566, 2.3522)
	back, ok := ParseRef(r.JSON())
	if !ok || back.GeonameID != r.GeonameID || back.Level != LevelCity || back.CC != "FR" {
		t.Errorf("round trip: %+v", back)
	}
	for raw, want := range map[string]string{
		`"Lisbon, Portugal"`:                    "Lisbon, Portugal",
		`Lisbon, Portugal`:                      "Lisbon, Portugal", // json_extract unquotes strings
		`{"city":"Porto","country":"Portugal"}`: "Porto, Portugal",
		`{"city":"Porto"}`:                      "Porto",
	} {
		if got := LabelOf(raw, "", FormDay); got != want {
			t.Errorf("%s -> %q, want %q", raw, got, want)
		}
	}
	if got := LabelOf(`"Lisbon, Portugal"`, "", FormCity); got != "Lisbon" {
		t.Errorf("city form of an old value: %q", got)
	}
	for _, raw := range []string{"", "null", `{}`, `""`} {
		if _, ok := ParseRef(raw); ok {
			t.Errorf("%q parsed", raw)
		}
	}
}

func TestMissingCityDegradesToRegionOrCountry(t *testing.T) {
	r := Ref{GeonameID: 999999999, CC: "PT", Admin1: "PT.14", Level: LevelCity}
	if got := r.Label("", FormDay, ""); !strings.HasSuffix(got, ", Portugal") || strings.HasPrefix(got, ",") || got == "" {
		t.Errorf("label %q", got)
	}
	if got := (Ref{GeonameID: 999999999, CC: "PT", Level: LevelCity}).Label("", FormDay, ""); got != "Portugal" {
		t.Errorf("label %q", got)
	}
}

func TestSingaporeIsNotDoubled(t *testing.T) {
	r := mustLocate(t, 1.3521, 103.8198)
	if got := r.Label("", FormDay, ""); got != "Singapore" {
		t.Errorf("got %q", got)
	}
}

func TestCellKey(t *testing.T) {
	k := CellKey(38.72234, -9.13931)
	if k != "38722,-9139" {
		t.Errorf("key %q", k)
	}
	if lat, lon, ok := CellCenter(k); !ok || lat != 38.722 || lon != -9.139 {
		t.Errorf("center %v %v %v", lat, lon, ok)
	}
}

func TestRegionsAreEmbedded(t *testing.T) {
	g := geo()
	if len(g.countries) < 200 || len(g.regions) < 250 || len(g.seas) < 80 {
		t.Errorf("layers: %d countries, %d regions, %d seas", len(g.countries), len(g.regions), len(g.seas))
	}
	if n := g.admin1Name["US.CA"]; n != "California" {
		t.Errorf("US.CA = %q", n)
	}
}

func BenchmarkLocate(b *testing.B) {
	Locate(0, 0)
	for i := 0; i < b.N; i++ {
		Locate(38.7223, -9.1393)
	}
}
