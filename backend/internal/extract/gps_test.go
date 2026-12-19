// @file gps_test.go
// @description GPS extraction: signs for all four hemispheres, both byte orders, other containers, malformed values, MP4 location atoms, and the stored columns and the place ref (ids, not a label).
package extract_test

import (
	"bytes"
	"encoding/binary"
	"math"
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/extract"
)

type dms [3][2]uint32 // numerator, denominator for degrees, minutes, seconds

// gpsJPEG builds the head of a JPEG whose IFD0 points at a GPS IFD. Empty refs leave the tag out.
func gpsJPEG(order binary.ByteOrder, latRef string, lat dms, lonRef string, lon dms) []byte {
	var tiff bytes.Buffer
	if order == binary.BigEndian {
		tiff.WriteString("MM\x00\x2a")
	} else {
		tiff.WriteString("II\x2a\x00")
	}
	put32 := func(v uint32) { _ = binary.Write(&tiff, order, v) }
	put16 := func(v uint16) { _ = binary.Write(&tiff, order, v) }
	put32(8)
	put16(1) // IFD0: one entry, the GPS pointer
	put16(0x8825)
	put16(4)
	put32(1)
	put32(8 + 2 + 12 + 4) // GPS IFD right after IFD0
	put32(0)

	type entry struct {
		tag, typ uint16
		count    uint32
		inline   [4]byte
		extra    []byte
	}
	var entries []entry
	ref := func(tag uint16, s string) {
		if s == "" {
			return
		}
		e := entry{tag: tag, typ: 2, count: uint32(len(s) + 1)}
		copy(e.inline[:], s)
		entries = append(entries, e)
	}
	rationals := func(tag uint16, v dms) {
		var b bytes.Buffer
		for _, r := range v {
			_ = binary.Write(&b, order, r[0])
			_ = binary.Write(&b, order, r[1])
		}
		entries = append(entries, entry{tag: tag, typ: 5, count: 3, extra: b.Bytes()})
	}
	ref(1, latRef)
	if lat != (dms{}) {
		rationals(2, lat)
	}
	ref(3, lonRef)
	if lon != (dms{}) {
		rationals(4, lon)
	}
	put16(uint16(len(entries)))
	dataAt := uint32(tiff.Len() + len(entries)*12 + 4)
	var extra bytes.Buffer
	for _, e := range entries {
		put16(e.tag)
		put16(e.typ)
		put32(e.count)
		if e.extra != nil {
			put32(dataAt + uint32(extra.Len()))
			extra.Write(e.extra)
		} else {
			tiff.Write(e.inline[:])
		}
	}
	put32(0)
	tiff.Write(extra.Bytes())

	app1 := append([]byte("Exif\x00\x00"), tiff.Bytes()...)
	var out bytes.Buffer
	out.Write([]byte{0xFF, 0xD8, 0xFF, 0xE1})
	_ = binary.Write(&out, binary.BigEndian, uint16(len(app1)+2))
	out.Write(app1)
	out.Write([]byte{0xFF, 0xD9})
	return out.Bytes()
}

var (
	lisbonLat = dms{{38, 1}, {43, 1}, {2000, 100}} // 38 43' 20" = 38.72222
	lisbonLon = dms{{9, 1}, {8, 1}, {2100, 100}}   // 9 8' 21"   = 9.13917
)

func near(a, b float64) bool { return math.Abs(a-b) < 1e-4 }

func TestImageGPSSignsAndByteOrders(t *testing.T) {
	cases := []struct {
		name           string
		order          binary.ByteOrder
		latRef, lonRef string
		wantLat        float64
		wantLon        float64
	}{
		{"north east big endian", binary.BigEndian, "N", "E", 38.72222, 9.13917},
		{"north west little endian", binary.LittleEndian, "N", "W", 38.72222, -9.13917},
		{"south east", binary.BigEndian, "S", "E", -38.72222, 9.13917},
		{"south west little endian", binary.LittleEndian, "S", "W", -38.72222, -9.13917},
	}
	for _, c := range cases {
		p, ok := extract.ImagePosition(gpsJPEG(c.order, c.latRef, lisbonLat, c.lonRef, lisbonLon))
		if !ok || !near(p.Lat, c.wantLat) || !near(p.Lon, c.wantLon) {
			t.Errorf("%s: got %+v ok=%v", c.name, p, ok)
		}
	}
}

