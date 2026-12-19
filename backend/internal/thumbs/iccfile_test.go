// @file iccfile_test.go
// @description Tests the embedded-profile readers on files built here: a PNG with an iCCP chunk, a VP8X WebP with an ICCP chunk and a TIFF with tag 34675, each carrying a Display P3 profile, must come out more saturated in sRGB than the same pixels untagged; damaged, oversized and truncated profiles must leave the picture as sRGB without an error.
package thumbs

import (
	"bytes"
	"compress/zlib"
	"encoding/binary"
	"hash/crc32"
	"image"
	"image/color"
	"image/png"
	"math"
	"testing"

	"github.com/gen2brain/webp"
	"golang.org/x/image/tiff"
)

// p3Profile is a v2 matrix/TRC Display P3 profile (D50-adapted primaries, the sRGB curve).
func p3Profile() []byte {
	cols := [3][3]float64{{0.5151, 0.2412, -0.0011}, {0.2920, 0.6922, 0.0419}, {0.1571, 0.0666, 0.7841}}
	s15 := func(v float64) []byte { return binary.BigEndian.AppendUint32(nil, uint32(int32(math.Round(v*65536)))) }
	xyz := func(c [3]float64) []byte {
		out := append([]byte("XYZ "), 0, 0, 0, 0)
		for _, v := range c {
			out = append(out, s15(v)...)
		}
		return out
	}
	curve := append([]byte("para"), 0, 0, 0, 0, 0, 3, 0, 0)
	for _, v := range []float64{2.4, 1 / 1.055, 0.055 / 1.055, 1 / 12.92, 0.04045} {
		curve = append(curve, s15(v)...)
	}
	tags := []struct {
		sig  string
		data []byte
	}{{"rXYZ", xyz(cols[0])}, {"gXYZ", xyz(cols[1])}, {"bXYZ", xyz(cols[2])}, {"rTRC", curve}, {"gTRC", curve}, {"bTRC", curve}}
	head := make([]byte, 128)
	copy(head[12:], "mntrRGB XYZ ")
	copy(head[36:], "acsp")
	table := binary.BigEndian.AppendUint32(nil, uint32(len(tags)))
	var body []byte
	offset := 128 + 4 + 12*len(tags)
	for _, tg := range tags {
		table = append(table, tg.sig...)
		table = binary.BigEndian.AppendUint32(table, uint32(offset+len(body)))
		table = binary.BigEndian.AppendUint32(table, uint32(len(tg.data)))
		body = append(body, tg.data...)
		for len(body)%4 != 0 {
			body = append(body, 0)
		}
	}
	out := append(append(head, table...), body...)
	binary.BigEndian.PutUint32(out, uint32(len(out)))
	return out
}

// p3Red is a saturated patch; read as Display P3 it is more saturated than the same numbers read as sRGB.
func p3Red() *image.NRGBA {
	img := image.NewNRGBA(image.Rect(0, 0, 16, 16))
	for i := 0; i < len(img.Pix); i += 4 {
		copy(img.Pix[i:], []uint8{220, 60, 60, 255})
	}
	return img
}

func pngChunk(typ string, data []byte) []byte {
	out := binary.BigEndian.AppendUint32(nil, uint32(len(data)))
	out = append(out, typ...)
	out = append(out, data...)
	return binary.BigEndian.AppendUint32(out, crc32.ChecksumIEEE(append([]byte(typ), data...)))
}

