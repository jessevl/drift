// @file heif_test.go
// @description The HEIF parser on the encoder-made fixtures in ../testdata/heic (grid, crop, rotation, colour, light
// level, sequences) and on containers built here box by box for what encoders rarely write (idat, 32-bit item ids,
// ISO 21496-1 tone-map items, sequences without a still image, broken tables).
package heif

import (
	"bytes"
	"encoding/binary"
	"errors"
	"image"
	"os"
	"path/filepath"
	"testing"
)

func fixture(t *testing.T, name string) []byte {
	t.Helper()
	data, err := os.ReadFile(filepath.Join("..", "testdata", "heic", name))
	if err != nil {
		t.Fatal(err)
	}
	return data
}

func parse(t *testing.T, data []byte) *Image {
	t.Helper()
	img, err := Parse(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		t.Fatalf("parse: %v", err)
	}
	return img
}

func TestGridPhoto(t *testing.T) {
	img := parse(t, fixture(t, "grid.heic"))
	if img.Codec != "hvc1" || img.Width != 128 || img.Height != 96 || img.Columns != 2 || img.Rows != 2 || len(img.Tiles) != 4 {
		t.Fatalf("grid %+v", img)
	}
	if img.TileWidth != 64 || img.TileHeight != 64 || img.Crop != nil {
		t.Errorf("tiles %dx%d crop %v", img.TileWidth, img.TileHeight, img.Crop)
	}
	for i, tile := range img.Tiles {
		if tile.Size() == 0 || len(tile.Extents) == 0 {
			t.Errorf("tile %d has no data", i)
		}
	}
	nals, size, err := HEVCConfig(img.Config)
	if err != nil || size != 4 || len(nals) < 3 {
		t.Errorf("hvcC: %d NAL units, length size %d, %v", len(nals), size, err)
	}
}

func TestCropRotationAndColour(t *testing.T) {
	portrait := parse(t, fixture(t, "portrait.heic"))
	if portrait.Rotation != 3 || portrait.Mirror != -1 {
		t.Errorf("portrait rotation %d mirror %d, want 3 and -1", portrait.Rotation, portrait.Mirror)
	}
	if portrait.Crop == nil || *portrait.Crop != image.Rect(0, 0, 64, 48) {
		t.Errorf("portrait crop %v, want the 64x48 clean aperture of the 64x64 coded image", portrait.Crop)
	}
	oriented := parse(t, fixture(t, "oriented.avif"))
	if oriented.Codec != "av01" || oriented.Rotation != 1 || oriented.Mirror != 1 || oriented.Crop == nil || *oriented.Crop != image.Rect(2, 2, 62, 46) {
		t.Errorf("oriented.avif: codec %s rotation %d mirror %d crop %v", oriented.Codec, oriented.Rotation, oriented.Mirror, oriented.Crop)
	}
	pq := parse(t, fixture(t, "pq.heic"))
	if c := pq.Colour; !c.NCLX || c.Primaries != 9 || c.Transfer != 16 || c.Matrix != 9 || !c.FullRange {
		t.Errorf("pq colour %+v", c)
	}
	if pq.BitDepth != 10 || pq.Light.MaxCLL != 1000 {
		t.Errorf("pq depth %d light %+v", pq.BitDepth, pq.Light)
	}
	p3 := parse(t, fixture(t, "p3.heic"))
	if len(p3.Colour.ICC) < 128 || string(p3.Colour.ICC[36:40]) != "acsp" {
		t.Errorf("p3 ICC profile of %d bytes", len(p3.Colour.ICC))
	}
}

func TestSequenceWithoutStillImageUsesItsFirstFrame(t *testing.T) {
	data := fixture(t, "sequence.heic")
	// Rename the still image's meta box: what is left is a plain .heics, a movie of HEVC frames.
	at := bytes.Index(data, []byte("meta"))
	copy(data[at:], "free")
	img := parse(t, data)
	if img.Codec != "hvc1" || len(img.Tiles) != 1 || img.Config == nil {
		t.Fatalf("sequence %+v", img)
	}
	if img.DisplayWidth != 64 || img.DisplayHeight != 48 {
		t.Errorf("display size %dx%d, want the track's 64x48", img.DisplayWidth, img.DisplayHeight)
	}
	if e := img.Tiles[0].Extents[0]; e.Offset <= 0 || e.Offset+e.Length > int64(len(data)) {
		t.Errorf("first sample at %d+%d", e.Offset, e.Length)
	}
}

