// @file media_geo.go
// @description GET /api/media/geo: the photos of the map. The viewport's photos grouped on a grid of about 60 screen pixels per cell (count, centroid and a cover: the latest favourite, else the latest photo), or, above zoom 16, the photos themselves (at most 2,000). With `list=1` it returns the photos of the box instead (the cell sheet): newest first with the place name and the date range.
// Used by: browse_routes.go. Contract in docs/api/items.md.
//
// One range scan of idx_items_gps (workspace, lat, lon, partial on "has a position"), `GROUP BY` the cell indexes, so a
// viewport costs the rows inside it and nothing else. The box may cross the antimeridian (places.Box). The cell grid is
// anchored at (-180, -90), so a cell never straddles the antimeridian and its mean position is a plain average.
// `zoom` is the web-map zoom of 512 px tiles (the Leaflet client sends its zoom minus one); latitude cells are as tall in degrees as they are wide times cos(latitude of
// the viewport), which keeps them roughly square on a Mercator map.
package items

import (
	"fmt"
	"math"
	"net/http"
	"strconv"
	"strings"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/places"
	"drift/internal/workspaces"
)

// Limits and constants of the geo endpoint.
const (
	// GeoCellPixels is the size of a cluster cell on screen.
	GeoCellPixels = 60
	// GeoPointsZoom is the zoom above which photos are returned one by one.
	GeoPointsZoom = 16
	GeoMaxPoints  = 2000
	// geoMaxClusters bounds a response on a zoom and box that would make more cells than any screen has.
	geoMaxClusters = 3000
	geoListDefault = 300
	geoListMax     = 1000
	geoIDLen       = 15
)

// GeoQuery is a validated request.
type GeoQuery struct {
	MediaQuery
	Box  places.Box
	Zoom float64
	// From (inclusive) and To (exclusive) bound the local capture time, `YYYY-MM-DD`; either may be empty.
	From, To string
	// Place restricts to a place of the Places list: `cc`, `cc|admin1` or `cc|admin1|geonameId`.
	Place string
	// Album restricts to an album's photos (see AlbumScope); Scope is what resolving it gave.
	Album string
	Scope GeoScope
}

// GeoScope is how an album limits the map: a manual album by its membership rows, a smart album by the photos the
// smart-folder engine matched (capped), which only the albums package can evaluate.
type GeoScope struct {
	Manual bool
	IDs    []string
}

// AlbumScope resolves an album for the map; the server sets it (the albums package imports this one). It returns an
// API error for an album that is missing, trashed or in another workspace.
var AlbumScope func(e *core.RequestEvent, workspace, album string) (GeoScope, error)

// GeoCluster is one cell of the grid.
type GeoCluster struct {
	Key   string   `json:"key"`
	Lat   float64  `json:"lat"`
	Lon   float64  `json:"lon"`
	Count int      `json:"count"`
	Place string   `json:"place,omitempty"`
	Cover ListItem `json:"cover"`
	// Box is the cell, so a click can zoom to it and list it.
	Box [4]float64 `json:"box"`
}

// GeoPoint is one photo at street level.
type GeoPoint struct {
	Lat  float64  `json:"lat"`
	Lon  float64  `json:"lon"`
	Item ListItem `json:"item"`
}

// GeoResult is the body of the endpoint.
type GeoResult struct {
	Clusters []GeoCluster `json:"clusters"`
	Points   []GeoPoint   `json:"points"`
	// Total is the number of photos in the box.
	Total int `json:"total"`
}

// GeoList is the body of `list=1`.
type GeoList struct {
	Items []ListItem `json:"items"`
	Count int        `json:"count"`
	// From and To are the oldest and newest local capture time in the box.
	From  string `json:"from"`
	To    string `json:"to"`
	Place string `json:"place,omitempty"`
}

func parseBBox(raw string) (places.Box, error) {
	parts := strings.Split(raw, ",")
	if len(parts) != 4 {
		return places.Box{}, errInvalid("bbox must be minLon,minLat,maxLon,maxLat")
	}
	var v [4]float64
	for i, p := range parts {
		f, err := strconv.ParseFloat(strings.TrimSpace(p), 64)
		if err != nil || math.IsNaN(f) || math.IsInf(f, 0) {
			return places.Box{}, errInvalid("bbox must be numbers")
		}
		v[i] = f
	}
	b := places.Box{MinLat: math.Max(-90, math.Min(v[1], v[3])), MaxLat: math.Min(90, math.Max(v[1], v[3]))}
	if v[2]-v[0] >= 360 {
		b.MinLon, b.MaxLon = -180, 180
		return b, nil
	}
	wrap := func(x float64) float64 { // into [-180, 180)
		x = math.Mod(x+180, 360)
		if x < 0 {
			x += 360
		}
		return x - 180
	}
	b.MinLon, b.MaxLon = wrap(v[0]), wrap(v[2])
	b.Wraps = b.MinLon > b.MaxLon
	return b, nil
}

