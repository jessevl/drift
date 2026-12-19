//go:build ignore

// @file build-geodata.go
// @description Builds backend/internal/places/geo.bin.gz (country, region and sea polygons) and admin1.tsv.gz (region key, ASCII name, geonameId) from Natural Earth 1:50m (public domain) and GeoNames admin1CodesASCII (CC BY 4.0).
// Used by: `make geodata` / by hand. Run: `cd backend && go run ../scripts/build-geodata.go` (needs the network once; the app never fetches this data).
//
// Only the standard library: the shapefile and DBF readers below handle just what Natural Earth ships (polygons, character
// and numeric fields). Rings are quantised to 0.01 degrees (about 1 km), simplified with Douglas-Peucker at one unit, and
// stored as delta varints, gzipped. The format is read by places/geodata.go; change both together.
//
// Features: countries (key = ISO 3166-1 alpha-2), admin-1 regions (key = GeoNames "CC.code" when Natural Earth's gn_id
// matches admin1CodesASCII, otherwise "CC.~<adm1_code>") and marine areas (key = name), smallest first so the first hit is the most specific.
package main

import (
	"archive/zip"
	"bytes"
	"compress/gzip"
	"encoding/binary"
	"flag"
	"fmt"
	"io"
	"math"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strings"
)

const unit = 100.0 // quantisation: 1/100 degree

type feature struct {
	key, name string
	raw       [][][2]float64
	rings     [][][2]int32
	area      float64
}

func main() {
	out := flag.String("out", "internal/places", "output directory")
	flag.Parse()
	must := func(err error) {
		if err != nil {
			fmt.Fprintln(os.Stderr, "error:", err)
			os.Exit(1)
		}
	}
	tmp, err := os.MkdirTemp("", "geodata-*")
	must(err)
	defer os.RemoveAll(tmp)

	const ne = "https://naciscdn.org/naturalearth/50m/"
	countries := load(tmp, ne+"cultural/ne_50m_admin_0_countries.zip", must)
	regions := load(tmp, ne+"cultural/ne_50m_admin_1_states_provinces.zip", must)
	seas := load(tmp, ne+"physical/ne_50m_geography_marine_polys.zip", must)

	admin1Raw := get("https://download.geonames.org/export/dump/admin1CodesASCII.txt", must)
	byGeonameID := map[string]string{}
	var admin1Lines []string
	for _, line := range strings.Split(string(admin1Raw), "\n") {
		f := strings.Split(line, "\t")
		if len(f) < 4 {
			continue
		}
		byGeonameID[f[3]] = f[0]
		admin1Lines = append(admin1Lines, f[0]+"\t"+f[2]+"\t"+f[3])
	}
	sort.Strings(admin1Lines)

	var cf, rf, sf []feature
	for _, r := range countries.records {
		cc := r.attr["ISO_A2_EH"]
		if cc == "" || cc == "-99" {
			cc = r.attr["ISO_A2"]
		}
		if len(cc) != 2 || cc == "-9" {
			continue
		}
		cf = append(cf, feature{key: cc, name: r.attr["NAME"], raw: r.rings})
	}
	matched := 0
	for _, r := range regions.records {
		key := byGeonameID[strings.TrimSuffix(r.attr["gn_id"], ".0")]
		if key != "" {
			matched++
		} else {
			cc := r.attr["iso_a2"]
			if len(cc) != 2 || cc == "-9" {
				continue
			}
			key = cc + ".~" + r.attr["adm1_code"]
		}
		rf = append(rf, feature{key: key, name: r.attr["name"], raw: r.rings})
	}
	for _, r := range seas.records {
		name := r.attr["name"]
		if name == "" {
			continue
		}
		sf = append(sf, feature{key: name, name: name, raw: r.rings})
	}

	var buf bytes.Buffer
	buf.WriteString("DGEO1")
	for i, layer := range [][]feature{cf, rf, sf} {
		layer = prepare(layer, i == 2)
		writeLayer(&buf, layer)
		fmt.Printf("layer %d: %d features\n", i, len(layer))
	}
	fmt.Printf("regions matched to GeoNames admin1: %d of %d\n", matched, len(rf))
	write(filepath.Join(*out, "geo.bin.gz"), buf.Bytes(), must)
	write(filepath.Join(*out, "admin1.tsv.gz"), []byte(strings.Join(admin1Lines, "\n")+"\n"), must)
}

