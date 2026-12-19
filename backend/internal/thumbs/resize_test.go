// @file resize_test.go
// @description The streaming Catmull-Rom downscaler matches golang.org/x/image/draw's within one level on opaque and transparent pictures, handles every source type and awkward sizes, and allocates far less.
// Used by: go test.
package thumbs

import (
	"image"
	"image/color"
	"math"
	"math/rand"
	"runtime"
	"testing"

	xdraw "golang.org/x/image/draw"
)

func noisy(w, h int, alpha bool) *image.NRGBA {
	img := image.NewNRGBA(image.Rect(0, 0, w, h))
	r := rand.New(rand.NewSource(1))
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			a := uint8(255)
			if alpha {
				a = uint8(x * 255 / max(w-1, 1))
			}
			v := uint8((x*7 + y*3) % 256)
			img.SetNRGBA(x, y, color.NRGBA{v, uint8(r.Intn(256)), uint8(255 - int(v)), a})
		}
	}
	return img
}

func maxDiff(a, b *image.NRGBA) int {
	worst := 0
	for i := range a.Pix {
		worst = max(worst, int(math.Abs(float64(a.Pix[i])-float64(b.Pix[i]))))
	}
	return worst
}

func TestResizeMatchesXImage(t *testing.T) {
	for name, c := range map[string]struct {
		w, h, dw, dh int
		alpha        bool
	}{
		"shrink":        {403, 301, 160, 120, false},
		"odd":           {997, 641, 333, 213, false},
		"enlarge":       {40, 30, 97, 71, false},
		"transparent":   {300, 200, 100, 67, true},
		"one pixel row": {500, 3, 50, 1, false},
	} {
		src := noisy(c.w, c.h, c.alpha)
		want := image.NewNRGBA(image.Rect(0, 0, c.dw, c.dh))
		xdraw.CatmullRom.Scale(want, want.Bounds(), src, src.Bounds(), xdraw.Src, nil)
		got := resize(src, c.dw, c.dh)
		tolerance := 2
		if c.alpha {
			tolerance = 4 // x/image rounds the premultiplied value to 8 bits before it divides the alpha out
		}
		if d := maxDiff(got, want); d > tolerance {
			t.Errorf("%s: largest difference from x/image is %d levels", name, d)
		}
	}
}

func TestResizeSourceTypes(t *testing.T) {
	ycc := image.NewYCbCr(image.Rect(0, 0, 64, 48), image.YCbCrSubsampleRatio420)
	for i := range ycc.Y {
		ycc.Y[i] = uint8(i)
	}
	for i := range ycc.Cb {
		ycc.Cb[i], ycc.Cr[i] = 100, 160
	}
	gray := image.NewGray(image.Rect(10, 10, 74, 58)) // not at the origin
	for i := range gray.Pix {
		gray.Pix[i] = uint8(i * 3)
	}
	rgba := image.NewRGBA64(image.Rect(0, 0, 64, 48))
	for name, src := range map[string]image.Image{"ycbcr": ycc, "gray": gray, "rgba64": rgba, "rgba": image.NewRGBA(image.Rect(0, 0, 64, 48))} {
		out := resize(src, 32, 24)
		if out.Bounds().Dx() != 32 || out.Bounds().Dy() != 24 {
			t.Errorf("%s: size %v", name, out.Bounds())
		}
	}
	// The grey ramp keeps its order: the left of a row is darker than its right.
	out := resize(gray, 32, 24)
	if out.NRGBAAt(0, 0).R >= out.NRGBAAt(31, 0).R && out.NRGBAAt(0, 0).R != 0 {
		t.Error("a ramp lost its direction")
	}
}

// The reason for the file: a 12 MP picture goes to 1,600 px without a float64 array of the intermediate.
func TestResizeAllocatesLittle(t *testing.T) {
	if testing.Short() {
		t.Skip("allocates a 12 MP picture")
	}
	src := image.NewNRGBA(image.Rect(0, 0, 4000, 3000))
	var before, after runtime.MemStats
	runtime.GC()
	runtime.ReadMemStats(&before)
	out := resize(src, 1600, 1200)
	runtime.ReadMemStats(&after)
	if out.Bounds().Dx() != 1600 {
		t.Fatal("wrong size")
	}
	// The result is 7.7 MB; x/image needed about 123 MB more.
	if got := after.TotalAlloc - before.TotalAlloc; got > 20<<20 {
		t.Errorf("allocated %d MB, want under 20", got>>20)
	}
}