func parseGeoQuery(e *core.RequestEvent) (GeoQuery, error) {
	q := e.Request.URL.Query()
	g := GeoQuery{MediaQuery: MediaQuery{
		Workspace: q.Get("workspace"), Kind: q.Get("kind"), User: e.Auth.Id,
		Starred: q.Get("starred") == "1", Screenshot: q.Get("screenshot") == "1", Places: true,
	}, Place: q.Get("place"), Album: q.Get("album")}
	box, err := parseBBox(q.Get("bbox"))
	if q.Get("bbox") == "" {
		box, err = places.Box{MinLat: -90, MaxLat: 90, MinLon: -180, MaxLon: 180}, nil
	}
	if err != nil {
		return g, err
	}
	g.Box = box
	if z := q.Get("zoom"); z != "" {
		f, err := strconv.ParseFloat(z, 64)
		if err != nil || math.IsNaN(f) {
			return g, errInvalid("zoom must be a number")
		}
		g.Zoom = math.Max(0, math.Min(22, f))
	}
	for name, dst := range map[string]*string{"from": &g.From, "to": &g.To} {
		if v := q.Get(name); v != "" {
			if _, err := time.Parse("2006-01-02", v); err != nil {
				return g, errInvalid("%s must be a YYYY-MM-DD date", name)
			}
			*dst = v
		}
	}
	if g.Place != "" && len(strings.Split(g.Place, "|")) > 3 {
		return g, errInvalid("place is not a place key")
	}
	if g.Album != "" {
		if AlbumScope == nil {
			return g, errInvalid("albums are not available")
		}
		if g.Scope, err = AlbumScope(e, g.Workspace, g.Album); err != nil {
			return g, err
		}
	}
	return g, nil
}

// Where builds the condition and parameters: the media filters, the box, the dates and the place.
func (g GeoQuery) Where() (string, dbx.Params, error) {
	where, params, err := mediaWhere(g.MediaQuery)
	if err != nil {
		return "", nil, err
	}
	if g.Starred {
		where += " AND id IN (SELECT item FROM user_item_state WHERE user = {:suser} AND starred = 1)"
		params["suser"] = g.User
	}
	where += " AND lat BETWEEN {:minLat} AND {:maxLat} AND " + g.Box.LonCondition("lon")
	params["minLat"], params["maxLat"] = g.Box.MinLat, g.Box.MaxLat
	g.Box.BindLon(params)
	if g.From != "" {
		where += " AND takenLocal >= {:from}"
		params["from"] = g.From + " 00:00:00.000Z"
	}
	if g.To != "" {
		where += " AND takenLocal < {:to}"
		params["to"] = g.To + " 00:00:00.000Z"
	}
	switch {
	case g.Album != "" && g.Scope.Manual:
		where += " AND id IN (SELECT item FROM album_items WHERE album = {:album})"
		params["album"] = g.Album
	case g.Album != "":
		if len(g.Scope.IDs) == 0 {
			return where + " AND 0", params, nil
		}
		in, p := inClause("id", g.Scope.IDs)
		where += " AND " + in
		for k, v := range p {
			params[k] = v
		}
	}
	if g.Place != "" {
		parts := strings.Split(g.Place, "|")
		where += " AND json_extract(meta, '$.place.cc') = {:pcc}"
		params["pcc"] = parts[0]
		if len(parts) > 1 {
			where += " AND json_extract(meta, '$.place.admin1') = {:padmin}"
			params["padmin"] = parts[1]
		}
		if len(parts) > 2 {
			id, err := strconv.Atoi(parts[2])
			if err != nil {
				return "", nil, errInvalid("place is not a place key")
			}
			where += " AND json_extract(meta, '$.place.geonameId') = {:pcity}"
			params["pcity"] = id
		}
	}
	return where, params, nil
}

// cellSize is the width and height of a cell in degrees.
func (g GeoQuery) cellSize() (w, h float64) {
	w = GeoCellPixels * 360 / (512 * math.Pow(2, g.Zoom))
	mid := (g.Box.MinLat + g.Box.MaxLat) / 2
	return w, w * math.Max(0.2, math.Cos(mid*math.Pi/180))
}

// GeoClustersQuery is the grouping, exposed so the query-plan test runs the real SQL. The `top` column sorts the
// favourites first, then by capture time: its last geoIDLen characters are the cover's id.
const GeoClustersQuery = `SELECT CAST((lon + 180.0) / {:cw} AS INTEGER) AS cx, CAST((lat + 90.0) / {:ch} AS INTEGER) AS cy,
	COUNT(*) AS n, AVG(lat) AS lat, AVG(lon) AS lon,
	MAX((CASE WHEN id IN (SELECT item FROM user_item_state WHERE user = {:cuser} AND starred = 1) THEN '1' ELSE '0' END) || takenLocal || id) AS top
	FROM items WHERE %s GROUP BY cx, cy LIMIT %d`

// GeoPointsQuery lists the photos of a box newest first (the points above the points zoom, and the cell sheet).
const GeoPointsQuery = "SELECT id, lat, lon FROM items WHERE %s ORDER BY takenLocal DESC, id DESC LIMIT %d"

