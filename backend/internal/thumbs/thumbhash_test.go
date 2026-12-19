// @file thumbhash_test.go
// @description Checks the vendored ThumbHash encoder against hashes produced by the original go.n16f.net/thumbhash v1.1.0.
package thumbs

import (
	"encoding/hex"
	"image"
	"image/color"
	"testing"
)

func gradient(w, h int, alpha bool) image.Image {
	img := image.NewNRGBA(image.Rect(0, 0, w, h))
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			a := uint8(255)
			if alpha && x < w/2 {
				a = 90
			}
			img.SetNRGBA(x, y, color.NRGBA{R: uint8(x * 255 / w), G: uint8(y * 255 / h), B: uint8((x + y) * 255 / (w + h)), A: a})
		}
	}
	return img
}

func TestThumbHashMatchesTheReferenceImplementation(t *testing.T) {
	solid := image.NewNRGBA(image.Rect(0, 0, 8, 8))
	for i := range solid.Pix {
		solid.Pix[i] = 200
	}
	// Expected values were produced by the original library for the same images. The solid image has no real
	// detail, so its AC terms are rounding noise: its hash is only stable across architectures because the
	// encoder forbids fused multiply-add (explicit float64 conversions), which arm64 would otherwise apply.
	tests := []struct {
		name string
		img  image.Image
		want string
	}{
		{"opaque landscape", gradient(60, 40, false), "df070e0d9a70777771787878887887878f8007f778"},
		{"transparent portrait", gradient(30, 50, true), "1e488e0b0e3a90a2887888a24f27fa74707a7788887888"},
		{"solid", solid, "27088205000c3cca847880d8a700000000004a9b878780d797"},
	}
	for _, tc := range tests {
		got, err := EncodeThumbHash(tc.img)
		if err != nil {
			t.Fatal(err)
		}
		if hex.EncodeToString(got) != tc.want {
			t.Errorf("%s: got %x, want %s", tc.name, got, tc.want)
		}
	}
}

func TestThumbHashRejectsBadSizes(t *testing.T) {
	for _, size := range [][2]int{{101, 50}, {50, 101}, {1000, 1000}} {
		if _, err := EncodeThumbHash(image.NewNRGBA(image.Rect(0, 0, size[0], size[1]))); err == nil {
			t.Errorf("%v accepted", size)
		}
	}
	if _, err := EncodeThumbHash(image.NewNRGBA(image.Rect(0, 0, 0, 0))); err == nil {
		t.Error("empty image accepted")
	}
}
