// @file transfer.go
// @description Transfer functions (H.273 code points): sRGB, gamma, linear, PQ (SMPTE ST 2084) and HLG (ARIB STD-B67),
// and the lookup tables that make them cheap per pixel.
// Used by: convert.go, tonemap.go.
package colour

import "math"

// H.273 transfer characteristics Drift treats specially; every other SDR code is decoded with the sRGB curve.
const (
	TransferGamma22 = 4
	TransferGamma28 = 5
	TransferLinear  = 8
	TransferSRGB    = 13
	TransferPQ      = 16
	TransferHLG     = 18
)

// pqPeak is the luminance PQ code value 1.0 stands for, in cd/m².
const pqPeak = 10000

// SDRWhite is the luminance HDR content's SDR reference white is mapped to (ITU-R BT.2408), in cd/m².
const SDRWhite = 203

// HLGPeak is the nominal peak luminance of an HLG display, in cd/m².
const HLGPeak = 1000

func srgbEOTF(v float64) float64 {
	if v <= 0.04045 {
		return v / 12.92
	}
	return math.Pow((v+0.055)/1.055, 2.4)
}

func srgbOETF(l float64) float64 {
	if l <= 0.0031308 {
		return l * 12.92
	}
	return 1.055*math.Pow(l, 1/2.4) - 0.055
}

const (
	pqM1 = 2610.0 / 16384
	pqM2 = 2523.0 / 4096 * 128
	pqC1 = 3424.0 / 4096
	pqC2 = 2413.0 / 4096 * 32
	pqC3 = 2392.0 / 4096 * 32
)

// pqEOTF maps a PQ code value to luminance relative to 10,000 cd/m².
func pqEOTF(v float64) float64 {
	if v <= 0 {
		return 0
	}
	p := math.Pow(v, 1/pqM2)
	return math.Pow(math.Max(p-pqC1, 0)/(pqC2-pqC3*p), 1/pqM1)
}

// pqInverse maps luminance relative to 10,000 cd/m² to a PQ code value.
func pqInverse(l float64) float64 {
	if l <= 0 {
		return 0
	}
	p := math.Pow(l, pqM1)
	return math.Pow((pqC1+pqC2*p)/(1+pqC3*p), pqM2)
}

const (
	hlgA = 0.17883277
	hlgB = 1 - 4*hlgA
	hlgC = 0.55991073 // 0.5 - a·ln(4a)
)

// hlgInverseOETF maps an HLG code value to relative scene light in [0, 1].
func hlgInverseOETF(v float64) float64 {
	if v <= 0 {
		return 0
	}
	if v <= 0.5 {
		return v * v / 3
	}
	return (math.Exp((v-hlgC)/hlgA) + hlgB) / 12
}

// decodeFunc returns the code value → linear function of an SDR or HDR transfer. HDR results are relative to
// 10,000 cd/m² (PQ) or scene light (HLG, before its OOTF).
func decodeFunc(transfer int) func(float64) float64 {
	switch transfer {
	case TransferGamma22:
		return func(v float64) float64 { return math.Pow(math.Max(v, 0), 2.2) }
	case TransferGamma28:
		return func(v float64) float64 { return math.Pow(math.Max(v, 0), 2.8) }
	case TransferLinear:
		return func(v float64) float64 { return v }
	case TransferPQ:
		return pqEOTF
	case TransferHLG:
		return hlgInverseOETF
	}
	return srgbEOTF
}

// lutSize is the number of entries of the per-channel tables; with linear interpolation they are exact to well
// under one 16-bit step.
const lutSize = 4096

// lut is a function sampled on [0, 1] with linear interpolation between samples; inputs outside are clamped.
type lut [lutSize + 1]float32

func newLUT(f func(float64) float64) *lut {
	var t lut
	for i := range t {
		t[i] = float32(f(float64(i) / lutSize))
	}
	return &t
}

func (t *lut) at(v float32) float32 {
	if !(v > 0) { // also NaN
		return t[0]
	}
	if v >= 1 {
		return t[lutSize]
	}
	x := v * lutSize
	i := int(x)
	f := x - float32(i)
	return t[i] + (t[i+1]-t[i])*f
}

// encodeTable maps linear light in [0, 1] to sRGB 8-bit values ×16, indexed by the square root of the light so the
// dark end, where the sRGB curve is steep, gets most of the entries. The four fractional bits feed the dither.
type encodeTable [lutSize + 1]uint16

func newEncodeTable() *encodeTable {
	var t encodeTable
	for i := range t {
		r := float64(i) / lutSize
		t[i] = uint16(math.Round(srgbOETF(r*r) * 255 * 16))
	}
	return &t
}

// at encodes linear light l (already within [0, 1]) to an 8-bit value plus a dither threshold in [0, 16).
func (t *encodeTable) at(l float32, threshold uint16) uint8 {
	x := sqrt32(l) * lutSize
	i := int(x)
	if i >= lutSize {
		return 255
	}
	f := x - float32(i)
	v := float32(t[i]) + float32(t[i+1]-t[i])*f
	o := (uint32(v) + uint32(threshold)) >> 4
	if o > 255 {
		return 255
	}
	return uint8(o)
}

func sqrt32(v float32) float32 {
	if v <= 0 {
		return 0
	}
	return float32(math.Sqrt(float64(v)))
}
