// @file colour_test.go
// @description Unit tests of the colour pipeline: transfer functions, the BT.2390 EETF, the tone-mapped values of HDR
// greys, luminance-preserving gamut mapping, ICC matrix/TRC parsing (a Display P3 profile built here) and the
// converter's fast path. Reference values for Display P3 come from littleCMS (the in-gamut patches of the fixtures).
package colour

import (
	"encoding/binary"
	"image"
	"math"
	"testing"
)

func near(a, b, tol float64) bool { return math.Abs(a-b) <= tol }

func TestTransferFunctionsRoundTrip(t *testing.T) {
	for _, v := range []float64{0, 0.001, 0.01, 0.1, 0.5, 0.9, 1} {
		if got := pqEOTF(pqInverse(v)); !near(got, v, 1e-9+v*1e-6) {
			t.Errorf("PQ round trip of %v = %v", v, got)
		}
		if got := srgbEOTF(srgbOETF(v)); !near(got, v, 1e-9) {
			t.Errorf("sRGB round trip of %v = %v", v, got)
		}
	}
	// Reference points: PQ 0.5081 is 100 cd/m², 0.7518 is 1000; HLG 0.5 is 1/12 of scene peak.
	if l := pqEOTF(0.508078) * pqPeak; !near(l, 100, 0.05) {
		t.Errorf("PQ 0.5081 = %v cd/m²", l)
	}
	if l := pqEOTF(0.751827) * pqPeak; !near(l, 1000, 0.5) {
		t.Errorf("PQ 0.7518 = %v cd/m²", l)
	}
	if e := hlgInverseOETF(0.5); !near(e, 1.0/12, 1e-9) {
		t.Errorf("HLG 0.5 = %v", e)
	}
	if e := hlgInverseOETF(1); !near(e, 1, 1e-6) {
		t.Errorf("HLG 1 = %v", e)
	}
}

func TestEETF(t *testing.T) {
	// Below the knee the curve is the identity; the source peak lands on the target peak; it never decreases.
	for _, l := range []float64{0, 1, 10, 50, 80} {
		if got := eetf(l, 1000, SDRWhite); !near(got, l, l*1e-6+1e-9) {
			t.Errorf("eetf(%v) = %v, want the identity below the knee", l, got)
		}
	}
	if got := eetf(1000, 1000, SDRWhite); !near(got, SDRWhite, 0.01) {
		t.Errorf("eetf(peak) = %v, want %v", got, SDRWhite)
	}
	if got := eetf(4000, 1000, SDRWhite); !near(got, SDRWhite, 0.01) {
		t.Errorf("eetf(above peak) = %v, want %v", got, SDRWhite)
	}
	prev := 0.0
	for l := 0.0; l <= 1000; l += 2.5 {
		v := eetf(l, 1000, SDRWhite)
		if v < prev-1e-9 || v > SDRWhite+1e-9 {
			t.Fatalf("eetf(%v) = %v after %v", l, v, prev)
		}
		prev = v
	}
	if got := eetf(150, 200, SDRWhite); got != 150 {
		t.Errorf("content below the target needs no roll-off, got %v", got)
	}
}

// pixel8 converts a grey code value with the converter and returns the sRGB grey it becomes.
func pixel8(c *Converter, v float64) uint8 {
	r, _, _ := c.pixel(float32(v), float32(v), float32(v), 1, 1)
	return r
}

func TestHDRGreysToneMapped(t *testing.T) {
	pq := NewConverter(Description{Transfer: TransferPQ, Primaries: PrimariesBT2020, Matrix: 9, Bits: 10, MaxCLL: 1000})
	hlg := NewConverter(Description{Transfer: TransferHLG, Primaries: PrimariesBT2020, Matrix: 9, Bits: 10})
	// 100 cd/m² sits at the knee (≈ 0.49 of SDR white: sRGB 185); SDR reference white (203) rolls off to 0.78
	// (sRGB 228); the stated peak reaches white. The dither moves a value by at most one step.
	for _, c := range []struct {
		nits float64
		want uint8
	}{{0, 0}, {10, 62}, {100, 185}, {203, 228}, {1000, 255}, {4000, 255}} {
		if got := int(pixel8(pq, pqInverse(c.nits/pqPeak))); got < int(c.want)-1 || got > int(c.want)+1 {
			t.Errorf("PQ %v cd/m² → %d, want %d", c.nits, got, c.want)
		}
	}
	// HLG reference white (signal 0.75) is 203 cd/m² on its 1000 cd/m² reference display: the same grey as PQ's.
	if got := pixel8(hlg, 0.75); got < 227 || got > 229 {
		t.Errorf("HLG reference white → %d, want 228", got)
	}
	if got := pixel8(hlg, 1); got != 255 {
		t.Errorf("HLG peak → %d", got)
	}
}

