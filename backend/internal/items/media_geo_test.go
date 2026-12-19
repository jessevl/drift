// @file media_geo_test.go
// @description The map's endpoints: grid clusters (counts, centroid, cover = latest favourite else latest photo), the antimeridian, points above zoom 16, filters, the cell list and the Places tree, the manual location (lat/lon, geoSource, place, validation) and the query plans (idx_items_gps, no scan).
package items_test

import (
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/items"
	"drift/internal/places"
	"drift/internal/testutil"
)

func (a *api) star(id string) {
	a.t.Helper()
	if _, err := a.s.App.DB().NewQuery(`INSERT INTO user_item_state (id, created, updated, user, item, starred, offline, lastOpened) VALUES ({:id}, '', '', {:u}, {:i}, 1, 0, '')`).
		Bind(dbx.Params{"id": "st" + id[:8], "u": a.memberUser.Id, "i": id}).Execute(); err != nil {
		a.t.Fatal(err)
	}
}

func (a *api) geoURL(extra string) string {
	return "/api/media/geo?workspace=" + a.ws.Id + extra
}

func clusters(body map[string]any) []map[string]any {
	var out []map[string]any
	for _, c := range body["clusters"].([]any) {
		out = append(out, c.(map[string]any))
	}
	return out
}

func coverID(c map[string]any) string { return c["cover"].(map[string]any)["id"].(string) }

func TestGeoClustersGroupOnTheGridAndPickTheCover(t *testing.T) {
	a := newAPI(t)
	// Three photos in Lisbon (a 60 px cell at zoom 5 is about 1.3 degrees), one in Porto, one at the other side of the world.
	l1 := a.geo("l1.jpg", "2026-05-01 10:00:00.000Z", 38.72, -9.14, "")
	l2 := a.geo("l2.jpg", "2026-05-02 10:00:00.000Z", 38.73, -9.15, "")
	l3 := a.geo("l3.jpg", "2026-05-03 10:00:00.000Z", 38.74, -9.13, "")
	a.geo("p1.jpg", "2026-05-04 10:00:00.000Z", 41.15, -8.61, "")
	a.geo("far.jpg", "2026-05-05 10:00:00.000Z", -33.9, 151.2, "")
	a.geo("none.jpg", "2026-05-06 10:00:00.000Z", 0, 0, "")

	body := a.get(a.geoURL("&bbox=-180,-90,180,90&zoom=5"))
	cs := clusters(body)
	if len(cs) != 3 || body["total"].(float64) != 5 {
		t.Fatalf("clusters = %d, total %v: %v", len(cs), body["total"], body)
	}
	var lisbon map[string]any
	for _, c := range cs {
		if c["count"].(float64) == 3 {
			lisbon = c
		}
	}
	if lisbon == nil {
		t.Fatalf("no cluster of three: %v", cs)
	}
	if coverID(lisbon) != l3 {
		t.Errorf("the cover is %s, want the latest photo %s", coverID(lisbon), l3)
	}
	if lat := lisbon["lat"].(float64); lat < 38.72 || lat > 38.74 {
		t.Errorf("centroid latitude %v", lat)
	}

	// A favourite beats a newer photo.
	a.star(l1)
	cs = clusters(a.get(a.geoURL("&bbox=-180,-90,180,90&zoom=5")))
	for _, c := range cs {
		if c["count"].(float64) == 3 && coverID(c) != l1 {
			t.Errorf("the cover is %s, want the favourite %s", coverID(c), l1)
		}
	}
	_ = l2

	// Zoomed far out, everything shares a few cells; zoomed in, Lisbon splits.
	if n := len(clusters(a.get(a.geoURL("&bbox=-180,-90,180,90&zoom=0")))); n >= 3 {
		t.Errorf("zoom 0 gives %d clusters", n)
	}
	if n := len(clusters(a.get(a.geoURL("&bbox=-10,38,-8,39&zoom=13")))); n != 3 {
		t.Errorf("zoom 13 around Lisbon gives %d clusters, want 3", n)
	}
	// The box limits what is returned.
	if n := len(clusters(a.get(a.geoURL("&bbox=-10,38,-8,39&zoom=5")))); n != 1 {
		t.Errorf("the Lisbon box gives %d clusters", n)
	}
}

