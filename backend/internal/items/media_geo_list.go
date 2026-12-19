// @file media_geo_list.go
// @description The rest of the map's reads: the photos of a box for the cell sheet (GeoListPhotos), and GET /api/media/geo/places, the Places list (countries, regions, cities with counts and a box to zoom to), built from the stored place ids and labelled in the viewer's language.
// Used by: media_geo.go, browse_routes.go.
package items

import (
	"fmt"
	"net/http"
	"sort"
	"strconv"

	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/places"
	"drift/internal/workspaces"
)

// GeoListPhotos returns the photos of the query's box, newest first, with the count, the date range and the place name
// most of them carry.
func GeoListPhotos(app core.App, g GeoQuery, limit int, lang string) (*GeoList, error) {
	where, params, err := g.Where()
	if err != nil {
		return nil, err
	}
	var head struct {
		N    int    `db:"n"`
		From string `db:"first"`
		To   string `db:"last"`
	}
	if err := app.DB().NewQuery("SELECT COUNT(*) AS n, COALESCE(MIN(takenLocal), '') AS first, COALESCE(MAX(takenLocal), '') AS last FROM items WHERE " + where).
		Bind(params).One(&head); err != nil {
		return nil, fmt.Errorf("count the photos of the box: %w", err)
	}
	var rows []struct {
		ID string `db:"id"`
	}
	if err := app.DB().NewQuery(fmt.Sprintf("SELECT id FROM items WHERE %s ORDER BY takenLocal DESC, id DESC LIMIT %d", where, limit)).
		Bind(params).All(&rows); err != nil {
		return nil, fmt.Errorf("list the photos of the box: %w", err)
	}
	ids := make([]string, len(rows))
	for i, r := range rows {
		ids[i] = r.ID
	}
	tiles, err := TilesByID(app, ids)
	if err != nil {
		return nil, err
	}
	out := &GeoList{Items: tiles, Count: head.N, From: head.From, To: head.To}
	var named []struct {
		Place string `db:"place"`
		N     int    `db:"n"`
	}
	if err := app.DB().NewQuery("SELECT json_extract(meta, '$.place') AS place, COUNT(*) AS n FROM items WHERE " + where +
		" AND json_extract(meta, '$.place') IS NOT NULL GROUP BY place ORDER BY n DESC LIMIT 40").Bind(params).All(&named); err == nil {
		counts := map[string]int{}
		for _, r := range named {
			if l := places.LabelOf(r.Place, lang, places.FormDay); l != "" {
				counts[l] += r.N
			}
		}
		best := 0
		for l, n := range counts {
			if n > best || (n == best && l < out.Place) {
				out.Place, best = l, n
			}
		}
	}
	return out, nil
}

// PlaceNode is a row of the Places list.
type PlaceNode struct {
	// Key goes back to the geo endpoint as `place`.
	Key   string `json:"key"`
	Label string `json:"label"`
	Count int    `json:"count"`
	// Box is minLon, minLat, maxLon, maxLat of its photos.
	Box      [4]float64  `json:"box"`
	Children []PlaceNode `json:"children,omitempty"`
}

func (n *PlaceNode) add(count int, minLat, maxLat, minLon, maxLon float64) {
	if n.Count == 0 {
		n.Box = [4]float64{minLon, minLat, maxLon, maxLat}
	} else {
		n.Box = [4]float64{min(n.Box[0], minLon), min(n.Box[1], minLat), max(n.Box[2], maxLon), max(n.Box[3], maxLat)}
	}
	n.Count += count
}

