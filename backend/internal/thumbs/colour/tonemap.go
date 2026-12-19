// @file tonemap.go
// @description HDR to SDR: the ITU-R BT.2390 EETF (a Hermite roll-off in the PQ domain) applied to luminance, from the
// content's peak to SDR reference white, and the luminance-preserving gamut mapping that brings wide-gamut colour
// into sRGB by desaturating toward grey instead of clipping each channel (which shifts hue).
// Used by: convert.go.
package colour

import "math"

// eetf maps luminance l (cd/m²) of content peaking at srcPeak onto a display peaking at dstPeak (BT.2390 §5.4,
// black level 0). Below the knee it is the identity.
func eetf(l, srcPeak, dstPeak float64) float64 {
	if l <= 0 {
		return 0
	}
	if srcPeak <= dstPeak {
		return math.Min(l, dstPeak)
	}
	srcPQ := pqInverse(srcPeak / pqPeak)
	e1 := pqInverse(l/pqPeak) / srcPQ
	maxLum := pqInverse(dstPeak/pqPeak) / srcPQ
	ks := 1.5*maxLum - 0.5
	e2 := e1
	if e1 >= 1 {
		e2 = maxLum
	} else if e1 > ks {
		t := (e1 - ks) / (1 - ks)
		t2, t3 := t*t, t*t*t
		e2 = (2*t3-3*t2+1)*ks + (t3-2*t2+t)*(1-ks) + (-2*t3+3*t2)*maxLum
	}
	return pqEOTF(e2*srcPQ) * pqPeak
}

// toneCurve is the gain a pixel's linear light is multiplied by, as a function of its luminance (relative to
// 10,000 cd/m²), sampled on the fourth root of the luminance so the whole range from deep shadow to the peak gets
// entries. The gain also scales SDR reference white to 1.
type toneCurve struct{ gain *lut }

func newToneCurve(srcPeak float64) toneCurve {
	return toneCurve{gain: newLUT(func(r float64) float64 {
		y := r * r * r * r
		if y <= 0 {
			return pqPeak / SDRWhite
		}
		return eetf(y*pqPeak, srcPeak, SDRWhite) / (y * pqPeak) * pqPeak / SDRWhite
	})}
}

// at returns the gain for luminance y.
func (t toneCurve) at(y float32) float32 { return t.gain.at(sqrt32(sqrt32(y))) }

// hlgOOTF is the HLG reference OOTF's luminance gain at nominal peak HLGPeak (system gamma 1.2): display light =
// scene light × gain(scene luminance), relative to 10,000 cd/m².
func hlgOOTF() *lut {
	return newLUT(func(r float64) float64 {
		ys := r * r * r * r
		if ys <= 0 {
			return 0
		}
		return HLGPeak * math.Pow(ys, 0.2) / pqPeak
	})
}

// gamutMap brings linear sRGB into [0, 1] keeping luminance y: a colour outside the gamut moves toward the grey of
// the same luminance until it fits. Luminance above white becomes white.
func gamutMap(r, g, b, y float32) (float32, float32, float32) {
	if r >= 0 && g >= 0 && b >= 0 && r <= 1 && g <= 1 && b <= 1 {
		return r, g, b
	}
	if y >= 1 {
		return 1, 1, 1
	}
	if y <= 0 {
		return 0, 0, 0
	}
	t := float32(1)
	for _, c := range [3]float32{r, g, b} {
		if c > 1 {
			t = min(t, (1-y)/(c-y))
		} else if c < 0 {
			t = min(t, y/(y-c))
		}
	}
	return y + t*(r-y), y + t*(g-y), y + t*(b-y)
}