func TestDamagedFilesAreUnsupported(t *testing.T) {
	data := fixture(t, "grid.heic")
	for name, b := range map[string][]byte{
		"empty":       {},
		"header only": data[:40],
		"no meta":     []byte("\x00\x00\x00\x10ftypheic\x00\x00\x00\x00"),
		"half":        data[:len(data)/2],
		"not heif":    []byte("\xff\xd8\xff\xe0 a JPEG, not a HEIF"),
	} {
		if _, err := Parse(bytes.NewReader(b), int64(len(b))); !errors.Is(err, ErrUnsupported) {
			t.Errorf("%s: err = %v, want ErrUnsupported", name, err)
		}
	}
}

// --- containers built box by box ---

func boxOf(typ string, parts ...[]byte) []byte {
	body := bytes.Join(parts, nil)
	out := binary.BigEndian.AppendUint32(nil, uint32(8+len(body)))
	return append(append(out, typ...), body...)
}

func full(version byte, flags uint32) []byte {
	return binary.BigEndian.AppendUint32(nil, uint32(version)<<24|flags)
}

func u16(v ...uint16) []byte {
	var out []byte
	for _, x := range v {
		out = binary.BigEndian.AppendUint16(out, x)
	}
	return out
}

func u32(v ...uint32) []byte {
	var out []byte
	for _, x := range v {
		out = binary.BigEndian.AppendUint32(out, x)
	}
	return out
}

func infe(id uint32, typ string) []byte {
	return boxOf("infe", full(3, 0), u32(id), u16(0), []byte(typ), []byte{0})
}

func ispe(w, h uint32) []byte { return boxOf("ispe", full(0, 0), u32(w, h)) }

// minimalHvcC is an hvcC with one (fake) parameter set: enough for the parser, not for a decoder.
func minimalHvcC() []byte {
	head := make([]byte, 22)
	head[21] = 3 // 4-byte NAL lengths
	return boxOf("hvcC", head, []byte{1, 0x20}, u16(1, 3), []byte{0x40, 0x01, 0x0c})
}

// container builds a HEIF whose primary item is pitm, with the given items, iloc payload and property tables.
func container(pitm uint32, items [][]byte, iloc, iref, ipco, ipma, idat []byte) []byte {
	parts := [][]byte{full(0, 0),
		boxOf("hdlr", full(0, 0), u32(0), []byte("pict"), make([]byte, 13)),
		boxOf("pitm", full(1, 0), u32(pitm)),
		boxOf("iinf", full(1, 0), u32(uint32(len(items))), bytes.Join(items, nil)),
		iloc, iref,
		boxOf("iprp", boxOf("ipco", ipco), ipma),
	}
	if idat != nil {
		parts = append(parts, boxOf("idat", idat))
	}
	return append(boxOf("ftyp", []byte("heic"), u32(0), []byte("mif1heic")), boxOf("meta", parts...)...)
}

func TestIdatItemsAnd32BitIDs(t *testing.T) {
	// One hvc1 item (id 70000) whose two-extent data lives in idat, version 2 iloc with 32-bit ids.
	idat := []byte("0123456789")
	iloc := boxOf("iloc", full(2, 0), u16(0x4400), u32(1), u32(70000), u16(1), u16(0), u16(2), u32(0, 4), u32(6, 4))
	ipco := bytes.Join([][]byte{ispe(16, 8), minimalHvcC(), boxOf("irot", []byte{2}), boxOf("imir", []byte{0})}, nil)
	ipma := boxOf("ipma", full(1, 0), u32(1), u32(70000), []byte{4, 0x81, 0x82, 3, 4})
	img := parse(t, container(70000, [][]byte{infe(70000, "hvc1")}, iloc, nil, ipco, ipma, idat))
	if got := string(img.Tiles[0].Inline); got != "01236789" {
		t.Errorf("idat data %q", got)
	}
	if img.Width != 16 || img.Height != 8 || img.Rotation != 2 || img.Mirror != 0 {
		t.Errorf("image %dx%d rotation %d mirror %d", img.Width, img.Height, img.Rotation, img.Mirror)
	}
}