func TestGeoAcrossTheAntimeridianAndFilters(t *testing.T) {
	a := newAPI(t)
	east := a.geo("east.jpg", "2025-06-01 10:00:00.000Z", -17.7, 179.9, "")
	west := a.geo("west.jpg", "2026-06-02 10:00:00.000Z", -17.7, -179.9, "")
	a.geo("lisbon.jpg", "2026-06-03 10:00:00.000Z", 38.7, -9.1, "")

	// A viewport over the Pacific: 170 east to 170 west, sent as longitudes past 180.
	body := a.get(a.geoURL("&bbox=170,-30,190,-10&zoom=3"))
	if body["total"].(float64) != 2 {
		t.Errorf("antimeridian box total = %v: %v", body["total"], body)
	}
	body = a.get(a.geoURL("&bbox=170,-30,-170,-10&zoom=3"))
	if body["total"].(float64) != 2 {
		t.Errorf("wrapped box total = %v", body["total"])
	}
	// The year chips are local-date ranges.
	body = a.get(a.geoURL("&bbox=170,-30,-170,-10&zoom=3&from=2026-01-01&to=2027-01-01"))
	if body["total"].(float64) != 1 || coverID(clusters(body)[0]) != west {
		t.Errorf("2026 only: %v", body)
	}
	body = a.get(a.geoURL("&bbox=170,-30,-170,-10&zoom=3&to=2026-01-01"))
	if body["total"].(float64) != 1 || coverID(clusters(body)[0]) != east {
		t.Errorf("before 2026: %v", body)
	}
	a.star(west)
	body = a.get(a.geoURL("&zoom=2&starred=1"))
	if body["total"].(float64) != 1 {
		t.Errorf("favourites: %v", body["total"])
	}
}

func TestGeoPointsAboveZoom16AreCapped(t *testing.T) {
	a := newAPI(t)
	for i := 0; i < 5; i++ {
		a.geo(fmt.Sprintf("p%d.jpg", i), fmt.Sprintf("2026-05-0%d 10:00:00.000Z", i+1), 38.7+float64(i)*0.00001, -9.1, "")
	}
	body := a.get(a.geoURL("&bbox=-9.2,38.6,-9.0,38.8&zoom=17"))
	pts := body["points"].([]any)
	if len(pts) != 5 || len(clusters(body)) != 0 {
		t.Fatalf("points = %d, clusters = %d", len(pts), len(clusters(body)))
	}
	first := pts[0].(map[string]any)
	if first["item"].(map[string]any)["name"] != "p4.jpg" {
		t.Errorf("points are not newest first: %v", first["item"].(map[string]any)["name"])
	}
	if items.GeoMaxPoints != 2000 || items.GeoPointsZoom != 16 {
		t.Error("the documented limits changed")
	}
}

func TestGeoListAndPlacesTree(t *testing.T) {
	a := newAPI(t)
	a.setPlace(a.geoRef("1.jpg", "2026-05-12 09:00:00.000Z", 38.7223, -9.1393))
	a.setPlace(a.geoRef("2.jpg", "2026-05-13 10:00:00.000Z", 38.7300, -9.1500))
	a.setPlace(a.geoRef("3.jpg", "2026-05-14 11:00:00.000Z", 41.15, -8.61))
	a.setPlace(a.geoRef("4.jpg", "2026-05-15 11:00:00.000Z", 52.37, 4.9))
	a.create("", "nogps.jpg", "file")

	list := a.get(a.geoURL("&bbox=-10,38,-8,39&list=1"))
	if list["count"].(float64) != 2 || len(list["items"].([]any)) != 2 {
		t.Fatalf("list = %v", list)
	}
	if !strings.Contains(list["place"].(string), "Portugal") || !strings.HasPrefix(list["from"].(string), "2026-05-12") || !strings.HasPrefix(list["to"].(string), "2026-05-13") {
		t.Errorf("sheet header = %v / %v / %v", list["place"], list["from"], list["to"])
	}

	tree := a.get("/api/media/geo/places?workspace=" + a.ws.Id)
	top := tree["places"].([]any)
	if len(top) != 2 {
		t.Fatalf("countries = %v", top)
	}
	pt := top[0].(map[string]any)
	if pt["label"] != "Portugal" || pt["count"].(float64) != 3 {
		t.Errorf("first country = %v", pt)
	}
	regions := pt["children"].([]any)
	if len(regions) < 1 || len(regions[0].(map[string]any)["children"].([]any)) < 1 {
		t.Errorf("regions and cities missing: %v", pt)
	}
	if tree["unplaced"].(float64) < 0 {
		t.Errorf("unplaced = %v", tree["unplaced"])
	}
	// A place key narrows the map to it.
	key := pt["key"].(string)
	body := a.get(a.geoURL("&zoom=2&place=" + url.QueryEscape(key)))
	if body["total"].(float64) != 3 {
		t.Errorf("place %s: total %v", key, body["total"])
	}
}