func TestImageGPSInOtherContainers(t *testing.T) {
	jpeg := gpsJPEG(binary.BigEndian, "N", lisbonLat, "W", lisbonLon)
	wrapped := append([]byte("\x00\x00\x00\x18ftypheic\x00\x00\x00\x00heicmif1\x00\x00\x00\x06Exif\x00\x00"), jpeg[12:]...)
	if p, ok := extract.ImagePosition(wrapped); !ok || !near(p.Lon, -9.13917) {
		t.Errorf("TIFF inside a container: %+v %v", p, ok)
	}
}

func TestImageGPSRejectsMalformedAndMissing(t *testing.T) {
	zero := dms{{0, 1}, {0, 1}, {0, 1}}
	bad := map[string][]byte{
		"no gps at all":      exifJPEG("2021:07:14 09:30:00", ""),
		"null island":        gpsJPEG(binary.BigEndian, "N", zero, "E", zero),
		"zero denominator":   gpsJPEG(binary.BigEndian, "N", dms{{38, 0}, {43, 1}, {20, 1}}, "E", lisbonLon),
		"latitude over 90":   gpsJPEG(binary.BigEndian, "N", dms{{95, 1}, {0, 1}, {1, 1}}, "E", lisbonLon),
		"longitude over 180": gpsJPEG(binary.BigEndian, "N", lisbonLat, "E", dms{{181, 1}, {0, 1}, {1, 1}}),
		"minutes of 60":      gpsJPEG(binary.BigEndian, "N", dms{{38, 1}, {60, 1}, {0, 1}}, "E", lisbonLon),
		"unknown hemisphere": gpsJPEG(binary.BigEndian, "X", lisbonLat, "E", lisbonLon),
		"longitude missing":  gpsJPEG(binary.BigEndian, "N", lisbonLat, "", dms{}),
		"truncated":          gpsJPEG(binary.BigEndian, "N", lisbonLat, "E", lisbonLon)[:60],
		"not an image":       []byte("hello"),
		"empty":              nil,
	}
	for name, head := range bad {
		if p, ok := extract.ImagePosition(head); ok {
			t.Errorf("%s: accepted %+v", name, p)
		}
	}
}

func mp4With(moovPayload []byte) []byte {
	box := func(kind string, payload []byte) []byte {
		out := make([]byte, 8, 8+len(payload))
		binary.BigEndian.PutUint32(out, uint32(8+len(payload)))
		copy(out[4:], kind)
		return append(out, payload...)
	}
	file := append(box("ftyp", []byte("isom\x00\x00\x00\x00")), box("mdat", make([]byte, 4096))...)
	return append(file, box("moov", moovPayload)...)
}

func TestVideoGPS(t *testing.T) {
	xyz := func(s string) []byte {
		atom := make([]byte, 0, 4+len(s))
		atom = binary.BigEndian.AppendUint16(atom, uint16(len(s)))
		atom = append(atom, 0x15, 0xC7)
		atom = append(atom, s...)
		out := make([]byte, 8)
		binary.BigEndian.PutUint32(out, uint32(8+len(atom)))
		copy(out[4:], "\xa9xyz")
		return append(out, atom...)
	}
	p, ok := extract.VideoPosition(bytes.NewReader(mp4With(xyz("+38.7223-009.1393/"))))
	if !ok || !near(p.Lat, 38.7223) || !near(p.Lon, -9.1393) {
		t.Errorf("(c)xyz: %+v %v", p, ok)
	}
	p, ok = extract.VideoPosition(bytes.NewReader(mp4With(xyz("-33.8688+151.2093+012.500/"))))
	if !ok || !near(p.Lat, -33.8688) || !near(p.Lon, 151.2093) {
		t.Errorf("with altitude: %+v %v", p, ok)
	}
	apple := append([]byte("....keys....mdtacom.apple.quicktime.location.ISO6709....ilst..."), "+48.8566+002.3522+035.000/"...)
	if p, ok := extract.VideoPosition(bytes.NewReader(mp4With(apple))); !ok || !near(p.Lat, 48.8566) {
		t.Errorf("quicktime key: %+v %v", p, ok)
	}
	for name, file := range map[string][]byte{
		"null island":  mp4With(xyz("+00.0000+000.0000/")),
		"out of range": mp4With(xyz("+95.0000+000.5000/")),
		"no location":  mp4With([]byte("nothing")),
		"garbage":      []byte("garbage"),
	} {
		if p, ok := extract.VideoPosition(bytes.NewReader(file)); ok {
			t.Errorf("%s: accepted %+v", name, p)
		}
	}
}

