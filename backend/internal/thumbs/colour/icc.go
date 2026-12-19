// @file icc.go
// @description Reads matrix/TRC ICC profiles (v2 and v4: rXYZ, gXYZ, bXYZ and rTRC, gTRC, bTRC as `curv` or `para`),
// the kind cameras and phones embed (Display P3, Adobe RGB, sRGB). Profiles built on lookup tables only, grey
// profiles and anything malformed give ok false: the picture is then shown as sRGB.
// Used by: convert.go.
package colour

import (
	"encoding/binary"
	"math"
)

// iccProfile is a matrix/TRC profile: per-channel curves to linear light, then linear RGB → linear sRGB.
type iccProfile struct {
	toSRGB mat3
	trc    [3]func(float64) float64
	srgb   bool // the profile is sRGB (within rounding): no conversion needed
}

func parseICC(b []byte) (*iccProfile, bool) {
	if len(b) < 132 || string(b[16:20]) != "RGB " || string(b[20:24]) != "XYZ " {
		return nil, false
	}
	n := int(binary.BigEndian.Uint32(b[128:]))
	if n > 1000 || 132+12*n > len(b) {
		return nil, false
	}
	tags := map[string][]byte{}
	for i := 0; i < n; i++ {
		t := b[132+12*i:]
		off, size := int(binary.BigEndian.Uint32(t[4:])), int(binary.BigEndian.Uint32(t[8:]))
		if off < 0 || size < 8 || off > len(b) || size > len(b)-off {
			continue
		}
		tags[string(t[:4])] = b[off : off+size]
	}
	var m mat3
	for j, name := range []string{"rXYZ", "gXYZ", "bXYZ"} {
		v, ok := xyzTag(tags[name])
		if !ok {
			return nil, false
		}
		for i := 0; i < 3; i++ {
			m[i][j] = v[i]
		}
	}
	p := &iccProfile{toSRGB: xyzD50ToSRGB.mul(m), srgb: true}
	for j, name := range []string{"rTRC", "gTRC", "bTRC"} {
		f, ok := curveTag(tags[name])
		if !ok {
			return nil, false
		}
		p.trc[j] = f
		for _, v := range []float64{0.02, 0.1, 0.3, 0.5, 0.8} {
			if math.Abs(f(v)-srgbEOTF(v)) > 0.002 {
				p.srgb = false
			}
		}
	}
	if !p.toSRGB.nearIdentity(0.003) {
		p.srgb = false
	}
	return p, true
}

func s15(b []byte) float64 { return float64(int32(binary.BigEndian.Uint32(b))) / 65536 }

func xyzTag(t []byte) ([3]float64, bool) {
	if len(t) < 20 || string(t[:4]) != "XYZ " {
		return [3]float64{}, false
	}
	return [3]float64{s15(t[8:]), s15(t[12:]), s15(t[16:])}, true
}

// curveTag returns a TRC as a function on [0, 1].
func curveTag(t []byte) (func(float64) float64, bool) {
	if len(t) < 12 {
		return nil, false
	}
	switch string(t[:4]) {
	case "curv":
		n := int(binary.BigEndian.Uint32(t[8:]))
		switch {
		case n == 0:
			return func(v float64) float64 { return v }, true
		case n == 1 && len(t) >= 14:
			g := float64(binary.BigEndian.Uint16(t[12:])) / 256
			return func(v float64) float64 { return math.Pow(math.Max(v, 0), g) }, true
		case n >= 2 && n <= 65536 && len(t) >= 12+2*n:
			table := make([]float64, n)
			for i := range table {
				table[i] = float64(binary.BigEndian.Uint16(t[12+2*i:])) / 65535
			}
			return func(v float64) float64 {
				x := math.Min(math.Max(v, 0), 1) * float64(n-1)
				i := int(x)
				if i >= n-1 {
					return table[n-1]
				}
				return table[i] + (table[i+1]-table[i])*(x-float64(i))
			}, true
		}
	case "para":
		return paraCurve(t)
	}
	return nil, false
}

// paraCurve evaluates an ICC parametric curve (function types 0 to 4).
func paraCurve(t []byte) (func(float64) float64, bool) {
	kind := int(binary.BigEndian.Uint16(t[8:]))
	counts := []int{1, 3, 4, 5, 7}
	if kind >= len(counts) || len(t) < 12+4*counts[kind] {
		return nil, false
	}
	var p [7]float64
	for i := 0; i < counts[kind]; i++ {
		p[i] = s15(t[12+4*i:])
	}
	g, a, b, c, d, e, f := p[0], p[1], p[2], p[3], p[4], p[5], p[6]
	pow := func(x float64) float64 { return math.Pow(math.Max(x, 0), g) }
	switch kind {
	case 0:
		return pow, true
	case 1:
		return func(x float64) float64 {
			if x >= -b/a {
				return pow(a*x + b)
			}
			return 0
		}, a != 0
	case 2:
		return func(x float64) float64 {
			if x >= -b/a {
				return pow(a*x+b) + c
			}
			return c
		}, a != 0
	case 3:
		return func(x float64) float64 {
			if x >= d {
				return pow(a*x + b)
			}
			return c * x
		}, true
	default:
		return func(x float64) float64 {
			if x >= d {
				return pow(a*x+b) + e
			}
			return c*x + f
		}, true
	}
}
