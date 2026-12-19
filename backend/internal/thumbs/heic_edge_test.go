// @file heic_edge_test.go
// @description What the thumbnail pipeline does with the HEIC files that are not a plain 8-bit photo: alpha, 10-bit HDR, a depth map, an image sequence and a portrait photo that is rotated by an `irot` box. The rule: decode the primary image, upright, and never fail.
// The fixtures in testdata/heic are rebuilt with libheif's heif-enc by testdata/heic/generate.sh (64x48 pixels each).
package thumbs

import (
	"image"
	"image/color"
	"os"
	"path/filepath"
	"testing"
)

func heicFixture(t *testing.T, name string) string {
	t.Helper()
	path := filepath.Join("testdata", "heic", name+".heic")
	if _, err := os.Stat(path); err != nil {
		t.Fatalf("missing fixture: %v", err)
	}
	return path
}

func decodeHEIC(t *testing.T, name string) image.Image {
	t.Helper()
	img, err := decodeImage(heicFixture(t, name), "image/heic")
	if err != nil {
		t.Fatalf("decode %s: %v", name, err)
	}
	return img
}

func rgbAt(img image.Image, x, y int) color.NRGBA {
	return color.NRGBAModel.Convert(img.At(x, y)).(color.NRGBA)
}

// near reports whether each channel of c is within tolerance of want (lossy HEVC moves colours a little).
func near(c color.NRGBA, r, g, b uint8, tolerance int) bool {
	diff := func(a, b uint8) int {
		if a > b {
			return int(a - b)
		}
		return int(b - a)
	}
	return diff(c.R, r) <= tolerance && diff(c.G, g) <= tolerance && diff(c.B, b) <= tolerance
}

func TestHEICWithAlphaDecodesOpaque(t *testing.T) {
	// Alpha is not shown (the auxiliary image is ignored): cut-outs get an opaque thumbnail.
	img := decodeHEIC(t, "alpha")
	if got := img.Bounds().Size(); got != (image.Point{64, 48}) {
		t.Fatalf("size %v, want 64x48", got)
	}
	// Every pixel must be opaque and the disc must keep its colour, so a cut-out photo gets a clean thumbnail.
	for y := 0; y < 48; y++ {
		for x := 0; x < 64; x++ {
			if a := rgbAt(img, x, y).A; a != 0xFF {
				t.Fatalf("pixel %d,%d has alpha %d", x, y, a)
			}
		}
	}
	if c := rgbAt(img, 32, 24); !near(c, 221, 60, 40, 12) {
		t.Errorf("disc colour %v", c)
	}
}

func TestHEICWithADepthMapDecodesThePrimaryImage(t *testing.T) {
	img := decodeHEIC(t, "depth")
	if got := img.Bounds().Size(); got != (image.Point{64, 48}) {
		t.Fatalf("size %v, want 64x48 (the depth map must not replace or resize the photo)", got)
	}
	if c := rgbAt(img, 32, 24); !near(c, 221, 60, 40, 12) || c.A != 0xFF {
		t.Errorf("photo colour %v", c)
	}
}

func TestHEICTenBitHDRDecodesToEightBitColour(t *testing.T) {
	img := decodeHEIC(t, "hdr10")
	if got := img.Bounds().Size(); got != (image.Point{64, 48}) {
		t.Fatalf("size %v, want 64x48", got)
	}
	// A black-to-white ramp of PQ code values, top to bottom: tone mapped (heic_hdr_test.go has the exact values), it
	// must still run from dark to light without banding backwards.
	top, middle, bottom := rgbAt(img, 32, 2), rgbAt(img, 32, 24), rgbAt(img, 32, 45)
	if !(top.R < middle.R && middle.R < bottom.R) {
		t.Errorf("ramp is not increasing: %v %v %v", top, middle, bottom)
	}
}

func TestHEICImageSequenceDecodesTheFirstFrame(t *testing.T) {
	img := decodeHEIC(t, "sequence")
	size := img.Bounds().Size()
	// The still image is coded at 64x64; its clean aperture (clap) crops it to the 64x48 picture.
	if size.X != 64 || size.Y != 48 {
		t.Fatalf("size %v, want 64x48", size)
	}
	if c := rgbAt(img, 10, 10); !near(c, 200, 40, 40, 14) {
		t.Errorf("first frame colour %v, want red", c)
	}
}

func TestHEICPortraitPhotoIsUpright(t *testing.T) {
	// The file holds 64x48 sensor pixels and an irot box (90 degrees clockwise): shown upright it is 48x64. The sensor's
	// top-left corner is red; turned clockwise it ends up top-right.
	img := decodeHEIC(t, "portrait")
	if got := img.Bounds().Size(); got != (image.Point{48, 64}) {
		t.Fatalf("size %v, want 48x64", got)
	}
	if c := rgbAt(img, 44, 6); !near(c, 255, 0, 0, 20) {
		t.Errorf("top-right is %v, want red", c)
	}
	for name, at := range map[string][2]int{"top-left": {2, 2}, "bottom-left": {2, 61}, "bottom-right": {45, 61}} {
		if c := rgbAt(img, at[0], at[1]); !near(c, 0, 0, 255, 20) {
			t.Errorf("%s is %v, want blue", name, c)
		}
	}
}

func TestEveryHEICEdgeCaseGetsThumbnails(t *testing.T) {
	g := NewGenerator()
	want := map[string]image.Point{"alpha": {64, 48}, "depth": {64, 48}, "hdr10": {64, 48}, "portrait": {48, 64}}
	for name, size := range want {
		t.Run(name, func(t *testing.T) {
			res := generate(t, g, heicFixture(t, name), "image/heic")
			if res.Width != size.X || res.Height != size.Y {
				t.Errorf("recorded size %dx%d, want %dx%d (the Photos layout needs the upright size)", res.Width, res.Height, size.X, size.Y)
			}
			for _, variant := range []string{"l", "m", "s"} {
				if got := variantSize(t, res.Variants[variant]); got != size {
					t.Errorf("variant %s is %v, want %v", variant, got, size)
				}
			}
			if len(res.ThumbHash) < 5 {
				t.Errorf("thumbhash = %x", res.ThumbHash)
			}
		})
	}
	t.Run("sequence", func(t *testing.T) {
		res := generate(t, g, heicFixture(t, "sequence"), "image/heic")
		if res.Width != 64 || res.Height != 48 || len(res.ThumbHash) < 5 {
			t.Errorf("result %dx%d, thumbhash %x", res.Width, res.Height, res.ThumbHash)
		}
	})
}

func TestDamagedHEICFailsWithoutPanicking(t *testing.T) {
	data, err := os.ReadFile(heicFixture(t, "portrait"))
	if err != nil {
		t.Fatal(err)
	}
	for name, cut := range map[string]int{"header only": 40, "half": len(data) / 2, "all but the last byte": len(data) - 1} {
		t.Run(name, func(t *testing.T) {
			path := writeFile(t, "cut.heic", data[:cut])
			if _, err := NewGenerator().Generate(t.Context(), path, "image/heic", t.TempDir()); err == nil {
				t.Log("a truncated file still decoded; fine, it did not panic")
			}
		})
	}
}