func TestExtractionStoresPositionAndPlace(t *testing.T) {
	w := newWorld(t)
	item, b := w.file("lisbon.jpg", gpsJPEG(binary.BigEndian, "N", lisbonLat, "W", lisbonLon), "image/jpeg")
	w.run(b)
	var lat, lon float64
	if err := w.app.DB().NewQuery("SELECT lat, lon FROM items WHERE id = {:i}").Bind(dbx.Params{"i": item.Id}).Row(&lat, &lon); err != nil {
		t.Fatal(err)
	}
	if !near(lat, 38.72222) || !near(lon, -9.13917) {
		t.Errorf("stored %v, %v", lat, lon)
	}
	if meta := w.fields(item.Id).Meta; !strings.Contains(meta, `"geonameId":2267057`) || !strings.Contains(meta, `"level":"city"`) || !strings.Contains(meta, `"cc":"PT"`) {
		t.Errorf("meta = %s", meta)
	}

	// The middle of the Atlantic: coordinates, and the sea for a name.
	sea, sb := w.file("sea.jpg", gpsJPEG(binary.BigEndian, "N", dms{{30, 1}, {0, 1}, {1, 1}}, "W", dms{{40, 1}, {0, 1}, {1, 1}}), "image/jpeg")
	w.run(sb)
	if err := w.app.DB().NewQuery("SELECT lat, lon FROM items WHERE id = {:i}").Bind(dbx.Params{"i": sea.Id}).Row(&lat, &lon); err != nil || lat == 0 {
		t.Errorf("sea position not stored: %v %v (%v)", lat, lon, err)
	}
	if meta := w.fields(sea.Id).Meta; !strings.Contains(meta, `"level":"sea"`) || !strings.Contains(meta, "Atlantic") {
		t.Errorf("the ocean has no name: %s", meta)
	}

	// A photo without GPS keeps (0, 0) and no place.
	plain, pb := w.file("plain.jpg", exifJPEG("2020:02:29 12:00:00", ""), "image/jpeg")
	w.run(pb)
	if err := w.app.DB().NewQuery("SELECT lat, lon FROM items WHERE id = {:i}").Bind(dbx.Params{"i": plain.Id}).Row(&lat, &lon); err != nil || lat != 0 || lon != 0 {
		t.Errorf("plain photo has %v, %v", lat, lon)
	}
}

// A re-read replaces meta.place as a whole: json_patch alone would merge the new object into the old one and leave stale keys.
func TestReextractionReplacesThePlaceObject(t *testing.T) {
	w := newWorld(t)
	item, b := w.file("lisbon.jpg", gpsJPEG(binary.BigEndian, "N", lisbonLat, "W", lisbonLon), "image/jpeg")
	w.run(b)
	if _, err := w.app.DB().NewQuery(`UPDATE items SET meta = json_set(meta, '$.place.distKm', 40, '$.place.sea', 'Old Sea') WHERE id = {:i}`).Bind(dbx.Params{"i": item.Id}).Execute(); err != nil {
		t.Fatal(err)
	}
	w.run(b)
	if meta := w.fields(item.Id).Meta; strings.Contains(meta, "distKm") || strings.Contains(meta, "Old Sea") {
		t.Errorf("stale keys survived: %s", meta)
	}
}

// A position the user set by hand outlives a re-read of the file, which says something else (or nothing).
func TestReextractionKeepsAManualPosition(t *testing.T) {
	w := newWorld(t)
	item, b := w.file("trip.jpg", gpsJPEG(binary.BigEndian, "N", lisbonLat, "W", lisbonLon), "image/jpeg")
	w.run(b)
	if _, err := w.app.DB().NewQuery(`UPDATE items SET lat = 41.15, lon = -8.61, meta = json_set(meta, '$.geoSource', 'manual', '$.place.cc', 'PT', '$.place.geonameId', 2735943) WHERE id = {:i}`).
		Bind(dbx.Params{"i": item.Id}).Execute(); err != nil {
		t.Fatal(err)
	}
	w.run(b)
	var lat, lon float64
	if err := w.app.DB().NewQuery("SELECT lat, lon FROM items WHERE id = {:i}").Bind(dbx.Params{"i": item.Id}).Row(&lat, &lon); err != nil {
		t.Fatal(err)
	}
	if lat != 41.15 || lon != -8.61 {
		t.Errorf("the manual position was replaced by %v, %v", lat, lon)
	}
	if meta := w.fields(item.Id).Meta; !strings.Contains(meta, `"geoSource":"manual"`) || !strings.Contains(meta, "2735943") {
		t.Errorf("the manual place was replaced: %s", meta)
	}
}