func TestToneMapItemShowsItsSDRBase(t *testing.T) {
	// ISO 21496-1: the primary item is a tmap derived from the base (1) and the gain map (2).
	iloc := boxOf("iloc", full(1, 0), u16(0x4400), u16(3),
		u16(1), u16(0), u16(0), u16(1), u32(0, 4),
		u16(2), u16(0), u16(0), u16(1), u32(4, 4),
		u16(3), u16(1), u16(0), u16(1), u32(0, 2))
	iref := boxOf("iref", full(0, 0), boxOf("dimg", u16(3, 2, 1, 2)))
	ipco := bytes.Join([][]byte{ispe(32, 24), minimalHvcC(), ispe(16, 12)}, nil)
	ipma := boxOf("ipma", full(0, 0), u32(3), u16(1), []byte{2, 1, 2}, u16(2), []byte{2, 3, 2}, u16(3), []byte{1, 1})
	data := container(3, [][]byte{infe(1, "hvc1"), infe(2, "hvc1"), infe(3, "tmap")}, iloc, iref, ipco, ipma, []byte{0, 0})
	data = append(data, boxOf("mdat", []byte("basegain"))...)
	img := parse(t, data)
	if img.Width != 32 || img.Height != 24 {
		t.Fatalf("size %dx%d, want the 32x24 base image", img.Width, img.Height)
	}
	if e := img.Tiles[0].Extents[0]; e != (Extent{Offset: 0, Length: 4}) {
		t.Errorf("base extent %+v, want item 1's", e)
	}
}

func TestBrokenTablesAreUnsupported(t *testing.T) {
	ipco := bytes.Join([][]byte{ispe(16, 8), minimalHvcC()}, nil)
	ipma := boxOf("ipma", full(0, 0), u32(1), u16(1), []byte{2, 1, 2})
	cases := map[string][]byte{
		"extent past the end": container(1, [][]byte{infe(1, "hvc1")},
			boxOf("iloc", full(0, 0), u16(0x4400), u16(1), u16(1), u16(0), u16(1), u32(1<<30, 100)), nil, ipco, ipma, nil),
		"no location": container(1, [][]byte{infe(1, "hvc1")}, nil, nil, ipco, ipma, nil),
		"grid without tiles": container(1, [][]byte{infe(1, "grid")},
			boxOf("iloc", full(1, 0), u16(0x4400), u16(1), u16(1), u16(1), u16(0), u16(1), u32(0, 8)), nil, ipco, ipma,
			[]byte{0, 0, 1, 1, 0, 32, 0, 16}),
		"unknown primary": container(9, [][]byte{infe(1, "hvc1")}, nil, nil, ipco, ipma, nil),
		"mime primary":    container(1, [][]byte{infe(1, "mime")}, nil, nil, ipco, ipma, nil),
	}
	for name, data := range cases {
		if _, err := Parse(bytes.NewReader(data), int64(len(data))); !errors.Is(err, ErrUnsupported) {
			t.Errorf("%s: err = %v, want ErrUnsupported", name, err)
		}
	}
}

func TestCleanApertureRounding(t *testing.T) {
	clap := func(w, h uint32, ho, vo int32) []byte {
		return u32(w, 1, h, 1, uint32(ho), 1, uint32(vo), 1)
	}
	if r := parseClap(clap(60, 44, 0, 0), 64, 48); r == nil || *r != image.Rect(2, 2, 62, 46) {
		t.Errorf("centred crop %v", r)
	}
	if r := parseClap(clap(32, 32, -16, -8), 64, 48); r == nil || *r != image.Rect(0, 0, 32, 32) {
		t.Errorf("offset crop %v", r)
	}
	if r := clampCrop(parseClap(clap(64, 48, 0, 0), 64, 48), 64, 48); r != nil {
		t.Errorf("a crop of the whole picture should be dropped, got %v", r)
	}
	if r := parseClap(u32(1, 0, 1, 1, 0, 1, 0, 1), 64, 48); r != nil {
		t.Errorf("a zero denominator should be ignored, got %v", r)
	}
}
