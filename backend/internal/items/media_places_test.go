// @file media_places_test.go
// @description Places in the timeline: the Places filter, photos near a point (box then haversine, across the antimeridian), and the day and month place groups.
package items_test

import (
	"net/http"
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/items"
	"drift/internal/places"
)

// geo makes a photo with a position, a capture time and optionally a place name.
func (a *api) geo(name, takenAt string, lat, lon float64, place string) string {
	a.t.Helper()
	id := a.create("", name, "file")
	meta := "{}"
	if place != "" {
		meta = `{"place":"` + place + `"}`
	}
	if _, err := a.s.App.DB().NewQuery("UPDATE items SET mime = 'image/jpeg', takenAt = {:t}, lat = {:lat}, lon = {:lon}, meta = {:meta} WHERE id = {:id}").
		Bind(dbx.Params{"t": takenAt, "lat": lat, "lon": lon, "meta": meta, "id": id}).Execute(); err != nil {
		a.t.Fatal(err)
	}
	return id
}

func TestPlacesFilterKeepsGeotaggedMedia(t *testing.T) {
	a := newAPI(t)
	lisbon := a.geo("a.jpg", "2026-05-01 10:00:00.000Z", 38.72, -9.14, "Lisbon, Portugal")
	a.geo("b.jpg", "2026-05-02 10:00:00.000Z", 0, 0, "")
	equator := a.geo("c.jpg", "2026-05-03 10:00:00.000Z", 0, 6.6, "") // latitude 0 is a valid position
	got := a.idsOf(a.get("/api/media?workspace=" + a.ws.Id + "&places=1"))
	same(t, got, []string{equator, lisbon})

	sum := a.get("/api/media/summary?workspace=" + a.ws.Id + "&places=1")
	if sum["total"].(float64) != 2 {
		t.Errorf("summary total = %v", sum["total"])
	}
}

func TestNoLocationFilterKeepsPhotosWithoutAPosition(t *testing.T) {
	a := newAPI(t)
	a.geo("a.jpg", "2026-05-01 10:00:00.000Z", 38.72, -9.14, "Lisbon, Portugal")
	b := a.geo("b.jpg", "2026-05-02 10:00:00.000Z", 0, 0, "")
	a.geo("c.jpg", "2026-05-03 10:00:00.000Z", 0, 6.6, "") // latitude 0 is a valid position
	d := a.geo("d.jpg", "2026-04-03 10:00:00.000Z", 0, 0, "")
	got := a.idsOf(a.get("/api/media?workspace=" + a.ws.Id + "&nolocation=1&kind=photo"))
	same(t, got, []string{b, d})

	sum := a.get("/api/media/summary?workspace=" + a.ws.Id + "&nolocation=1&kind=photo&months=2026-05")
	if sum["total"].(float64) != 2 {
		t.Errorf("summary total = %v", sum["total"])
	}
	months := sum["months"].([]any)
	if len(months) != 2 || months[0].(map[string]any)["month"] != "2026-05" || months[0].(map[string]any)["count"].(float64) != 1 || months[1].(map[string]any)["count"].(float64) != 1 {
		t.Errorf("months = %v", months)
	}
	if months[0].(map[string]any)["cover"] == nil {
		t.Error("the month asked for has no cover")
	}
	if code := func() int {
		c, _ := a.call("GET", "/api/media?workspace="+a.ws.Id+"&nolocation=1&places=1", a.member, "")
		return c
	}(); code != http.StatusBadRequest {
		t.Errorf("both filters: %d", code)
	}
}

func TestNearMediaUsesBoxAndDistance(t *testing.T) {
	a := newAPI(t)
	lisbon := a.geo("lisbon.jpg", "2026-05-01 10:00:00.000Z", 38.72, -9.14, "")
	cascais := a.geo("cascais.jpg", "2026-05-02 10:00:00.000Z", 38.70, -9.42, "") // 24 km west
	a.geo("porto.jpg", "2026-05-03 10:00:00.000Z", 41.15, -8.61, "")
	// Corner of the box that is outside the circle: 0.2 degrees east and north of Lisbon at a 10 km radius.
	a.geo("corner.jpg", "2026-05-04 10:00:00.000Z", 38.80, -9.06, "")

	ids, err := items.NearMedia(a.s.App, a.ws.Id, 38.72, -9.14, 30, 0)
	if err != nil {
		t.Fatal(err)
	}
	if len(ids) != 3 || ids[2] != lisbon || ids[1] != cascais {
		t.Errorf("30 km around Lisbon: %v", ids)
	}
	ids, _ = items.NearMedia(a.s.App, a.ws.Id, 38.72, -9.14, 5, 0)
	same(t, ids, []string{lisbon})

	// Across the antimeridian.
	east := a.geo("east.jpg", "2026-06-01 10:00:00.000Z", -17.7, 179.9, "")
	west := a.geo("west.jpg", "2026-06-02 10:00:00.000Z", -17.7, -179.9, "")
	ids, _ = items.NearMedia(a.s.App, a.ws.Id, -17.7, 179.95, 40, 0)
	same(t, ids, []string{west, east})
}

