// @file heic_hdr_test.go
// @description Golden tests of the HEIF/AVIF path and colour management on the fixtures in testdata/heic (built by
// generate.sh): HDR10 and HLG tone mapping, Display P3 in HEIC and in an Ultra HDR-style JPEG, a tiled grid, AVIF crop,
// rotation and mirroring, a sequence without a still image, the size limit and the fallback counter. Each decode is
// compared with testdata/heic/golden/<name>.png within 2/255 per channel (`go test -run Golden -update` rewrites them
// after a deliberate change), and patch colours are checked against independent references: littleCMS for Display P3,
// the BT.2390 values for HDR greys.
package thumbs

import (
	"bytes"
	"errors"
	"flag"
	"image"
	"image/color"
	"image/png"
	"os"
	"path/filepath"
	"testing"
)

var updateGolden = flag.Bool("update", false, "rewrite the golden images in testdata/heic/golden")

var goldenFixtures = []struct{ name, mime string }{
	{"pq.heic", "image/heic"}, {"pq.avif", "image/avif"}, {"hlg.heic", "image/heic"}, {"p3.heic", "image/heic"},
	{"p3.jpg", "image/jpeg"}, {"grid.heic", "image/heic"}, {"oriented.avif", "image/avif"},
}

func decodeFixture(t *testing.T, name, mime string) image.Image {
	t.Helper()
	img, err := decodeUpright(filepath.Join("testdata", "heic", name), mime, 0)
	if err != nil {
		t.Fatalf("decode %s: %v", name, err)
	}
	return img
}

func TestGoldenDecodes(t *testing.T) {
	for _, f := range goldenFixtures {
		t.Run(f.name, func(t *testing.T) {
			img := decodeFixture(t, f.name, f.mime)
			path := filepath.Join("testdata", "heic", "golden", f.name+".png")
			if *updateGolden {
				var buf bytes.Buffer
				if err := png.Encode(&buf, img); err != nil {
					t.Fatal(err)
				}
				if err := os.WriteFile(path, buf.Bytes(), 0o644); err != nil {
					t.Fatal(err)
				}
				return
			}
			gf, err := os.Open(path)
			if err != nil {
				t.Fatal(err)
			}
			defer gf.Close()
			want, err := png.Decode(gf)
			if err != nil {
				t.Fatal(err)
			}
			if img.Bounds().Size() != want.Bounds().Size() {
				t.Fatalf("size %v, golden %v", img.Bounds().Size(), want.Bounds().Size())
			}
			b, wb := img.Bounds(), want.Bounds()
			for y := 0; y < b.Dy(); y++ {
				for x := 0; x < b.Dx(); x++ {
					got, exp := rgbAt(img, b.Min.X+x, b.Min.Y+y), rgbAt(want, wb.Min.X+x, wb.Min.Y+y)
					if !near(got, exp.R, exp.G, exp.B, 2) || got.A != exp.A {
						t.Fatalf("pixel %d,%d is %v, golden %v", x, y, got, exp)
					}
				}
			}
		})
	}
}

// patches returns the centre colours of the fixtures' 4×2 patch layout.
func patches(img image.Image) [8][3]uint8 {
	var out [8][3]uint8
	for i := range out {
		c := rgbAt(img, img.Bounds().Min.X+i%4*16+8, img.Bounds().Min.Y+i/4*24+12)
		out[i] = [3]uint8{c.R, c.G, c.B}
	}
	return out
}

