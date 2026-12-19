// @file ycbcr.go
// @description YCbCr planes (any bit depth, 4:0:0, 4:2:0, 4:2:2 or 4:4:4) to 8-bit sRGB through a Converter. Chroma is
// taken from the nearest sample, as most HEIF readers do.
// Used by: internal/thumbs (heic.go).
package colour

import "image"

// Planes are decoded YCbCr planes. Samples are bytes when Bits is 8 and little-endian uint16 otherwise; strides in bytes.
type Planes struct {
	Width, Height int
	// Chroma is 0 for monochrome, 1 for 4:2:0, 2 for 4:2:2, 3 for 4:4:4.
	Chroma           int
	Bits             int
	Y, Cb, Cr        []byte
	StrideY, StrideC int
}

func sample(plane []byte, stride, x, y int, wide bool) float32 {
	if wide {
		i := y*stride + 2*x
		return float32(uint16(plane[i]) | uint16(plane[i+1])<<8)
	}
	return float32(plane[y*stride+x])
}

// ConvertPlanes writes the area of p that falls inside dst (with p's top-left corner at `at` in dst) to dst.
func (c *Converter) ConvertPlanes(dst *image.NRGBA, at image.Point, p Planes) {
	area := image.Rect(at.X, at.Y, at.X+p.Width, at.Y+p.Height).Intersect(dst.Bounds())
	if area.Empty() {
		return
	}
	wide := p.Bits > 8
	sx, sy := 0, 0
	switch p.Chroma {
	case 1:
		sx, sy = 1, 1
	case 2:
		sx = 1
	}
	k := c.ycc
	parallelRows(area.Dy(), area.Dx(), func(from, to int) {
		for oy := area.Min.Y + from; oy < area.Min.Y+to; oy++ {
			py := oy - at.Y
			out := dst.Pix[dst.PixOffset(area.Min.X, oy):]
			for ox := area.Min.X; ox < area.Max.X; ox++ {
				px := ox - at.X
				yv := (sample(p.Y, p.StrideY, px, py, wide) - k.yOff) * k.yScale
				var r, g, b float32
				switch {
				case p.Chroma == 0:
					r, g, b = yv, yv, yv
				case k.gbr:
					cb := (sample(p.Cb, p.StrideC, px>>sx, py>>sy, wide) - k.cOff) * k.cScale
					cr := (sample(p.Cr, p.StrideC, px>>sx, py>>sy, wide) - k.cOff) * k.cScale
					r, g, b = cr, yv, cb
				default:
					cb := (sample(p.Cb, p.StrideC, px>>sx, py>>sy, wide) - k.cOff) * k.cScale
					cr := (sample(p.Cr, p.StrideC, px>>sx, py>>sy, wide) - k.cOff) * k.cScale
					r, g, b = yv+k.crR*cr, yv-k.cbG*cb-k.crG*cr, yv+k.cbB*cb
				}
				o := out[(ox-area.Min.X)*4:]
				o[0], o[1], o[2] = c.pixel(r, g, b, ox, oy)
				o[3] = 255
			}
		}
	})
}