func TestGamutMapKeepsLuminanceAndHue(t *testing.T) {
	y := func(r, g, b float32) float32 { return 0.2126*r + 0.7152*g + 0.0722*b }
	// In gamut: untouched.
	if r, g, b := gamutMap(0.2, 0.5, 0.9, y(0.2, 0.5, 0.9)); r != 0.2 || g != 0.5 || b != 0.9 {
		t.Errorf("in-gamut colour moved to %v %v %v", r, g, b)
	}
	// BT.2020 red in linear sRGB has negative green and blue: mapped, it keeps its luminance and stays red.
	r0, g0, b0 := float32(0.8136), float32(-0.061), float32(-0.0089)
	r, g, b := gamutMap(r0, g0, b0, y(r0, g0, b0))
	if r < 0 || g < 0 || b < 0 || r > 1 || g > 1 || b > 1 {
		t.Fatalf("mapped colour %v %v %v is outside the gamut", r, g, b)
	}
	if math.Abs(float64(y(r, g, b)-y(r0, g0, b0))) > 1e-5 {
		t.Errorf("luminance moved from %v to %v", y(r0, g0, b0), y(r, g, b))
	}
	if !(r > 4*g && r > 4*b) {
		t.Errorf("red became %v %v %v", r, g, b)
	}
	if r, g, b := gamutMap(2, 2, 1.5, 1.9); r != 1 || g != 1 || b != 1 {
		t.Errorf("brighter than white → %v %v %v, want white", r, g, b)
	}
}

// displayP3ICC builds a v2 matrix/TRC Display P3 profile: P3 primaries, D65 adapted to D50, the sRGB curve.
func displayP3ICC(curve []byte) []byte {
	p := knownPrimaries[PrimariesP3D65]
	m := adapt(whiteD65, whiteD50).mul(p.toXYZ())
	s15 := func(v float64) []byte { return binary.BigEndian.AppendUint32(nil, uint32(int32(math.Round(v*65536)))) }
	xyzTag := func(col int) []byte {
		out := append([]byte("XYZ "), 0, 0, 0, 0)
		for i := 0; i < 3; i++ {
			out = append(out, s15(m[i][col])...)
		}
		return out
	}
	tags := []struct {
		sig  string
		data []byte
	}{{"rXYZ", xyzTag(0)}, {"gXYZ", xyzTag(1)}, {"bXYZ", xyzTag(2)}, {"rTRC", curve}, {"gTRC", curve}, {"bTRC", curve}}
	head := make([]byte, 128)
	copy(head[12:], "mntrRGB XYZ ")
	copy(head[36:], "acsp")
	table := binary.BigEndian.AppendUint32(nil, uint32(len(tags)))
	var body []byte
	offset := 128 + 4 + 12*len(tags)
	for _, tag := range tags {
		table = append(table, tag.sig...)
		table = binary.BigEndian.AppendUint32(table, uint32(offset+len(body)))
		table = binary.BigEndian.AppendUint32(table, uint32(len(tag.data)))
		body = append(body, tag.data...)
		for len(body)%4 != 0 {
			body = append(body, 0)
		}
	}
	out := append(append(head, table...), body...)
	binary.BigEndian.PutUint32(out, uint32(len(out)))
	return out
}

func srgbPara() []byte {
	out := append([]byte("para"), 0, 0, 0, 0, 0, 3, 0, 0)
	for _, v := range []float64{2.4, 1 / 1.055, 0.055 / 1.055, 1 / 12.92, 0.04045} {
		out = binary.BigEndian.AppendUint32(out, uint32(int32(math.Round(v*65536))))
	}
	return out
}