func write(path string, data []byte, must func(error)) {
	var z bytes.Buffer
	zw, _ := gzip.NewWriterLevel(&z, gzip.BestCompression)
	zw.Write(data)
	zw.Close()
	must(os.WriteFile(path, z.Bytes(), 0o644))
	fmt.Printf("%s: %d bytes (%d before gzip)\n", path, z.Len(), len(data))
}

// prepare quantises and simplifies, drops specks, and orders by area (smallest first) when sorted is set.
func prepare(in []feature, sorted bool) []feature {
	var out []feature
	for _, f := range in {
		var rings [][][2]int32
		var largest [][2]int32
		var largestArea float64
		area := 0.0
		for _, ring := range f.raw {
			q := simplify(quantise(ring))
			if len(q) < 4 {
				continue
			}
			a := math.Abs(shoelace(q))
			if a > largestArea {
				largest, largestArea = q, a
			}
			if a >= 2 {
				rings = append(rings, q)
				area += a
			}
		}
		if len(rings) == 0 && largest != nil {
			rings, area = [][][2]int32{largest}, largestArea
		}
		if len(rings) == 0 {
			continue
		}
		f.rings, f.area = rings, area
		out = append(out, f)
	}
	if sorted {
		sort.SliceStable(out, func(i, j int) bool { return out[i].area < out[j].area })
	} else {
		sort.SliceStable(out, func(i, j int) bool { return out[i].key < out[j].key })
	}
	return out
}

func quantise(ring [][2]float64) [][2]int32 {
	var out [][2]int32
	for _, p := range ring {
		q := [2]int32{int32(math.Round((p[0] + 180) * unit)), int32(math.Round((p[1] + 90) * unit))}
		if len(out) == 0 || out[len(out)-1] != q {
			out = append(out, q)
		}
	}
	return out
}

func shoelace(r [][2]int32) float64 {
	s := 0.0
	for i := range r {
		j := (i + 1) % len(r)
		s += float64(r[i][0])*float64(r[j][1]) - float64(r[j][0])*float64(r[i][1])
	}
	return s / 2
}

// simplify runs Douglas-Peucker on a closed ring by splitting at the point farthest from the first.
func simplify(r [][2]int32) [][2]int32 {
	if len(r) > 1 && r[0] == r[len(r)-1] {
		r = r[:len(r)-1]
	}
	if len(r) < 4 {
		return nil
	}
	far, best := 0, -1.0
	for i, p := range r {
		if d := dist2(p, r[0]); d > best {
			far, best = i, d
		}
	}
	a := dp(r[:far+1])
	b := dp(append(append([][2]int32{}, r[far:]...), r[0]))
	out := append(a, b[1:len(b)-1]...)
	return append(out, out[0])
}

func dist2(a, b [2]int32) float64 {
	dx, dy := float64(a[0]-b[0]), float64(a[1]-b[1])
	return dx*dx + dy*dy
}

func dp(pts [][2]int32) [][2]int32 {
	if len(pts) < 3 {
		return append([][2]int32{}, pts...)
	}
	a, b := pts[0], pts[len(pts)-1]
	idx, best := 0, -1.0
	for i := 1; i < len(pts)-1; i++ {
		if d := segDist(pts[i], a, b); d > best {
			idx, best = i, d
		}
	}
	if best <= 1.0 {
		return [][2]int32{a, b}
	}
	l, r := dp(pts[:idx+1]), dp(pts[idx:])
	return append(l, r[1:]...)
}

func segDist(p, a, b [2]int32) float64 {
	dx, dy := float64(b[0]-a[0]), float64(b[1]-a[1])
	l2 := dx*dx + dy*dy
	if l2 == 0 {
		return math.Sqrt(dist2(p, a))
	}
	t := math.Max(0, math.Min(1, (float64(p[0]-a[0])*dx+float64(p[1]-a[1])*dy)/l2))
	return math.Hypot(float64(p[0]-a[0])-t*dx, float64(p[1]-a[1])-t*dy)
}