func TestHDRPhotosGetAnSDRRendition(t *testing.T) {
	// Greys at 0, 100, 203 and 1000 cd/m²: black, the knee (0.49 of SDR white), SDR reference white rolled off to
	// 0.78, white. The BT.2020 primaries come out as saturated sRGB colours of the same luminance, not clipped.
	for _, name := range []string{"pq.heic", "pq.avif"} {
		p := patches(decodeFixture(t, name, map[bool]string{true: "image/avif", false: "image/heic"}[filepath.Ext(name) == ".avif"]))
		for i, want := range []uint8{0, 185, 228, 255} {
			if c := p[i]; !near(rgb(c), want, want, want, 3) {
				t.Errorf("%s grey %d is %v, want %d", name, i, c, want)
			}
		}
		if r := p[4]; !(r[0] > 150 && r[1] < 30) {
			t.Errorf("%s BT.2020 red became %v", name, r)
		}
		if g := p[5]; !(g[1] > 150 && g[0] < 30) {
			t.Errorf("%s BT.2020 green became %v", name, g)
		}
		if c := p[7]; c != [3]uint8{255, 255, 255} {
			t.Errorf("%s 4000 cd/m² (past the stated peak) is %v, want white", name, c)
		}
	}
	// HLG: reference white (0.75) lands where PQ's 203 cd/m² does.
	p := patches(decodeFixture(t, "hlg.heic", "image/heic"))
	if c := p[2]; !near(rgb(c), 228, 228, 228, 3) {
		t.Errorf("HLG reference white is %v, want 228", c)
	}
	if !(p[0][0] < p[1][0] && p[1][0] < p[2][0] && p[2][0] <= p[3][0]) {
		t.Errorf("HLG greys out of order: %v", p[:4])
	}
}

func rgb(c [3]uint8) color.NRGBA { return color.NRGBA{R: c[0], G: c[1], B: c[2], A: 255} }

func TestDisplayP3PhotosAreConvertedToSRGB(t *testing.T) {
	// littleCMS's sRGB values for the in-gamut Display P3 patches (P3 red and green are outside sRGB and are mapped
	// toward grey of the same luminance instead of being clipped).
	want := map[int][3]uint8{0: {128, 128, 128}, 1: {212, 115, 71}, 4: {8, 92, 207}, 5: {255, 255, 255}, 6: {0, 0, 0}, 7: {61, 162, 40}}
	for _, f := range []struct{ name, mime string }{{"p3.heic", "image/heic"}, {"p3.jpg", "image/jpeg"}} {
		img := decodeFixture(t, f.name, f.mime)
		if img.Bounds().Size() != (image.Point{64, 48}) {
			t.Fatalf("%s is %v (the gain map JPEG after the photo must not be decoded)", f.name, img.Bounds().Size())
		}
		p := patches(img)
		for i, c := range want {
			if !near(rgb(p[i]), c[0], c[1], c[2], 4) {
				t.Errorf("%s patch %d is %v, want %v", f.name, i, p[i], c)
			}
		}
		if red := p[2]; red[0] != 255 || red[1] > 60 || red[2] > 70 {
			t.Errorf("%s P3 red is %v", f.name, red)
		}
	}
}

func TestGridTilesLandInPlace(t *testing.T) {
	img := decodeFixture(t, "grid.heic", "image/heic")
	if img.Bounds().Size() != (image.Point{128, 96}) {
		t.Fatalf("size %v, want the grid's 128x96 output (tiles cover 128x128)", img.Bounds().Size())
	}
	for _, q := range []struct {
		x, y    int
		r, g, b uint8
	}{{32, 24, 220, 30, 30}, {96, 24, 30, 200, 30}, {32, 72, 30, 30, 220}, {96, 72, 240, 240, 240}} {
		if c := rgbAt(img, q.x, q.y); !near(c, q.r, q.g, q.b, 6) {
			t.Errorf("quadrant at %d,%d is %v", q.x, q.y, c)
		}
	}
}

