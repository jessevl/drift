// @file resize.go
// @description A Catmull-Rom downscaler that streams: the horizontal pass of golang.org/x/image/draw builds an array of dw × sh float64 pixels (123 MB for a 12 MP photo going to 1,600 px), which was the biggest part of a thumbnail's memory peak. This one keeps only the few horizontally resampled rows the vertical pass is looking at, on float32, and works in bands on all cores. Same kernel, same edge weights, so the picture matches x/image's to within one level.
// Used by: thumbs.go (fit).
package thumbs

import (
	"image"
	"image/color"
	"math"
	"runtime"
	"sync"
)

// tap is one source coordinate and its normalised weight.
type tap struct {
	at int
	w  float32
}

// taps lists, for each destination coordinate, the source coordinates and weights that make it: the distribution
// golang.org/x/image/draw builds for the Catmull-Rom kernel (support 2, widened by the scale when shrinking, the
// weights normalised over the part that lies inside the source).
func taps(dw, sw int) [][]tap {
	const support = 2.0
	scale := float64(sw) / float64(dw)
	half, argScale := support, 1.0
	if scale > 1 {
		half *= scale
		argScale = 1 / scale
	}
	out := make([][]tap, dw)
	for x := range out {
		center := (float64(x)+0.5)*scale - 0.5
		i := max(int(math.Floor(center-half)), 0)
		j := int(math.Ceil(center + half))
		if j > sw {
			j = max(sw, i)
		}
		var total float64
		list := make([]tap, 0, j-i)
		for c := i; c < j; c++ {
			t := math.Abs((center - float64(c)) * argScale)
			if t >= support {
				continue
			}
			var w float64
			if t < 1 {
				w = (1.5*t-2.5)*t*t + 1
			} else {
				w = ((-0.5*t+2.5)*t-4)*t + 2
			}
			if w == 0 {
				continue
			}
			total += w
			list = append(list, tap{c, float32(w)})
		}
		for k := range list {
			list[k].w = float32(float64(list[k].w) / total)
		}
		out[x] = list
	}
	return out
}

// loadRow writes row y of src as premultiplied RGBA floats on a 0 to 255 scale.
func loadRow(src image.Image, y int, out []float32) {
	b := src.Bounds()
	w := b.Dx()
	switch s := src.(type) {
	case *image.NRGBA:
		p := s.Pix[(y-b.Min.Y)*s.Stride+0:]
		for x := 0; x < w; x++ {
			a := float32(p[x*4+3])
			if a == 255 {
				out[x*4], out[x*4+1], out[x*4+2], out[x*4+3] = float32(p[x*4]), float32(p[x*4+1]), float32(p[x*4+2]), 255
				continue
			}
			k := a / 255
			out[x*4], out[x*4+1], out[x*4+2], out[x*4+3] = float32(p[x*4])*k, float32(p[x*4+1])*k, float32(p[x*4+2])*k, a
		}
	case *image.RGBA:
		p := s.Pix[(y-b.Min.Y)*s.Stride:]
		for x := 0; x < w*4; x++ {
			out[x] = float32(p[x])
		}
	case *image.Gray:
		p := s.Pix[(y-b.Min.Y)*s.Stride:]
		for x := 0; x < w; x++ {
			v := float32(p[x])
			out[x*4], out[x*4+1], out[x*4+2], out[x*4+3] = v, v, v, 255
		}
	case *image.YCbCr:
		for x := 0; x < w; x++ {
			r, g, bl := color.YCbCrToRGB(s.Y[s.YOffset(b.Min.X+x, y)], s.Cb[s.COffset(b.Min.X+x, y)], s.Cr[s.COffset(b.Min.X+x, y)])
			out[x*4], out[x*4+1], out[x*4+2], out[x*4+3] = float32(r), float32(g), float32(bl), 255
		}
	default:
		for x := 0; x < w; x++ {
			r, g, bl, a := src.At(b.Min.X+x, y).RGBA() // premultiplied, 16 bit
			out[x*4], out[x*4+1], out[x*4+2], out[x*4+3] = float32(r)/257, float32(g)/257, float32(bl)/257, float32(a)/257
		}
	}
}

// resize scales src to dw × dh with the Catmull-Rom kernel. Memory: the result, plus a few rows per worker.
func resize(src image.Image, dw, dh int) *image.NRGBA {
	b := src.Bounds()
	sw, sh := b.Dx(), b.Dy()
	dst := image.NewNRGBA(image.Rect(0, 0, dw, dh))
	xt, yt := taps(dw, sw), taps(dh, sh)
	window := 1
	for _, t := range yt {
		window = max(window, len(t))
	}
	workers := max(1, min(runtime.GOMAXPROCS(0), 8, dh))
	var wg sync.WaitGroup
	for k := range workers {
		from, to := dh*k/workers, dh*(k+1)/workers
		wg.Add(1)
		go func() {
			defer wg.Done()
			line := make([]float32, sw*4)
			ring := make([][]float32, window)
			have := make([]int, window)
			for i := range ring {
				ring[i] = make([]float32, dw*4)
				have[i] = -1
			}
			acc := make([]float32, dw*4)
			for y := from; y < to; y++ {
				clear(acc)
				for _, v := range yt[y] {
					slot := v.at % window
					if have[slot] != v.at {
						loadRow(src, b.Min.Y+v.at, line)
						row := ring[slot]
						for x, list := range xt {
							var r, g, bl, a float32
							for _, t := range list {
								p := line[t.at*4 : t.at*4+4 : t.at*4+4]
								r += p[0] * t.w
								g += p[1] * t.w
								bl += p[2] * t.w
								a += p[3] * t.w
							}
							row[x*4], row[x*4+1], row[x*4+2], row[x*4+3] = r, g, bl, a
						}
						have[slot] = v.at
					}
					row := ring[slot]
					for i := range acc {
						acc[i] += row[i] * v.w
					}
				}
				out := dst.Pix[y*dst.Stride : y*dst.Stride+dw*4]
				for x := 0; x < dw; x++ {
					a := acc[x*4+3]
					if a <= 0 {
						continue
					}
					k := float32(1)
					if a < 254.999 {
						k = 255 / a
					}
					out[x*4], out[x*4+1], out[x*4+2] = clampByte(acc[x*4]*k), clampByte(acc[x*4+1]*k), clampByte(acc[x*4+2]*k)
					out[x*4+3] = clampByte(a)
				}
			}
		}()
	}
	wg.Wait()
	return dst
}

func clampByte(v float32) uint8 {
	switch {
	case v <= 0:
		return 0
	case v >= 255:
		return 255
	}
	return uint8(v + 0.5)
}