func writeLayer(w *bytes.Buffer, layer []feature) {
	uv := func(v uint64) { var b [10]byte; w.Write(b[:binary.PutUvarint(b[:], v)]) }
	sv := func(v int64) { var b [10]byte; w.Write(b[:binary.PutVarint(b[:], v)]) }
	str := func(s string) { uv(uint64(len(s))); w.WriteString(s) }
	uv(uint64(len(layer)))
	for _, f := range layer {
		str(f.key)
		str(f.name)
		uv(uint64(len(f.rings)))
		for _, r := range f.rings {
			uv(uint64(len(r)))
			var px, py int32
			for i, p := range r {
				if i == 0 {
					sv(int64(p[0]))
					sv(int64(p[1]))
				} else {
					sv(int64(p[0] - px))
					sv(int64(p[1] - py))
				}
				px, py = p[0], p[1]
			}
		}
	}
}

// --- download, shapefile and DBF ---

type record struct {
	attr  map[string]string
	rings [][][2]float64
}

type shapes struct{ records []record }

func get(url string, must func(error)) []byte {
	resp, err := http.Get(url)
	must(err)
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		must(fmt.Errorf("%s: %s", url, resp.Status))
	}
	b, err := io.ReadAll(resp.Body)
	must(err)
	return b
}

func load(dir, url string, must func(error)) shapes {
	data := get(url, must)
	zr, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	must(err)
	var shp, dbf []byte
	for _, f := range zr.File {
		rc, err := f.Open()
		must(err)
		b, err := io.ReadAll(rc)
		rc.Close()
		must(err)
		switch strings.ToLower(filepath.Ext(f.Name)) {
		case ".shp":
			shp = b
		case ".dbf":
			dbf = b
		}
	}
	attrs := readDBF(dbf)
	rings := readSHP(shp)
	if len(attrs) != len(rings) {
		must(fmt.Errorf("%s: %d attribute rows, %d shapes", url, len(attrs), len(rings)))
	}
	var s shapes
	for i := range attrs {
		s.records = append(s.records, record{attr: attrs[i], rings: rings[i]})
	}
	return s
}

func readDBF(d []byte) []map[string]string {
	n := int(binary.LittleEndian.Uint32(d[4:8]))
	hl := int(binary.LittleEndian.Uint16(d[8:10]))
	rl := int(binary.LittleEndian.Uint16(d[10:12]))
	type field struct {
		name string
		off  int
		len  int
	}
	var fields []field
	off := 1
	for i := 32; i < hl-1 && d[i] != 0x0D; i += 32 {
		name := string(bytes.TrimRight(d[i:i+11], "\x00"))
		l := int(d[i+16])
		fields = append(fields, field{name, off, l})
		off += l
	}
	out := make([]map[string]string, n)
	for r := 0; r < n; r++ {
		rec := d[hl+r*rl : hl+(r+1)*rl]
		m := map[string]string{}
		for _, f := range fields {
			m[f.name] = strings.TrimSpace(strings.TrimRight(string(rec[f.off:f.off+f.len]), "\x00"))
		}
		out[r] = m
	}
	return out
}

func readSHP(d []byte) [][][][2]float64 {
	var out [][][][2]float64
	pos := 100
	for pos+8 <= len(d) {
		clen := int(binary.BigEndian.Uint32(d[pos+4:pos+8])) * 2
		rec := d[pos+8 : pos+8+clen]
		pos += 8 + clen
		typ := binary.LittleEndian.Uint32(rec[0:4])
		if typ == 0 {
			out = append(out, nil)
			continue
		}
		if typ != 5 && typ != 15 && typ != 25 {
			panic(fmt.Sprintf("shape type %d is not a polygon", typ))
		}
		nParts := int(binary.LittleEndian.Uint32(rec[36:40]))
		nPts := int(binary.LittleEndian.Uint32(rec[40:44]))
		parts := make([]int, nParts+1)
		for i := 0; i < nParts; i++ {
			parts[i] = int(binary.LittleEndian.Uint32(rec[44+4*i:]))
		}
		parts[nParts] = nPts
		base := 44 + 4*nParts
		var rings [][][2]float64
		for i := 0; i < nParts; i++ {
			var ring [][2]float64
			for p := parts[i]; p < parts[i+1]; p++ {
				x := math.Float64frombits(binary.LittleEndian.Uint64(rec[base+16*p:]))
				y := math.Float64frombits(binary.LittleEndian.Uint64(rec[base+16*p+8:]))
				ring = append(ring, [2]float64{x, y})
			}
			rings = append(rings, ring)
		}
		out = append(out, rings)
	}
	return out
}
