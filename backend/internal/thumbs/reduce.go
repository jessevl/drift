// @file reduce.go
// @description A fast first reduction for large JPEGs: an integer box filter straight over the YCbCr planes, so a 30 megapixel photo becomes a picture of about twice the target size without converting every source pixel to RGB (which makes the generic scaler take close to a second).
// Used by: thumbs.go (fit).
package thumbs

import (
	"image"
	"image/color"
	"runtime"
	"sync"
)

// boxReduceYCbCr averages k × k blocks of luma (and a sparse sample of chroma, which is subsampled in the file anyway) and
// converts one pixel per block to RGB. The result is (w/k) × (h/k); a trailing partial block is dropped.
func boxReduceYCbCr(src *image.YCbCr, k int) *image.NRGBA {
	b := src.Bounds()
	ow, oh := b.Dx()/k, b.Dy()/k
	dst := image.NewNRGBA(image.Rect(0, 0, ow, oh))
	workers := min(runtime.GOMAXPROCS(0), 8, oh)
	var wg sync.WaitGroup
	for w := 0; w < workers; w++ {
		from, to := oh*w/workers, oh*(w+1)/workers
		wg.Add(1)
		go func() {
			defer wg.Done()
			area := uint32(k * k)
			for y := from; y < to; y++ {
				for x := 0; x < ow; x++ {
					var ySum, cbSum, crSum, chroma uint32
					for dy := 0; dy < k; dy++ {
						py := b.Min.Y + y*k + dy
						row := src.Y[src.YOffset(b.Min.X+x*k, py):]
						for dx := 0; dx < k; dx++ {
							ySum += uint32(row[dx])
						}
						// Chroma at every second pixel of every second row of the block.
						if dy%2 == 0 {
							for dx := 0; dx < k; dx += 2 {
								c := src.COffset(b.Min.X+x*k+dx, py)
								cbSum += uint32(src.Cb[c])
								crSum += uint32(src.Cr[c])
								chroma++
							}
						}
					}
					r, g, bl := color.YCbCrToRGB(uint8(ySum/area), uint8(cbSum/chroma), uint8(crSum/chroma))
					dst.SetNRGBA(x, y, color.NRGBA{R: r, G: g, B: bl, A: 255})
				}
			}
		}()
	}
	wg.Wait()
	return dst
}