func TestDisplayP3ProfileToSRGB(t *testing.T) {
	c := NewConverter(Description{ICC: displayP3ICC(srgbPara())})
	if c.Identity() {
		t.Fatal("a Display P3 profile was taken for sRGB")
	}
	// littleCMS converts these Display P3 colours (all inside sRGB) to the sRGB values on the right.
	for _, tc := range []struct{ in, want [3]uint8 }{
		{[3]uint8{128, 128, 128}, [3]uint8{128, 128, 128}},
		{[3]uint8{200, 120, 80}, [3]uint8{212, 115, 71}},
		{[3]uint8{40, 90, 200}, [3]uint8{8, 92, 207}},
		{[3]uint8{90, 160, 60}, [3]uint8{61, 162, 40}},
		{[3]uint8{255, 255, 255}, [3]uint8{255, 255, 255}},
	} {
		img := image.NewNRGBA(image.Rect(0, 0, 1, 1))
		copy(img.Pix, []uint8{tc.in[0], tc.in[1], tc.in[2], 255})
		out := c.ConvertImage(img).Pix
		for i := 0; i < 3; i++ {
			if d := int(out[i]) - int(tc.want[i]); d < -2 || d > 2 {
				t.Errorf("P3 %v → %v, want %v", tc.in, out[:3], tc.want)
				break
			}
		}
	}
	// P3's red is outside sRGB: it becomes the most saturated sRGB red of its luminance, not a clipped (255, 0, 0).
	img := image.NewNRGBA(image.Rect(0, 0, 1, 1))
	copy(img.Pix, []uint8{255, 0, 0, 255})
	if out := c.ConvertImage(img).Pix; out[0] != 255 || out[1] > 60 || out[2] > 60 || out[3] != 255 {
		t.Errorf("P3 red → %v", out)
	}
}

func TestProfilesThatChangeNothing(t *testing.T) {
	gammaCurve := append([]byte("curv"), 0, 0, 0, 0, 0, 0, 0, 1, 2, 0x33) // gamma 2.2
	for name, d := range map[string]Description{
		"no profile":     {},
		"broken profile": {ICC: []byte("not an ICC profile")},
		"sRGB nclx":      {Primaries: PrimariesBT709, Transfer: TransferSRGB},
	} {
		if !NewConverter(d).Identity() {
			t.Errorf("%s: not the fast path", name)
		}
	}
	if NewConverter(Description{ICC: displayP3ICC(gammaCurve)}).Identity() {
		t.Error("a P3 gamma 2.2 profile was taken for sRGB")
	}
	if NewConverter(Description{Primaries: PrimariesP3D65, Transfer: TransferSRGB}).Identity() {
		t.Error("P3 nclx was taken for sRGB")
	}
}

func TestCurveTags(t *testing.T) {
	table := append([]byte("curv"), 0, 0, 0, 0, 0, 0, 0, 3, 0, 0, 0x80, 0, 0xFF, 0xFF)
	f, ok := curveTag(table)
	if !ok || !near(f(0.25), 0.25, 0.01) || !near(f(1), 1, 1e-6) {
		t.Errorf("table curve: ok %v f(0.25) = %v", ok, f(0.25))
	}
	linear, ok := curveTag(append([]byte("curv"), 0, 0, 0, 0, 0, 0, 0, 0))
	if !ok || linear(0.3) != 0.3 {
		t.Error("an empty curv is the identity")
	}
	para, ok := curveTag(srgbPara())
	if !ok || !near(para(0.5), srgbEOTF(0.5), 1e-4) {
		t.Errorf("sRGB para curve f(0.5) = %v", para(0.5))
	}
	if _, ok := curveTag([]byte("para\x00\x00\x00\x00\x00\x09\x00\x00")); ok {
		t.Error("an unknown parametric function type was accepted")
	}
}

func TestYCbCrPlanes(t *testing.T) {
	// A 2x2 4:2:0 picture at 10 bits, full range BT.709: white and black luma with neutral chroma.
	c := NewConverter(Description{Matrix: 1, Primaries: 1, Transfer: 1, FullRange: true, Bits: 10})
	le := func(v ...uint16) []byte {
		var b []byte
		for _, x := range v {
			b = binary.LittleEndian.AppendUint16(b, x)
		}
		return b
	}
	dst := image.NewNRGBA(image.Rect(0, 0, 2, 2))
	c.ConvertPlanes(dst, image.Point{}, Planes{Width: 2, Height: 2, Chroma: 1, Bits: 10,
		Y: le(1023, 0, 0, 1023), Cb: le(512), Cr: le(512), StrideY: 4, StrideC: 2})
	if p := dst.Pix; p[0] < 254 || p[4] > 1 || p[8] > 1 || p[12] < 254 || p[3] != 255 {
		t.Errorf("pixels %v", p)
	}
	// Limited-range 8-bit BT.601 red.
	c = NewConverter(Description{Matrix: 6, Primaries: 1, Transfer: 13})
	dst = image.NewNRGBA(image.Rect(0, 0, 1, 1))
	c.ConvertPlanes(dst, image.Point{}, Planes{Width: 1, Height: 1, Chroma: 3, Bits: 8, Y: []byte{81}, Cb: []byte{90}, Cr: []byte{240}, StrideY: 1, StrideC: 1})
	if p := dst.Pix; p[0] < 250 || p[1] > 4 || p[2] > 4 {
		t.Errorf("BT.601 red → %v", p[:3])
	}
}
