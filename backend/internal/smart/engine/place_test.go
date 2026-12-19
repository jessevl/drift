// @file place_test.go
// @description The `place` field: photos near a point by bounding box and distance, across the antimeridian, never for photos without a position, only for photos, the rule sentence, and validation of the value.
package engine_test

import (
	"strconv"
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/smart"
)

func (f *fixture) at(name string, lat, lon float64) {
	f.t.Helper()
	if _, err := f.app.DB().NewQuery("UPDATE items SET lat = {:lat}, lon = {:lon} WHERE id = {:id}").Bind(dbx.Params{"lat": lat, "lon": lon, "id": f.ids[name]}).Execute(); err != nil {
		f.t.Fatal(err)
	}
}

func TestPlaceNearEvaluates(t *testing.T) {
	f := newFixture(t)
	f.add(spec{name: "lisbon.jpg", typ: "file", mime: "image/jpeg", taken: "2026-10-01 10:00:00.000Z"})
	f.add(spec{name: "cascais.jpg", typ: "file", mime: "image/jpeg", taken: "2026-10-02 10:00:00.000Z"})
	f.add(spec{name: "porto.jpg", typ: "file", mime: "image/jpeg", taken: "2026-10-03 10:00:00.000Z"})
	f.add(spec{name: "corner.jpg", typ: "file", mime: "image/jpeg", taken: "2026-10-04 10:00:00.000Z"})
	f.add(spec{name: "nowhere.jpg", typ: "file", mime: "image/jpeg", taken: "2026-10-05 10:00:00.000Z"})
	f.add(spec{name: "east.jpg", typ: "file", mime: "image/jpeg", taken: "2026-10-06 10:00:00.000Z"})
	f.add(spec{name: "west.jpg", typ: "file", mime: "image/jpeg", taken: "2026-10-07 10:00:00.000Z"})
	f.at("lisbon.jpg", 38.72, -9.14)
	f.at("cascais.jpg", 38.70, -9.42) // about 24 km away
	f.at("porto.jpg", 41.15, -8.61)
	f.at("corner.jpg", 39.0, -8.9) // inside the bounding box of 30 km, outside the circle
	f.at("east.jpg", -17.7, 179.9)
	f.at("west.jpg", -17.7, -179.9)
	// holiday.jpg (no position) and nowhere.jpg stay at (0, 0).

	near := func(lat, lon, km float64, label string) string {
		v := `{"lat":` + ftoa(lat) + `,"lon":` + ftoa(lon) + `,"radiusKm":` + ftoa(km)
		if label != "" {
			v += `,"label":"` + label + `"`
		}
		return mk(`"photo"`, all(rule("place", "near", v+"}")))
	}
	got := f.run(near(38.72, -9.14, 30, "Lisbon, Portugal"))
	if strings.Join(got, ",") != "cascais.jpg,lisbon.jpg" {
		t.Errorf("30 km around Lisbon: %v", got)
	}
	if got := f.run(near(38.72, -9.14, 5, "")); strings.Join(got, ",") != "lisbon.jpg" {
		t.Errorf("5 km: %v", got)
	}
	if got := f.run(near(38.72, -9.14, 100, "")); len(got) != 3 { // lisbon, cascais, corner
		t.Errorf("100 km: %v", got)
	}
	if got := f.run(near(-17.7, 179.95, 40, "")); strings.Join(got, ",") != "east.jpg,west.jpg" {
		t.Errorf("across the antimeridian: %v", got)
	}
	// Only photos can match, and a photo without a position never does, even near (0, 0).
	if got := f.run(strings.Replace(near(0.5, 0.5, 200, ""), `"photo"`, `"file"`, 1)); len(got) != 0 {
		t.Errorf("the place rule does not apply to files: %v", got)
	}
}

func ftoa(v float64) string { return strconv.FormatFloat(v, 'f', -1, 64) }

func TestPlaceSentenceAndValidation(t *testing.T) {
	doc, err := smart.Parse([]byte(mk(`"photo"`, all(rule("place", "near", `{"lat":38.72,"lon":-9.14,"radiusKm":25,"label":"Lisbon, Portugal"}`)))))
	if err != nil {
		t.Fatal(err)
	}
	if got := smart.Sentence(doc, smart.Names{}); got != "Photos · near Lisbon, Portugal (25 km)" {
		t.Errorf("sentence = %q", got)
	}
	for _, bad := range []string{
		`{"lat":38.72,"lon":-9.14}`,
		`{"lat":38.72,"lon":-9.14,"radiusKm":0}`,
		`{"lat":38.72,"lon":-9.14,"radiusKm":5000}`,
		`{"lat":95,"lon":-9.14,"radiusKm":10}`,
		`{"lat":0,"lon":0,"radiusKm":10}`,
		`{"lat":38.72,"lon":-9.14,"radiusKm":10,"extra":1}`,
	} {
		if _, err := smart.Parse([]byte(mk(`"photo"`, all(rule("place", "near", bad))))); err == nil {
			t.Errorf("%s was accepted", bad)
		}
	}
}

// The Places and Screenshots chips of Photos become rules when saved as a smart album: "has a location" and "is a screenshot".
func TestPhotoChipRules(t *testing.T) {
	f := newFixture(t)
	f.add(spec{name: "lisbon.jpg", typ: "file", mime: "image/jpeg", taken: "2026-10-01 10:00:00.000Z"})
	f.add(spec{name: "shot.png", typ: "file", mime: "image/png", taken: "2026-10-02 10:00:00.000Z"})
	f.add(spec{name: "plain.jpg", typ: "file", mime: "image/jpeg", taken: "2026-10-03 10:00:00.000Z"})
	f.add(spec{name: "clip.mp4", typ: "file", mime: "video/mp4", taken: "2026-10-04 10:00:00.000Z"})
	f.at("lisbon.jpg", 38.72, -9.14)
	if _, err := f.app.DB().NewQuery(`UPDATE items SET meta = '{"screenshot":1}' WHERE id = {:id}`).Bind(dbx.Params{"id": f.ids["shot.png"]}).Execute(); err != nil {
		t.Fatal(err)
	}
	check := func(label, doc, want string) {
		t.Helper()
		if got := strings.Join(f.run(doc), ","); got != want {
			t.Errorf("%s: got %q, want %q", label, got, want)
		}
	}
	check("has a location", mk(`"photo"`, all(rule("place", "any"))), "lisbon.jpg")
	check("screenshots", mk(`"photo"`, all(rule("screenshot", "is", "true"))), "shot.png")
	check("not screenshots", mk(`"photo"`, all(rule("screenshot", "is", "false"))), "clip.mp4,holiday.jpg,lisbon.jpg,plain.jpg")
	check("is not screenshot", mk(`"photo"`, all(rule("screenshot", "is_not", "true"))), "clip.mp4,holiday.jpg,lisbon.jpg,plain.jpg")
	check("videos", mk(`"photo"`, all(rule("kind", "is", `["video"]`))), "clip.mp4")
}