func TestGeoEndpointsCheckMembershipAndInput(t *testing.T) {
	a := newAPI(t)
	for _, p := range []string{"/api/media/geo", "/api/media/geo/places"} {
		u := p + "?workspace=" + a.ws.Id
		if code, _ := a.call("GET", u, "", ""); code != http.StatusUnauthorized {
			t.Errorf("%s anonymous: %d", p, code)
		}
		if code, _ := a.call("GET", u, a.outsider, ""); code != http.StatusForbidden {
			t.Errorf("%s outsider: %d", p, code)
		}
	}
	for _, bad := range []string{"&bbox=1,2,3", "&bbox=a,b,c,d", "&zoom=x", "&from=yesterday", "&kind=audio", "&place=a|b|c|d", "&place=PT|x|notanumber"} {
		if code, _ := a.call("GET", a.geoURL(bad), a.member, ""); code != http.StatusBadRequest {
			t.Errorf("%s: %d", bad, code)
		}
	}
}

func TestSetMediaLocationWritesManualPositionAndPlace(t *testing.T) {
	a := newAPI(t)
	id := a.create("", "nogps.jpg", "file")
	if _, err := a.s.App.DB().NewQuery("UPDATE items SET mime = 'image/jpeg' WHERE id = {:id}").Bind(dbx.Params{"id": id}).Execute(); err != nil {
		t.Fatal(err)
	}
	doc := a.create("", "note.dpage", "page")
	body := func(ids string, lat, lon float64) string {
		return fmt.Sprintf(`{"workspace":%q,"ids":[%s],"lat":%v,"lon":%v}`, a.ws.Id, ids, lat, lon)
	}
	code, resp := a.call("PATCH", "/api/media/location", a.member, body(`"`+id+`"`, 38.7223, -9.1393))
	if code != http.StatusOK || resp["updated"].(float64) != 1 || !strings.Contains(resp["place"].(string), "Lisbon") {
		t.Fatalf("set location: %d %v", code, resp)
	}
	var row struct {
		Lat    float64 `db:"lat"`
		Lon    float64 `db:"lon"`
		Source string  `db:"src"`
		Place  string  `db:"place"`
	}
	if err := a.s.App.DB().NewQuery(`SELECT lat, lon, json_extract(meta, '$.geoSource') AS src, COALESCE(json_extract(meta, '$.place.cc'), '') AS place FROM items WHERE id = {:id}`).
		Bind(dbx.Params{"id": id}).One(&row); err != nil {
		t.Fatal(err)
	}
	if row.Lat != 38.7223 || row.Lon != -9.1393 || row.Source != "manual" || row.Place != "PT" {
		t.Errorf("stored %+v", row)
	}
	// It is on the map now.
	if got := a.get(a.geoURL("&zoom=2"))["total"].(float64); got != 1 {
		t.Errorf("the map shows %v photos", got)
	}
	for name, b := range map[string]string{
		"no ids":      body("", 1, 1),
		"bad lat":     body(`"`+id+`"`, 91, 1),
		"bad lon":     body(`"`+id+`"`, 1, 181),
		"null island": body(`"`+id+`"`, 0, 0),
		"a page":      body(`"`+doc+`"`, 1, 1),
		"unknown id":  body(`"nope"`, 1, 1),
	} {
		if code, _ := a.call("PATCH", "/api/media/location", a.member, b); code < 400 || code >= 500 {
			t.Errorf("%s: %d", name, code)
		}
	}
	if code, _ := a.call("PATCH", "/api/media/location", a.outsider, body(`"`+id+`"`, 1, 1)); code != http.StatusForbidden {
		t.Errorf("outsider: %d", code)
	}
	if code, _ := a.call("PATCH", "/api/media/location", "", body(`"`+id+`"`, 1, 1)); code != http.StatusUnauthorized {
		t.Errorf("anonymous: %d", code)
	}
}

func TestGeoQueriesAreServedFromTheGPSIndex(t *testing.T) {
	a := newAPI(t)
	g := items.GeoQuery{MediaQuery: items.MediaQuery{Workspace: a.ws.Id, User: "u", Places: true}, Box: places.Box{MinLat: 30, MaxLat: 50, MinLon: -20, MaxLon: 10}, Zoom: 5}
	for name, q := range map[string]string{"clusters": items.GeoClustersQuery, "points": items.GeoPointsQuery} {
		where, params, err := g.Where()
		if err != nil {
			t.Fatal(err)
		}
		params["cw"], params["ch"], params["cuser"] = 1.3, 1.0, "u"
		sql := q
		if strings.Contains(q, "%d") {
			sql = fmt.Sprintf(q, where, items.GeoMaxPoints)
		} else {
			sql = fmt.Sprintf(q, where, 3000)
		}
		plan := testutil.ExplainPlan(t, a.s.App, sql, params)
		if !strings.Contains(plan, "idx_items_gps") || strings.Contains(plan, "SCAN items") {
			t.Errorf("%s does not seek idx_items_gps:\n%s", name, plan)
		}
	}
}