func TestMediaPlacesGroupsByDayAndMonth(t *testing.T) {
	a := newAPI(t)
	a.geo("1.jpg", "2026-05-12 09:00:00.000Z", 38.72, -9.14, "Lisbon, Portugal")
	a.geo("2.jpg", "2026-05-12 10:00:00.000Z", 38.72, -9.14, "Lisbon, Portugal")
	a.geo("3.jpg", "2026-05-12 11:00:00.000Z", 38.78, -9.30, "Sintra, Portugal")
	a.geo("4.jpg", "2026-06-02 11:00:00.000Z", 41.15, -8.61, "Porto, Portugal")
	a.geo("5.jpg", "2026-06-03 11:00:00.000Z", 40.0, -8.0, "") // coordinates without a name are not listed

	body := a.get("/api/media/places?workspace=" + a.ws.Id + "&by=day&from=2026-05-01&to=2026-06-30")
	groups := body["groups"].(map[string]any)
	day := groups["2026-05-12"].([]any)
	if len(day) != 2 || day[0].(map[string]any)["place"] != "Lisbon, Portugal" || day[0].(map[string]any)["count"].(float64) != 2 {
		t.Errorf("day groups = %v", day)
	}
	if _, ok := groups["2026-06-03"]; ok {
		t.Error("an unnamed position produced a group")
	}
	months := a.get("/api/media/places?workspace=" + a.ws.Id + "&by=month&from=2026-05-01&to=2026-06-30")["groups"].(map[string]any)
	if len(months["2026-05"].([]any)) != 2 || len(months["2026-06"].([]any)) != 1 {
		t.Errorf("month groups = %v", months)
	}
	for _, bad := range []string{"&by=week&from=2026-05-01&to=2026-06-30", "&by=day&from=2026-06-30&to=2026-05-01", "&by=day&from=2020-01-01&to=2026-06-30", "&by=day&from=x&to=y"} {
		if code, _ := a.call("GET", "/api/media/places?workspace="+a.ws.Id+bad, a.member, ""); code != http.StatusBadRequest {
			t.Errorf("%s: %d", bad, code)
		}
	}
	if code, _ := a.call("GET", "/api/media/places?workspace="+a.ws.Id+"&by=day&from=2026-05-01&to=2026-06-30", a.outsider, ""); code != http.StatusForbidden {
		t.Errorf("an outsider: %d", code)
	}
}

// geoRef makes a photo whose meta.place is a Ref (ids), as the extraction job stores it.
func (a *api) geoRef(name, takenAt string, lat, lon float64) string {
	a.t.Helper()
	ref, ok := places.Locate(lat, lon)
	if !ok {
		a.t.Fatalf("(%v, %v) has no place", lat, lon)
	}
	return a.geo(name, takenAt, lat, lon, "") + "|" + ref.JSON()
}

func (a *api) setPlace(idAndRef string) string {
	a.t.Helper()
	id, ref, _ := strings.Cut(idAndRef, "|")
	if _, err := a.s.App.DB().NewQuery(`UPDATE items SET meta = json_set(meta, '$.place', json({:p})) WHERE id = {:id}`).Bind(dbx.Params{"p": ref, "id": id}).Execute(); err != nil {
		a.t.Fatal(err)
	}
	return id
}

func TestMediaPlacesRendersIdsAndCountsDistancesTogether(t *testing.T) {
	a := newAPI(t)
	a.setPlace(a.geoRef("1.jpg", "2026-05-12 09:00:00.000Z", 38.7223, -9.1393))
	a.setPlace(a.geoRef("2.jpg", "2026-05-12 10:00:00.000Z", 38.76, -9.2)) // another distance from the same city
	a.setPlace(a.geoRef("3.jpg", "2026-05-12 11:00:00.000Z", 37.4, -8.4))  // near Portimao
	a.geo("old.jpg", "2026-05-12 12:00:00.000Z", 38.72, -9.14, "Lisbon, Portugal")

	groups := a.get("/api/media/places?workspace=" + a.ws.Id + "&by=day&from=2026-05-12&to=2026-05-12")["groups"].(map[string]any)
	day := groups["2026-05-12"].([]any)
	got := map[string]float64{}
	for _, g := range day {
		got[g.(map[string]any)["place"].(string)] = g.(map[string]any)["count"].(float64)
	}
	if got["Lisbon, Portugal"] != 3 || got["Near Portimão, Portugal"] != 1 || len(got) != 2 {
		t.Errorf("groups = %v (ids and an old label of one city count together)", got)
	}
}

func TestMediaPlaceOfOnePhoto(t *testing.T) {
	a := newAPI(t)
	id := a.setPlace(a.geoRef("1.jpg", "2026-05-12 09:00:00.000Z", 38.7223, -9.1393))
	if _, err := a.s.App.DB().NewQuery(`INSERT INTO geo_cache (cell, data) VALUES ('38722,-9139', '{"detail":"Rua Augusta"}')`).Execute(); err != nil {
		t.Fatal(err)
	}
	// The ref only reads the cache when a service put its cell on it.
	if _, err := a.s.App.DB().NewQuery(`UPDATE items SET meta = json_set(meta, '$.place.cell', '38722,-9139') WHERE id = {:id}`).Bind(dbx.Params{"id": id}).Execute(); err != nil {
		t.Fatal(err)
	}
	body := a.get("/api/media/place?workspace=" + a.ws.Id + "&item=" + id)
	if body["label"] != "Lisbon, Portugal" || body["level"] != "city" || body["source"] != "bundled" {
		t.Errorf("place = %v", body)
	}
	if info, _ := body["info"].(string); !strings.HasPrefix(info, "Rua Augusta · Lisbon") || !strings.HasSuffix(info, " · Portugal") {
		t.Errorf("info = %q", info)
	}
	none := a.geo("none.jpg", "2026-05-13 09:00:00.000Z", 40.0, -8.0, "")
	if code, _ := a.call("GET", "/api/media/place?workspace="+a.ws.Id+"&item="+none, a.member, ""); code != http.StatusNotFound {
		t.Errorf("a photo without a place: %d", code)
	}
	if code, _ := a.call("GET", "/api/media/place?workspace="+a.ws.Id+"&item="+id, a.outsider, ""); code != http.StatusForbidden {
		t.Errorf("an outsider: %d", code)
	}
}