func TestAVIFCropRotationAndMirror(t *testing.T) {
	// 64x48 sensor, cropped to 60x44, turned a quarter anti-clockwise and mirrored left to right: 44x60 with the
	// sensor's red top-left corner at the bottom right (libheif shows it the same way).
	img := decodeFixture(t, "oriented.avif", "image/avif")
	if img.Bounds().Size() != (image.Point{44, 60}) {
		t.Fatalf("size %v, want 44x60", img.Bounds().Size())
	}
	if c := rgbAt(img, 41, 57); !near(c, 255, 0, 0, 20) {
		t.Errorf("bottom-right is %v, want red", c)
	}
	for _, at := range [][2]int{{2, 2}, {41, 2}, {2, 57}} {
		if c := rgbAt(img, at[0], at[1]); !near(c, 0, 0, 255, 20) {
			t.Errorf("%v is %v, want blue", at, c)
		}
	}
}

func TestSequenceWithoutStillImage(t *testing.T) {
	data, err := os.ReadFile(heicFixture(t, "sequence"))
	if err != nil {
		t.Fatal(err)
	}
	at := bytes.Index(data, []byte("meta"))
	copy(data[at:], "free") // what is left is a plain .heics: a track of HEVC frames
	img, err := decodeImage(writeFile(t, "movie.heics", data), "image/heic-sequence")
	if err != nil {
		t.Fatal(err)
	}
	if img.Bounds().Size() != (image.Point{64, 48}) {
		t.Errorf("size %v, want the track's 64x48 (its clean aperture, not the coded 64x64)", img.Bounds().Size())
	}
	if c := rgbAt(img, 10, 10); !near(c, 200, 40, 40, 14) {
		t.Errorf("first frame colour %v, want red", c)
	}
}

func TestOversizedHEIFIsRefusedFromItsHeader(t *testing.T) {
	data, err := os.ReadFile(heicFixture(t, "hdr10"))
	if err != nil {
		t.Fatal(err)
	}
	at := bytes.Index(data, []byte("ispe")) + 8                 // after the type and the FullBox header
	copy(data[at:], []byte{0, 0, 0x4E, 0x20, 0, 0, 0x4E, 0x20}) // 20000 x 20000
	before := heifFallbacks.Load()
	if _, err := decodeImage(writeFile(t, "big.heic", data), "image/heic"); !errors.Is(err, ErrUnsupported) {
		t.Errorf("err = %v, want ErrUnsupported", err)
	}
	if heifFallbacks.Load() != before {
		t.Error("a file refused for its size went to the fallback decoder")
	}
}

func TestRejectedHEIFIsCountedAndFallsBack(t *testing.T) {
	data, err := os.ReadFile(heicFixture(t, "portrait"))
	if err != nil {
		t.Fatal(err)
	}
	before := heifFallbacks.Load()
	_, _ = decodeImage(writeFile(t, "cut.heic", data[:60]), "image/heic")
	if heifFallbacks.Load() != before+1 {
		t.Errorf("fallbacks %d → %d, want one more", before, heifFallbacks.Load())
	}
}

func TestLargeWideGamutJPEGRecordsItsFullUprightSize(t *testing.T) {
	// The pipeline reduces a large JPEG before turning it and converting its colour; the size it records (the Photos
	// layout, the info panel) must still be the original's, upright.
	p3, err := os.ReadFile(filepath.Join("testdata", "heic", "p3.jpg"))
	if err != nil {
		t.Fatal(err)
	}
	_, icc := jpegHeader(bytes.NewReader(p3))
	data := jpegWithOrientation(t, gradientImage(2400, 1800), 6)
	segment := []byte{0xFF, 0xE2, byte((len(icc) + 16) >> 8), byte(len(icc) + 16)}
	segment = append(append(append(segment, "ICC_PROFILE\x00"...), 1, 1), icc...)
	data = append(append(append([]byte{}, data[:2]...), segment...), data[2:]...)
	res := generate(t, NewGenerator(), writeFile(t, "big.jpg", data), "image/jpeg")
	if res.Width != 1800 || res.Height != 2400 {
		t.Errorf("recorded %dx%d, want 1800x2400", res.Width, res.Height)
	}
	if got := variantSize(t, res.Variants["l"]); got != (image.Point{1200, 1600}) {
		t.Errorf("l variant %v", got)
	}
}
