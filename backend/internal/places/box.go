// @file box.go
// @description Bounding boxes around a coordinate, the first half of a near-a-place query (the second half is a haversine filter).
// Used by: internal/items (NearMedia), internal/memories (trip rules).
package places

import (
	"math"

	"ganigeorgiev.com/pocketbase/dbx"
)

// Box is a latitude/longitude rectangle. When Wraps is set it crosses the antimeridian: the longitudes are
// [MinLon, 180] and [-180, MaxLon].
type Box struct {
	MinLat float64 `json:"minLat"`
	MaxLat float64 `json:"maxLat"`
	MinLon float64 `json:"minLon"`
	MaxLon float64 `json:"maxLon"`
	Wraps  bool    `json:"wraps,omitempty"`
}

// BoxAround returns the smallest box that holds every point within radiusKm of the coordinate.
func BoxAround(lat, lon, radiusKm float64) Box {
	dLat := radiusKm / 111.0
	b := Box{MinLat: math.Max(-90, lat-dLat), MaxLat: math.Min(90, lat+dLat)}
	cosLat := math.Cos(lat * math.Pi / 180)
	dLon := 180.0
	if cosLat > 1e-6 {
		dLon = radiusKm / (111.0 * cosLat)
	}
	// Near a pole the box would span every longitude anyway.
	if dLon >= 180 || b.MaxLat >= 90 || b.MinLat <= -90 {
		b.MinLon, b.MaxLon = -180, 180
		return b
	}
	b.MinLon, b.MaxLon = lon-dLon, lon+dLon
	switch {
	case b.MinLon < -180:
		b.MinLon += 360
		b.Wraps = true
	case b.MaxLon > 180:
		b.MaxLon -= 360
		b.Wraps = true
	}
	return b
}

// LonCondition is the SQL for the longitude test on a column, with parameters {:minLon} and {:maxLon} (see BindLon).
func (b Box) LonCondition(column string) string {
	if b.Wraps {
		return "(" + column + " >= {:minLon} OR " + column + " <= {:maxLon})"
	}
	return column + " BETWEEN {:minLon} AND {:maxLon}"
}

// BindLon adds the longitude parameters to a query's parameters.
func (b Box) BindLon(p dbx.Params) {
	p["minLon"], p["maxLon"] = b.MinLon, b.MaxLon
}

// Contains reports whether a point is inside the box.
func (b Box) Contains(lat, lon float64) bool {
	if lat < b.MinLat || lat > b.MaxLat {
		return false
	}
	if b.Wraps {
		return lon >= b.MinLon || lon <= b.MaxLon
	}
	return lon >= b.MinLon && lon <= b.MaxLon
}
