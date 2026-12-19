// @file phash.go
// @description The perceptual hash: a 64-bit DCT hash of a picture (32 x 32 grey, the top-left 8 x 8 coefficients, thresholded at their median), its Hamming distance, and the five bands that make it searchable by index.
// Used by: worker.go (writes `items.phash` and `media_phash`), internal/items (verifies candidate pairs with Distance).
//
// Resizing, re-encoding and mild colour changes move few of the 64 bits, so two copies of one photo are within a handful
// of bits while unrelated photos are about 32 apart. The DC term is part of the hash but not of the median (it is
// far larger than the rest and would shift the threshold).
package analyze

import (
	"image"
	"math"
	"math/bits"
	"sort"

	"golang.org/x/image/draw"
)

// Hash is the 64-bit perceptual hash.
type Hash uint64

// Distance is the Hamming distance of two hashes.
func Distance(a, b Hash) int { return bits.OnesCount64(uint64(a) ^ uint64(b)) }

// Bands is how many bands a hash is split into. Two hashes within distance Bands-1 share at least one band exactly
// (pigeonhole), so five bands find every pair within 4 bits.
const Bands = 5

// bandWidths are the widths of the bands from the low bit up (they add up to 64).
var bandWidths = [Bands]uint{13, 13, 13, 13, 12}

// Band returns band i (0..4) of the hash.
func (h Hash) Band(i int) int64 {
	shift := uint(0)
	for k := 0; k < i; k++ {
		shift += bandWidths[k]
	}
	return int64((uint64(h) >> shift) & (1<<bandWidths[i] - 1))
}

const (
	size   = 32
	lowest = 8
)

var cosines = func() (c [lowest][size]float64) {
	for u := 0; u < lowest; u++ {
		for x := 0; x < size; x++ {
			c[u][x] = math.Cos(float64(2*x+1) * float64(u) * math.Pi / (2 * size))
		}
	}
	return
}()

// Compute hashes an image. Transparent pixels count as white, so a cut-out and the same picture on white agree.
func Compute(img image.Image) Hash {
	small := image.NewNRGBA(image.Rect(0, 0, size, size))
	draw.ApproxBiLinear.Scale(small, small.Bounds(), img, img.Bounds(), draw.Src, nil)
	var grey [size][size]float64
	for y := 0; y < size; y++ {
		for x := 0; x < size; x++ {
			c := small.NRGBAAt(x, y)
			a := float64(c.A) / 255
			lum := 0.299*float64(c.R) + 0.587*float64(c.G) + 0.114*float64(c.B)
			grey[y][x] = lum*a + 255*(1-a)
		}
	}
	// Rows first, then columns, keeping only the low frequencies.
	var rows [size][lowest]float64
	for y := 0; y < size; y++ {
		for u := 0; u < lowest; u++ {
			var sum float64
			for x := 0; x < size; x++ {
				sum += grey[y][x] * cosines[u][x]
			}
			rows[y][u] = sum
		}
	}
	var coef [lowest * lowest]float64
	for v := 0; v < lowest; v++ {
		for u := 0; u < lowest; u++ {
			var sum float64
			for y := 0; y < size; y++ {
				sum += rows[y][u] * cosines[v][y]
			}
			coef[v*lowest+u] = sum
		}
	}
	ac := append([]float64(nil), coef[1:]...)
	sort.Float64s(ac)
	median := ac[len(ac)/2]
	var h uint64
	for i, c := range coef {
		if c > median {
			h |= 1 << uint(i)
		}
	}
	return Hash(h)
}
