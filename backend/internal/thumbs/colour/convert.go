// @file convert.go
// @description Turns decoded pictures into 8-bit sRGB: YCbCr planes at any bit depth (the HEVC decoder's output) or RGB
// images (JPEG, AVIF), through the picture's colour description. SDR wide-gamut colour (Display P3, Adobe RGB, BT.2020)
// is converted to sRGB with luminance-preserving gamut mapping; PQ and HLG are tone mapped (tonemap.go). Deeper than
// 8-bit sources are dithered. An sRGB picture takes a fast path with no colour work at all.
// Used by: internal/thumbs (heic.go, decode.go).
package colour

import (
	"image"
	"image/draw"
	"runtime"
	"sync"
)

// Description says how a picture's values are to be read. Code points are H.273's (as in nclx and HEVC VUI).
type Description struct {
	// Matrix and FullRange apply to YCbCr input only.
	Matrix, Primaries, Transfer int
	FullRange                   bool
	// ICC is an embedded profile; for SDR it takes precedence over Primaries and Transfer.
	ICC []byte
	// MaxCLL and MasteringMax (cd/m²) set the source peak of PQ content; 0 when unknown.
	MaxCLL, MasteringMax float64
	// Bits is the source bit depth (8 when 0).
	Bits int
}

// HDR reports whether the transfer function is PQ or HLG.
func (d Description) HDR() bool { return d.Transfer == TransferPQ || d.Transfer == TransferHLG }

// Converter converts pixels described by a Description. It is safe for concurrent use.
type Converter struct {
	pass   bool // values are sRGB already: only the YCbCr matrix applies
	lin    [3]*lut
	m      [3][3]float32
	hasM   bool
	hdr    int
	tone   toneCurve
	ootf   *lut
	ySrc   [3]float32
	yOut   [3]float32
	enc    *encodeTable
	dither bool
	ycc    yccCoefficients
}

type yccCoefficients struct {
	gbr                        bool
	yOff, yScale, cOff, cScale float32
	crR, cbG, crG, cbB         float32
}

var encode = sync.OnceValue(newEncodeTable)

// NewConverter prepares the tables for a description.
func NewConverter(d Description) *Converter {
	bits := d.Bits
	if bits < 8 || bits > 16 {
		bits = 8
	}
	c := &Converter{dither: bits > 8 || d.HDR()}
	c.ycc = newYCC(d, bits)
	if d.HDR() {
		c.hdr = d.Transfer
		prim := d.Primaries
		if _, known := knownPrimaries[prim]; !known {
			prim = PrimariesBT2020
		}
		f := decodeFunc(d.Transfer)
		lin := newLUT(f)
		c.lin = [3]*lut{lin, lin, lin}
		peak := float64(HLGPeak)
		if d.Transfer == TransferPQ {
			peak = 1000
			if d.MaxCLL > 0 {
				peak = d.MaxCLL
			} else if d.MasteringMax > 0 {
				peak = d.MasteringMax
			}
			peak = min(max(peak, SDRWhite), pqPeak)
		} else {
			c.ootf = hlgOOTF()
		}
		c.tone = newToneCurve(peak)
		c.setMatrix(toSRGB(prim))
		y := luminanceRow(prim)
		c.ySrc = [3]float32{float32(y[0]), float32(y[1]), float32(y[2])}
	} else if p, ok := parseICC(d.ICC); ok && !p.srgb {
		for i := range c.lin {
			c.lin[i] = newLUT(p.trc[i])
		}
		c.setMatrix(p.toSRGB, true)
	} else if m, ok := toSRGB(d.Primaries); ok && p == nil {
		lin := newLUT(decodeFunc(d.Transfer))
		c.lin = [3]*lut{lin, lin, lin}
		c.setMatrix(m, true)
	} else {
		c.pass = true
	}
	if !c.pass {
		c.enc = encode()
		y := srgbToXYZ[1]
		c.yOut = [3]float32{float32(y[0]), float32(y[1]), float32(y[2])}
	}
	return c
}

func (c *Converter) setMatrix(m mat3, ok bool) {
	if !ok {
		return
	}
	c.hasM = true
	for i := 0; i < 3; i++ {
		for j := 0; j < 3; j++ {
			c.m[i][j] = float32(m[i][j])
		}
	}
}

// Identity reports whether RGB input needs no conversion at all (8-bit sRGB).
func (c *Converter) Identity() bool { return c.pass && !c.dither }

func newYCC(d Description, bits int) yccCoefficients {
	scale := float32(int(1) << (bits - 8))
	y := yccCoefficients{yOff: 16 * scale, yScale: 1 / (219 * scale), cOff: 128 * scale, cScale: 1 / (224 * scale)}
	if d.FullRange {
		maxV := float32(int(1)<<bits - 1)
		y.yOff, y.yScale, y.cScale = 0, 1/maxV, 1/maxV
	}
	kr, kb, ok := ycbcrCoefficients(d.Matrix, d.Primaries)
	if !ok {
		y.gbr = true
		if !d.FullRange { // limited-range RGB: every plane uses the luma range
			y.cOff, y.cScale = y.yOff, y.yScale
		} else {
			y.cOff = 0
		}
		return y
	}
	kg := 1 - kr - kb
	y.crR = float32(2 - 2*kr)
	y.cbB = float32(2 - 2*kb)
	y.cbG = float32(kb * (2 - 2*kb) / kg)
	y.crG = float32(kr * (2 - 2*kr) / kg)
	return y
}

