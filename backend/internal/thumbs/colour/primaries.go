// @file primaries.go
// @description Colour primaries and matrices: H.273 primaries to RGB→XYZ matrices, Bradford white-point adaptation,
// the RGB→sRGB conversion matrix, and the YCbCr coefficients of H.273 matrix coefficients.
// Used by: convert.go, icc.go.
package colour

import "math"

type mat3 [3][3]float64

type xy struct{ x, y float64 }

var (
	whiteD65 = xy{0.3127, 0.3290}
	whiteD50 = xy{0.3457, 0.3585}
	whiteDCI = xy{0.314, 0.351}
)

// H.273 colour primaries Drift converts from; anything else is taken as BT.709 (sRGB).
const (
	PrimariesBT709  = 1
	PrimariesBT2020 = 9
	PrimariesDCIP3  = 11
	PrimariesP3D65  = 12
)

type primaries struct{ r, g, b, w xy }

var knownPrimaries = map[int]primaries{
	PrimariesBT709:  {xy{0.64, 0.33}, xy{0.30, 0.60}, xy{0.15, 0.06}, whiteD65},
	4:               {xy{0.67, 0.33}, xy{0.21, 0.71}, xy{0.14, 0.08}, xy{0.310, 0.316}},
	5:               {xy{0.64, 0.33}, xy{0.29, 0.60}, xy{0.15, 0.06}, whiteD65},
	6:               {xy{0.630, 0.340}, xy{0.310, 0.595}, xy{0.155, 0.070}, whiteD65},
	7:               {xy{0.630, 0.340}, xy{0.310, 0.595}, xy{0.155, 0.070}, whiteD65},
	PrimariesBT2020: {xy{0.708, 0.292}, xy{0.170, 0.797}, xy{0.131, 0.046}, whiteD65},
	PrimariesDCIP3:  {xy{0.680, 0.320}, xy{0.265, 0.690}, xy{0.150, 0.060}, whiteDCI},
	PrimariesP3D65:  {xy{0.680, 0.320}, xy{0.265, 0.690}, xy{0.150, 0.060}, whiteD65},
}

func (c xy) xyz() [3]float64 { return [3]float64{c.x / c.y, 1, (1 - c.x - c.y) / c.y} }

// toXYZ is the RGB → XYZ matrix of a set of primaries (Y of white = 1).
func (p primaries) toXYZ() mat3 {
	r, g, b := p.r.xyz(), p.g.xyz(), p.b.xyz()
	m := mat3{{r[0], g[0], b[0]}, {r[1], g[1], b[1]}, {r[2], g[2], b[2]}}
	s := m.inverse().apply(p.w.xyz())
	for i := 0; i < 3; i++ {
		for j := 0; j < 3; j++ {
			m[i][j] *= s[j]
		}
	}
	return m
}

var bradford = mat3{{0.8951, 0.2664, -0.1614}, {-0.7502, 1.7135, 0.0367}, {0.0389, -0.0685, 1.0296}}

// adapt is the Bradford chromatic adaptation from one white point to another, in XYZ.
func adapt(from, to xy) mat3 {
	s, d := bradford.apply(from.xyz()), bradford.apply(to.xyz())
	scale := mat3{{d[0] / s[0], 0, 0}, {0, d[1] / s[1], 0}, {0, 0, d[2] / s[2]}}
	return bradford.inverse().mul(scale).mul(bradford)
}

var (
	srgbToXYZ    = knownPrimaries[PrimariesBT709].toXYZ()
	xyzToSRGB    = srgbToXYZ.inverse()
	xyzD50ToSRGB = xyzToSRGB.mul(adapt(whiteD50, whiteD65)) // ICC profiles live in the D50 connection space
)

// toSRGB returns the linear RGB → linear sRGB matrix for H.273 primaries, and false when they are sRGB's own.
func toSRGB(code int) (mat3, bool) {
	p, ok := knownPrimaries[code]
	if !ok || code == PrimariesBT709 || code == 5 {
		return mat3{}, false
	}
	m := p.toXYZ()
	if p.w != whiteD65 {
		m = adapt(p.w, whiteD65).mul(m)
	}
	return xyzToSRGB.mul(m), true
}

// luminanceRow is the Y row of the RGB → XYZ matrix of H.273 primaries (BT.709's when unknown).
func luminanceRow(code int) [3]float64 {
	p, ok := knownPrimaries[code]
	if !ok {
		p = knownPrimaries[PrimariesBT709]
	}
	return p.toXYZ()[1]
}

// ycbcrCoefficients returns Kr and Kb of H.273 matrix coefficients; identity (0) returns ok false.
func ycbcrCoefficients(matrix, primaries int) (kr, kb float64, ok bool) {
	switch matrix {
	case 0:
		return 0, 0, false
	case 1:
		return 0.2126, 0.0722, true
	case 4:
		return 0.30, 0.11, true
	case 7:
		return 0.212, 0.087, true
	case 9, 10:
		return 0.2627, 0.0593, true
	case 12, 13: // chromaticity-derived
		y := luminanceRow(primaries)
		return y[0], y[2], true
	}
	return 0.299, 0.114, true // 5, 6 and unspecified: BT.601, what HEIF writers mean when they say nothing
}

func (m mat3) apply(v [3]float64) [3]float64 {
	return [3]float64{
		m[0][0]*v[0] + m[0][1]*v[1] + m[0][2]*v[2],
		m[1][0]*v[0] + m[1][1]*v[1] + m[1][2]*v[2],
		m[2][0]*v[0] + m[2][1]*v[1] + m[2][2]*v[2],
	}
}

func (m mat3) mul(n mat3) mat3 {
	var o mat3
	for i := 0; i < 3; i++ {
		for j := 0; j < 3; j++ {
			o[i][j] = m[i][0]*n[0][j] + m[i][1]*n[1][j] + m[i][2]*n[2][j]
		}
	}
	return o
}

func (m mat3) inverse() mat3 {
	a, b, c := m[0][0], m[0][1], m[0][2]
	d, e, f := m[1][0], m[1][1], m[1][2]
	g, h, i := m[2][0], m[2][1], m[2][2]
	det := a*(e*i-f*h) - b*(d*i-f*g) + c*(d*h-e*g)
	if det == 0 {
		return mat3{}
	}
	return mat3{
		{(e*i - f*h) / det, (c*h - b*i) / det, (b*f - c*e) / det},
		{(f*g - d*i) / det, (a*i - c*g) / det, (c*d - a*f) / det},
		{(d*h - e*g) / det, (b*g - a*h) / det, (a*e - b*d) / det},
	}
}

// nearIdentity reports whether m is the identity within tol per element.
func (m mat3) nearIdentity(tol float64) bool {
	for i := 0; i < 3; i++ {
		for j := 0; j < 3; j++ {
			want := 0.0
			if i == j {
				want = 1
			}
			if math.Abs(m[i][j]-want) > tol {
				return false
			}
		}
	}
	return true
}