// GeoPlaces builds the tree of the workspace's named places under the query's filters (the box is ignored: the list covers everything).
func GeoPlaces(app core.App, g GeoQuery, lang string) ([]PlaceNode, error) {
	g.Box = places.Box{MinLat: -90, MaxLat: 90, MinLon: -180, MaxLon: 180}
	g.Place = ""
	where, params, err := g.Where()
	if err != nil {
		return nil, err
	}
	var rows []struct {
		CC    string  `db:"cc"`
		Admin string  `db:"admin"`
		City  int     `db:"city"`
		Level string  `db:"level"`
		N     int     `db:"n"`
		MinLa float64 `db:"minla"`
		MaxLa float64 `db:"maxla"`
		MinLo float64 `db:"minlo"`
		MaxLo float64 `db:"maxlo"`
	}
	err = app.DB().NewQuery(`SELECT COALESCE(json_extract(meta, '$.place.cc'), '') AS cc, COALESCE(json_extract(meta, '$.place.admin1'), '') AS admin,
		COALESCE(json_extract(meta, '$.place.geonameId'), 0) AS city, COALESCE(json_extract(meta, '$.place.level'), '') AS level,
		COUNT(*) AS n, MIN(lat) AS minla, MAX(lat) AS maxla, MIN(lon) AS minlo, MAX(lon) AS maxlo
		FROM items WHERE ` + where + ` AND json_extract(meta, '$.place.cc') IS NOT NULL GROUP BY cc, admin, city, level`).Bind(params).All(&rows)
	if err != nil {
		return nil, fmt.Errorf("group the places of the map: %w", err)
	}
	countries := map[string]*PlaceNode{}
	regions := map[string]*PlaceNode{}
	cities := map[string]*PlaceNode{}
	var order []string
	for _, r := range rows {
		if r.CC == "" {
			continue
		}
		c := countries[r.CC]
		if c == nil {
			c = &PlaceNode{Key: r.CC, Label: places.Ref{CC: r.CC, Level: places.LevelCountry}.Label(lang, places.FormCity, "")}
			countries[r.CC] = c
			order = append(order, r.CC)
		}
		c.add(r.N, r.MinLa, r.MaxLa, r.MinLo, r.MaxLo)
		if r.Admin == "" {
			continue
		}
		rk := r.CC + "|" + r.Admin
		rg := regions[rk]
		if rg == nil {
			rg = &PlaceNode{Key: rk, Label: places.Ref{CC: r.CC, Admin1: r.Admin, Level: places.LevelRegion}.Label(lang, places.FormCity, "")}
			regions[rk] = rg
		}
		rg.add(r.N, r.MinLa, r.MaxLa, r.MinLo, r.MaxLo)
		if r.City == 0 || (r.Level != places.LevelCity && r.Level != places.LevelNear) {
			continue
		}
		ck := rk + "|" + strconv.Itoa(r.City)
		ct := cities[ck]
		if ct == nil {
			ct = &PlaceNode{Key: ck, Label: places.Ref{CC: r.CC, Admin1: r.Admin, GeonameID: r.City, Level: places.LevelCity}.Label(lang, places.FormCity, "")}
			cities[ck] = ct
		}
		ct.add(r.N, r.MinLa, r.MaxLa, r.MinLo, r.MaxLo)
	}
	byCount := func(list []PlaceNode) {
		sort.SliceStable(list, func(i, j int) bool {
			if list[i].Count != list[j].Count {
				return list[i].Count > list[j].Count
			}
			return list[i].Label < list[j].Label
		})
	}
	// Children are attached once their own children are complete.
	for ck, ct := range cities {
		if ct.Label == "" {
			continue
		}
		rk := ck[:lastBar(ck)]
		if rg := regions[rk]; rg != nil {
			rg.Children = append(rg.Children, *ct)
		}
	}
	for rk, rg := range regions {
		if rg.Label == "" {
			continue
		}
		byCount(rg.Children)
		if c := countries[rk[:lastBar(rk)]]; c != nil {
			c.Children = append(c.Children, *rg)
		}
	}
	out := make([]PlaceNode, 0, len(countries))
	for _, cc := range order {
		c := countries[cc]
		byCount(c.Children)
		out = append(out, *c)
	}
	byCount(out)
	return out, nil
}

func lastBar(s string) int {
	for i := len(s) - 1; i >= 0; i-- {
		if s[i] == '|' {
			return i
		}
	}
	return len(s)
}

func mediaGeoPlaces(e *core.RequestEvent) error {
	q := e.Request.URL.Query()
	if _, err := workspaces.RequireMember(e, q.Get("workspace"), workspaces.RoleMember); err != nil {
		return err
	}
	g, err := parseGeoQuery(e)
	if err != nil {
		return err
	}
	lang := places.PickLanguage(e.Request.Header.Get("Accept-Language"))
	tree, err := GeoPlaces(e.App, g, lang)
	if err != nil {
		return err
	}
	unplaced, err := countUnplaced(e.App, g.Workspace)
	if err != nil {
		return err
	}
	e.Response.Header().Set("Cache-Control", "private, no-cache")
	e.Response.Header().Set("Vary", "Accept-Language, Authorization")
	return e.JSON(http.StatusOK, map[string]any{"places": tree, "unplaced": unplaced})
}

// countUnplaced is the photos without a position: all photos (read from the month counters) minus the geotagged ones
// (one range scan of idx_items_gps), so no query ever scans the photos that have none.
func countUnplaced(app core.App, workspace string) (int, error) {
	all, err := BuildMediaSummary(app, MediaQuery{Workspace: workspace, Kind: "photo"}, nil)
	if err != nil {
		return 0, err
	}
	where, params, err := mediaWhere(MediaQuery{Workspace: workspace, Kind: "photo", Places: true})
	if err != nil {
		return 0, err
	}
	var located int
	if err := app.DB().NewQuery("SELECT COUNT(*) FROM items WHERE " + where).Bind(params).Row(&located); err != nil {
		return 0, fmt.Errorf("count the photos with a position: %w", err)
	}
	return max(0, all.Total-located), nil
}