// GeoPhotos answers the map for a viewport.
func GeoPhotos(app core.App, g GeoQuery, lang string) (*GeoResult, error) {
	where, params, err := g.Where()
	if err != nil {
		return nil, err
	}
	res := &GeoResult{Clusters: []GeoCluster{}, Points: []GeoPoint{}}
	if g.Zoom > GeoPointsZoom {
		var rows []struct {
			ID  string  `db:"id"`
			Lat float64 `db:"lat"`
			Lon float64 `db:"lon"`
		}
		if err := app.DB().NewQuery(fmt.Sprintf(GeoPointsQuery, where, GeoMaxPoints)).Bind(params).All(&rows); err != nil {
			return nil, fmt.Errorf("read the points of the map: %w", err)
		}
		ids := make([]string, len(rows))
		for i, r := range rows {
			ids[i] = r.ID
		}
		tiles, err := TilesByID(app, ids)
		if err != nil {
			return nil, err
		}
		byID := make(map[string]ListItem, len(tiles))
		for _, t := range tiles {
			byID[t.ID] = t
		}
		for _, r := range rows {
			if it, ok := byID[r.ID]; ok {
				res.Points = append(res.Points, GeoPoint{Lat: r.Lat, Lon: r.Lon, Item: it})
			}
		}
		res.Total = len(res.Points)
		return res, nil
	}
	cw, ch := g.cellSize()
	params["cw"], params["ch"], params["cuser"] = cw, ch, g.User
	var rows []struct {
		CX  int     `db:"cx"`
		CY  int     `db:"cy"`
		N   int     `db:"n"`
		Lat float64 `db:"lat"`
		Lon float64 `db:"lon"`
		Top string  `db:"top"`
	}
	if err := app.DB().NewQuery(fmt.Sprintf(GeoClustersQuery, where, geoMaxClusters)).Bind(params).All(&rows); err != nil {
		return nil, fmt.Errorf("group the photos of the map: %w", err)
	}
	ids := make([]string, 0, len(rows))
	for _, r := range rows {
		if len(r.Top) >= geoIDLen {
			ids = append(ids, r.Top[len(r.Top)-geoIDLen:])
		}
	}
	covers, err := TilesByID(app, ids)
	if err != nil {
		return nil, err
	}
	coverByID := make(map[string]ListItem, len(covers))
	for _, c := range covers {
		coverByID[c.ID] = c
	}
	names := coverPlaces(app, ids, lang)
	for _, r := range rows {
		if len(r.Top) < geoIDLen {
			continue
		}
		id := r.Top[len(r.Top)-geoIDLen:]
		cover, ok := coverByID[id]
		if !ok {
			continue
		}
		res.Total += r.N
		res.Clusters = append(res.Clusters, GeoCluster{
			Key: fmt.Sprintf("%d:%d", r.CX, r.CY), Lat: r.Lat, Lon: r.Lon, Count: r.N, Place: names[id], Cover: cover,
			Box: [4]float64{float64(r.CX)*cw - 180, float64(r.CY)*ch - 90, float64(r.CX+1)*cw - 180, float64(r.CY+1)*ch - 90},
		})
	}
	return res, nil
}

// coverPlaces labels the covers' places in one query ("Sintra, Portugal"), for the markers' accessible names.
func coverPlaces(app core.App, ids []string, lang string) map[string]string {
	out := map[string]string{}
	if len(ids) == 0 {
		return out
	}
	in, params := inClause("id", ids)
	var rows []struct {
		ID    string `db:"id"`
		Place string `db:"place"`
	}
	if err := app.DB().NewQuery("SELECT id, COALESCE(json_extract(meta, '$.place'), '') AS place FROM items WHERE " + in).Bind(params).All(&rows); err != nil {
		return out
	}
	for _, r := range rows {
		if l := places.LabelOf(r.Place, lang, places.FormDay); l != "" {
			out[r.ID] = l
		}
	}
	return out
}

func mediaGeo(e *core.RequestEvent) error {
	q := e.Request.URL.Query()
	if _, err := workspaces.RequireMember(e, q.Get("workspace"), workspaces.RoleMember); err != nil {
		return err
	}
	g, err := parseGeoQuery(e)
	if err != nil {
		return err
	}
	lang := places.PickLanguage(e.Request.Header.Get("Accept-Language"))
	e.Response.Header().Set("Cache-Control", "private, no-cache")
	e.Response.Header().Set("Vary", "Accept-Language, Authorization")
	if q.Get("list") == "1" {
		limit := geoListDefault
		if v := q.Get("limit"); v != "" {
			n, err := strconv.Atoi(v)
			if err != nil || n < 1 {
				return errInvalid("limit must be a positive number")
			}
			limit = min(n, geoListMax)
		}
		list, err := GeoListPhotos(e.App, g, limit, lang)
		if err != nil {
			return err
		}
		return e.JSON(http.StatusOK, list)
	}
	res, err := GeoPhotos(e.App, g, lang)
	if err != nil {
		return err
	}
	return e.JSON(http.StatusOK, res)
}
