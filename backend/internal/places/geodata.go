// @file geodata.go
// @description Tier 1 borders: Natural Earth 1:50m country, admin-1 region and marine-area polygons (public domain, geo.bin.gz, about 260 KB) with a point-in-polygon lookup, and the GeoNames admin1CodesASCII names (admin1.tsv.gz).
// Used by: geocode.go, labels.go.
//
// The file is made by scripts/build-geodata.go (format in its header): rings quantised to 0.01 degrees, delta varints,
// features smallest first for seas so the first hit is the most specific. A point is inside a feature when an odd number
// of its rings enclose it (outer rings and holes alike).
package places

import (
	"bufio"
	"bytes"
	"compress/gzip"
	_ "embed"
	"encoding/binary"
	"io"
	"strconv"
	"strings"
)

//go:embed geo.bin.gz
var geoGz []byte

//go:embed admin1.tsv.gz
var admin1Gz []byte

const geoUnit = 100.0 // must match scripts/build-geodata.go

type ring struct {
	minX, minY, maxX, maxY int32
	pts                    [][2]int32
}

type polygon struct {
	key, name              string
	minX, minY, maxX, maxY int32
	rings                  []ring
}

type layer []polygon

type geoData struct {
	countries, regions, seas layer
	// admin1 maps a region key ("PT.14") to its ASCII name and geonameId; regions without a GeoNames code use the polygon's name.
	admin1Name map[string]string
	admin1ID   map[string]int
}

var geoLazy = newLazy(buildGeo)

func geo() *geoData { return geoLazy.get() }

func buildGeo() *geoData {
	{
		g := &geoData{admin1Name: map[string]string{}, admin1ID: map[string]int{}}
		if zr, err := gzip.NewReader(bytes.NewReader(geoGz)); err == nil {
			if data, err := io.ReadAll(zr); err == nil && len(data) > 5 && string(data[:5]) == "DGEO1" {
				r := bytes.NewReader(data[5:])
				g.countries, g.regions, g.seas = readLayer(r), readLayer(r), readLayer(r)
			}
		}
		if zr, err := gzip.NewReader(bytes.NewReader(admin1Gz)); err == nil {
			sc := bufio.NewScanner(zr)
			for sc.Scan() {
				f := strings.Split(sc.Text(), "\t")
				if len(f) >= 3 {
					g.admin1Name[f[0]] = f[1]
					g.admin1ID[f[0]], _ = strconv.Atoi(f[2])
				}
			}
		}
		for _, p := range g.regions { // regions without a GeoNames code ("XX.~...") keep Natural Earth's name
			if _, ok := g.admin1Name[p.key]; !ok {
				g.admin1Name[p.key] = p.name
			}
		}
		return g
	}
}

func readLayer(r *bytes.Reader) layer {
	n, _ := binary.ReadUvarint(r)
	str := func() string {
		l, _ := binary.ReadUvarint(r)
		b := make([]byte, l)
		_, _ = io.ReadFull(r, b)
		return string(b)
	}
	out := make(layer, 0, n)
	for i := uint64(0); i < n; i++ {
		p := polygon{key: str(), name: str(), minX: 1 << 30, minY: 1 << 30, maxX: -1, maxY: -1}
		nr, _ := binary.ReadUvarint(r)
		for j := uint64(0); j < nr; j++ {
			np, _ := binary.ReadUvarint(r)
			rg := ring{minX: 1 << 30, minY: 1 << 30, maxX: -1, maxY: -1, pts: make([][2]int32, np)}
			var x, y int64
			for k := uint64(0); k < np; k++ {
				dx, _ := binary.ReadVarint(r)
				dy, _ := binary.ReadVarint(r)
				x, y = x+dx, y+dy
				pt := [2]int32{int32(x), int32(y)}
				rg.pts[k] = pt
				rg.minX, rg.maxX = min(rg.minX, pt[0]), max(rg.maxX, pt[0])
				rg.minY, rg.maxY = min(rg.minY, pt[1]), max(rg.maxY, pt[1])
			}
			p.minX, p.maxX = min(p.minX, rg.minX), max(p.maxX, rg.maxX)
			p.minY, p.maxY = min(p.minY, rg.minY), max(p.maxY, rg.maxY)
			p.rings = append(p.rings, rg)
		}
		out = append(out, p)
	}
	return out
}

// find returns the first feature of the layer that contains the coordinate.
func (l layer) find(lat, lon float64) (polygon, bool) {
	x, y := (lon+180)*geoUnit, (lat+90)*geoUnit
	for _, p := range l {
		if x < float64(p.minX) || x > float64(p.maxX) || y < float64(p.minY) || y > float64(p.maxY) {
			continue
		}
		inside := false
		for _, rg := range p.rings {
			if x >= float64(rg.minX) && x <= float64(rg.maxX) && y >= float64(rg.minY) && y <= float64(rg.maxY) && inRing(rg.pts, x, y) {
				inside = !inside
			}
		}
		if inside {
			return p, true
		}
	}
	return polygon{}, false
}

// inRing is the even-odd ray test.
func inRing(pts [][2]int32, x, y float64) bool {
	in := false
	for i, j := 0, len(pts)-1; i < len(pts); j, i = i, i+1 {
		xi, yi, xj, yj := float64(pts[i][0]), float64(pts[i][1]), float64(pts[j][0]), float64(pts[j][1])
		if (yi > y) != (yj > y) && x < (xj-xi)*(y-yi)/(yj-yi)+xi {
			in = !in
		}
	}
	return in
}