var bayer = [4][4]uint16{{0, 8, 2, 10}, {12, 4, 14, 6}, {3, 11, 1, 9}, {15, 7, 13, 5}}

// pixel converts non-linear R'G'B' (0 to 1) at output position x, y to 8-bit sRGB.
func (c *Converter) pixel(r, g, b float32, x, y int) (uint8, uint8, uint8) {
	threshold := uint16(8)
	if c.dither {
		threshold = bayer[y&3][x&3]
	}
	if c.pass {
		t := float32(threshold) / 16
		return quantize(r, t), quantize(g, t), quantize(b, t)
	}
	r, g, b = c.lin[0].at(r), c.lin[1].at(g), c.lin[2].at(b)
	if c.hdr != 0 {
		ys := c.ySrc[0]*r + c.ySrc[1]*g + c.ySrc[2]*b
		if c.ootf != nil {
			k := c.ootf.at(sqrt32(sqrt32(ys)))
			r, g, b, ys = r*k, g*k, b*k, ys*k
		}
		k := c.tone.at(ys)
		r, g, b = r*k, g*k, b*k
	}
	if c.hasM {
		m := &c.m
		r, g, b = m[0][0]*r+m[0][1]*g+m[0][2]*b, m[1][0]*r+m[1][1]*g+m[1][2]*b, m[2][0]*r+m[2][1]*g+m[2][2]*b
	}
	r, g, b = gamutMap(r, g, b, c.yOut[0]*r+c.yOut[1]*g+c.yOut[2]*b)
	return c.enc.at(r, threshold), c.enc.at(g, threshold), c.enc.at(b, threshold)
}

func quantize(v, threshold float32) uint8 {
	o := v*255 + threshold
	if !(o > 0) {
		return 0
	}
	if o >= 255 {
		return 255
	}
	return uint8(o)
}

// parallelRows runs fn over row ranges [from, to) of n rows, split across the CPUs when the work is large enough.
func parallelRows(n, width int, fn func(from, to int)) {
	workers := min(runtime.GOMAXPROCS(0), 8, n)
	if workers <= 1 || n*width < 1<<16 {
		fn(0, n)
		return
	}
	var wg sync.WaitGroup
	for w := 0; w < workers; w++ {
		from, to := n*w/workers, n*(w+1)/workers
		wg.Add(1)
		go func() {
			defer wg.Done()
			fn(from, to)
		}()
	}
	wg.Wait()
}

// ConvertImage returns img in sRGB as NRGBA. An *image.NRGBA is converted in place; 16-bit images keep their depth
// until the conversion. Alpha is kept as it is.
func (c *Converter) ConvertImage(img image.Image) *image.NRGBA {
	b := img.Bounds()
	var dst *image.NRGBA
	switch src := img.(type) {
	case *image.NRGBA:
		dst = src
	case *image.RGBA64, *image.NRGBA64:
		dst = image.NewNRGBA(b)
		c.convert16(dst, src)
		return dst
	default:
		dst = image.NewNRGBA(b)
		draw.Draw(dst, b, img, b.Min, draw.Src)
	}
	if c.Identity() {
		return dst
	}
	parallelRows(b.Dy(), b.Dx(), func(from, to int) {
		for y := from; y < to; y++ {
			row := dst.Pix[y*dst.Stride : y*dst.Stride+b.Dx()*4]
			for x := 0; x < len(row); x += 4 {
				row[x], row[x+1], row[x+2] = c.pixel(float32(row[x])/255, float32(row[x+1])/255, float32(row[x+2])/255, x/4, y)
			}
		}
	})
	return dst
}

func (c *Converter) convert16(dst *image.NRGBA, img image.Image) {
	b := img.Bounds()
	var pix []uint8
	var stride int
	premultiplied := false
	switch s := img.(type) {
	case *image.NRGBA64:
		pix, stride = s.Pix[s.PixOffset(b.Min.X, b.Min.Y):], s.Stride
	case *image.RGBA64:
		pix, stride, premultiplied = s.Pix[s.PixOffset(b.Min.X, b.Min.Y):], s.Stride, true
	}
	parallelRows(b.Dy(), b.Dx(), func(from, to int) {
		for y := from; y < to; y++ {
			in, out := pix[y*stride:], dst.Pix[y*dst.Stride:]
			for x := 0; x < b.Dx(); x++ {
				p := in[x*8 : x*8+8]
				r, g, bl, a := uint32(p[0])<<8|uint32(p[1]), uint32(p[2])<<8|uint32(p[3]), uint32(p[4])<<8|uint32(p[5]), uint32(p[6])<<8|uint32(p[7])
				if premultiplied && a > 0 && a < 0xFFFF {
					r, g, bl = r*0xFFFF/a, g*0xFFFF/a, bl*0xFFFF/a
				}
				o := out[x*4 : x*4+4]
				o[0], o[1], o[2] = c.pixel(float32(r)/0xFFFF, float32(g)/0xFFFF, float32(bl)/0xFFFF, x, y)
				o[3] = uint8(a >> 8)
			}
		}
	})
}