func plainPNG(t *testing.T) []byte {
	t.Helper()
	var buf bytes.Buffer
	if err := png.Encode(&buf, p3Red()); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

// pngWith inserts an iCCP chunk with the given payload after the signature and IHDR.
func pngWith(t *testing.T, payload []byte) []byte {
	t.Helper()
	b := plainPNG(t)
	at := 8 + 12 + 13 // signature, IHDR chunk
	return append(append(append([]byte{}, b[:at]...), pngChunk("iCCP", payload)...), b[at:]...)
}

func iccpPayload(icc []byte) []byte {
	var z bytes.Buffer
	zw := zlib.NewWriter(&z)
	_, _ = zw.Write(icc)
	_ = zw.Close()
	return append([]byte("Display P3\x00\x00"), z.Bytes()...)
}

// webpWith makes a lossless VP8X WebP, with an ICCP chunk when icc is not nil.
func webpWith(t *testing.T, icc []byte) []byte {
	t.Helper()
	var buf bytes.Buffer
	if err := webp.Encode(&buf, p3Red(), webp.Options{Lossless: true}); err != nil {
		t.Fatal(err)
	}
	src := buf.Bytes() // RIFF size WEBP VP8L ...
	chunk := func(fourcc string, data []byte) []byte {
		out := append([]byte(fourcc), binary.LittleEndian.AppendUint32(nil, uint32(len(data)))...)
		out = append(out, data...)
		if len(data)%2 == 1 {
			out = append(out, 0)
		}
		return out
	}
	vp8x := make([]byte, 10)
	vp8x[0] = 0x20                              // ICC flag
	binary.LittleEndian.PutUint16(vp8x[4:], 15) // canvas width - 1 (24 bits)
	binary.LittleEndian.PutUint16(vp8x[7:], 15)
	body := append([]byte("WEBP"), chunk("VP8X", vp8x)...)
	if icc != nil {
		body = append(body, chunk("ICCP", icc)...)
	}
	body = append(body, src[12:]...)
	return append(append([]byte("RIFF"), binary.LittleEndian.AppendUint32(nil, uint32(len(body)))...), body...)
}

func plainTIFF(t *testing.T) []byte {
	t.Helper()
	var buf bytes.Buffer
	if err := tiff.Encode(&buf, p3Red(), &tiff.Options{Compression: tiff.Uncompressed}); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

// tiffWith appends the profile and a copy of the first directory with tag 34675 to a TIFF.
func tiffWith(t *testing.T, icc []byte) []byte {
	t.Helper()
	orig := plainTIFF(t)
	b := append([]byte{}, orig...)
	le := binary.LittleEndian
	if string(b[:2]) != "II" {
		t.Fatal("expected a little-endian TIFF")
	}
	ifd := int(le.Uint32(b[4:]))
	n := int(le.Uint16(b[ifd:]))
	iccAt := len(b)
	b = append(b, icc...)
	for len(b)%2 != 0 {
		b = append(b, 0)
	}
	newIFD := len(b)
	b = le.AppendUint16(b, uint16(n+1))
	b = append(b, orig[ifd+2:ifd+2+12*n]...)
	b = le.AppendUint16(b, 34675)
	b = le.AppendUint16(b, 7)
	b = le.AppendUint32(b, uint32(len(icc)))
	b = le.AppendUint32(b, uint32(iccAt))
	b = le.AppendUint32(b, 0)
	le.PutUint32(b[4:], uint32(newIFD))
	return b
}

// spread is how far the red channel is above the others in the middle of the decoded picture.
func spread(t *testing.T, name, mime string, data []byte) int {
	t.Helper()
	img, err := decodeImage(writeFile(t, name, data), mime)
	if err != nil {
		t.Fatalf("decode %s: %v", mime, err)
	}
	c := color.NRGBAModel.Convert(img.At(8, 8)).(color.NRGBA)
	return int(c.R) - int(min(c.G, c.B))
}

func TestEmbeddedProfilesAreHonoured(t *testing.T) {
	p3 := p3Profile()
	for _, tc := range []struct {
		name, mime    string
		tagged, plain []byte
	}{
		{"a.png", "image/png", pngWith(t, iccpPayload(p3)), plainPNG(t)},
		{"a.webp", "image/webp", webpWith(t, p3), webpWith(t, nil)},
		{"a.tiff", "image/tiff", tiffWith(t, p3), plainTIFF(t)},
	} {
		plain := spread(t, tc.name, tc.mime, tc.plain)
		tagged := spread(t, tc.name, tc.mime, tc.tagged)
		if tagged <= plain+10 {
			t.Errorf("%s: saturation with the P3 profile is %d, untagged %d; want clearly more", tc.name, tagged, plain)
		}
	}
}

func TestDamagedEmbeddedProfilesFallBackToSRGB(t *testing.T) {
	p3 := p3Profile()
	good := iccpPayload(p3)
	want := spread(t, "plain.png", "image/png", plainPNG(t))
	for name, payload := range map[string][]byte{
		"truncated zlib": good[:len(good)-20],
		"not zlib":       append([]byte("Bad\x00\x00"), bytes.Repeat([]byte{0xAB}, 64)...),
		"no NUL":         bytes.Repeat([]byte("x"), 40),
		"method 7":       append([]byte("P3\x00\x07"), good[len("Display P3\x00\x00"):]...),
		"junk profile":   iccpPayload(bytes.Repeat([]byte{1}, 300)),
	} {
		if got := spread(t, "bad.png", "image/png", pngWith(t, payload)); got != want {
			t.Errorf("png %s: spread %d, want sRGB's %d", name, got, want)
		}
	}
	if icc := pngICC(bytes.NewReader(pngWith(t, iccpPayload(bytes.Repeat([]byte{0}, maxICCBytes+1))))); icc != nil {
		t.Error("an oversized unpacked profile was returned")
	}
	if got, plain := spread(t, "bad.webp", "image/webp", webpWith(t, []byte("not a profile"))), spread(t, "plain.webp", "image/webp", webpWith(t, nil)); got != plain {
		t.Errorf("webp with a junk profile: spread %d, want %d", got, plain)
	}
	tf := tiffWith(t, p3)
	if tiffICC(bytes.NewReader(tf[:40])) != nil || tiffICC(bytes.NewReader(tf[:len(tf)-30])) != nil {
		t.Error("a truncated TIFF returned a profile")
	}
	if webpICC(bytes.NewReader(webpWith(t, p3)[:60])) != nil {
		t.Error("a truncated WebP returned a profile")
	}
}
