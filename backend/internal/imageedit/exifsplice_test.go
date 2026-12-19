// @file exifsplice_test.go
// @description The EXIF splice: capture date, GPS and camera of an original (a rotated JPEG, a bare TIFF block, a WebP) survive in the edited JPEG and WebP, the orientation becomes 1, maker notes are dropped, the WebP still decodes, and PNG or EXIF-less originals pass through.
package imageedit

import (
	"bytes"
	"encoding/binary"
	"image"
	"image/color"
	"image/jpeg"
	"image/png"
	"math"
	"testing"
	"time"

	"github.com/gen2brain/webp"

	"drift/internal/extract"
)

// sampleEXIF builds an original's TIFF block: Canon camera, orientation 6, a capture date, ISO, a maker note and a GPS fix.
func sampleEXIF(order binary.ByteOrder) []byte {
	ascii := func(s string) []byte { return append([]byte(s), 0) }
	short := func(v uint16) []byte { b := make([]byte, 2); order.PutUint16(b, v); return b }
	rationals := func(vs ...uint32) []byte {
		b := make([]byte, 4*len(vs))
		for i, v := range vs {
			order.PutUint32(b[4*i:], v)
		}
		return b
	}
	ifd0 := []tiffEntry{
		{tag: 0x010F, typ: 2, count: 6, value: ascii("Canon")},
		{tag: 0x0110, typ: 2, count: 13, value: ascii("Canon EOS R5")},
		{tag: tagOrientation, typ: 3, count: 1, value: short(6)},
		{tag: 0x0111, typ: 4, count: 1, value: rationals(1234)}, // StripOffsets: must not survive
	}
	exif := []tiffEntry{
		{tag: 0x9003, typ: 2, count: 20, value: ascii("2025:07:14 09:30:00")},
		{tag: 0x8827, typ: 3, count: 1, value: short(400)},
		{tag: tagMakerNote, typ: 7, count: 64, value: bytes.Repeat([]byte{7}, 64)},
	}
	gps := []tiffEntry{
		{tag: 1, typ: 2, count: 2, value: ascii("N")},
		{tag: 2, typ: 5, count: 3, value: rationals(52, 1, 22, 1, 0, 1)},
		{tag: 3, typ: 2, count: 2, value: ascii("E")},
		{tag: 4, typ: 5, count: 3, value: rationals(4, 1, 54, 1, 0, 1)},
	}
	return writeTIFF(order, ifd0, exif, gps)
}

func jpegWith(tiff []byte, img image.Image) []byte {
	var plain bytes.Buffer
	_ = jpeg.Encode(&plain, img, &jpeg.Options{Quality: 90})
	if tiff == nil {
		return plain.Bytes()
	}
	out, err := spliceJPEG(plain.Bytes(), tiff)
	if err != nil {
		panic(err)
	}
	return out
}

func picture() image.Image {
	img := image.NewNRGBA(image.Rect(0, 0, 24, 16))
	for i := range img.Pix {
		img.Pix[i] = uint8(i * 7)
	}
	img.SetNRGBA(0, 0, color.NRGBA{255, 0, 0, 255})
	return img
}

// checkSpliced asserts that the picture carries the sample's date, place and camera, upright and without the maker note.
func checkSpliced(t *testing.T, out []byte) {
	t.Helper()
	if got := extract.ImageTakenAt(out); got.IsZero() || got.Format(time.DateTime) != "2025-07-14 09:30:00" {
		t.Errorf("takenAt = %v", got)
	}
	pos, ok := extract.ImagePosition(out)
	if !ok || math.Abs(pos.Lat-(52+22.0/60)) > 1e-6 || math.Abs(pos.Lon-(4+54.0/60)) > 1e-6 {
		t.Errorf("position = %+v, %v", pos, ok)
	}
	if facts := extract.ImageFacts(out); facts["camera"] != "Canon EOS R5" || facts["iso"] != 400 {
		t.Errorf("facts = %v", facts)
	}
	blocks := extract.TIFFBlocks(out)
	if len(blocks) == 0 {
		t.Fatal("no EXIF in the result")
	}
	tiff := blocks[0]
	var order binary.ByteOrder = binary.LittleEndian
	if tiff[0] == 'M' {
		order = binary.BigEndian
	}
	ifd0 := readEntries(tiff, int(order.Uint32(tiff[4:])), order)
	orientation := -1
	for _, e := range ifd0 {
		switch e.tag {
		case tagOrientation:
			orientation = int(order.Uint16(e.value))
		case 0x0111:
			t.Error("StripOffsets survived")
		}
	}
	if orientation != 1 {
		t.Errorf("orientation = %d, want 1", orientation)
	}
	if at, ok := pointer(ifd0, tagExifIFD, order); ok {
		for _, e := range readEntries(tiff, at, order) {
			if e.tag == tagMakerNote {
				t.Error("the maker note survived")
			}
		}
	}
}

func TestSpliceIntoJPEG(t *testing.T) {
	for _, order := range []binary.ByteOrder{binary.BigEndian, binary.LittleEndian} {
		original := jpegWith(sampleEXIF(order), picture())
		// The browser's JPEG carries JFIF and no EXIF; a stale Exif segment is replaced, not doubled.
		rendered := jpegWith(nil, picture())
		out := spliceEXIF("image/jpeg", rendered, original)
		checkSpliced(t, out)
		if _, err := jpeg.Decode(bytes.NewReader(out)); err != nil {
			t.Fatalf("the spliced JPEG does not decode: %v", err)
		}
		again := spliceEXIF("image/jpeg", out, original)
		if n := bytes.Count(again, []byte("Exif\x00\x00")); n != 1 {
			t.Errorf("%d Exif segments after a second splice, want 1", n)
		}
	}
}

func TestSpliceFromATIFFStructuredOriginal(t *testing.T) {
	// A raw is a TIFF container: the block is the file itself.
	out := spliceEXIF("image/jpeg", jpegWith(nil, picture()), sampleEXIF(binary.LittleEndian))
	checkSpliced(t, out)
}

func TestSpliceIntoWebP(t *testing.T) {
	for name, opts := range map[string]webp.Options{"lossy": {Quality: 80}, "lossless": {Lossless: true}} {
		t.Run(name, func(t *testing.T) {
			var rendered bytes.Buffer
			if err := webp.Encode(&rendered, picture(), opts); err != nil {
				t.Fatal(err)
			}
			out := spliceEXIF("image/webp", rendered.Bytes(), jpegWith(sampleEXIF(binary.BigEndian), picture()))
			if string(out[12:16]) != "VP8X" || out[20]&webpFlagEXIF == 0 {
				t.Fatalf("no extended header with the EXIF flag: %q", out[12:16])
			}
			checkSpliced(t, out)
			img, err := webp.Decode(bytes.NewReader(out))
			if err != nil {
				t.Fatalf("the spliced WebP does not decode: %v", err)
			}
			if b := img.Bounds(); b.Dx() != 24 || b.Dy() != 16 {
				t.Errorf("size %v", b)
			}
			// A WebP original works as the source too, and an extended WebP takes a second splice.
			twice := spliceEXIF("image/webp", out, out)
			checkSpliced(t, twice)
			if n := bytes.Count(twice, []byte("EXIF")); n != 1 {
				t.Errorf("%d EXIF chunks, want 1", n)
			}
		})
	}
}

func TestSplicePassesThroughWhatItCannotUse(t *testing.T) {
	var p bytes.Buffer
	_ = png.Encode(&p, picture())
	original := jpegWith(sampleEXIF(binary.BigEndian), picture())
	if out := spliceEXIF("image/png", p.Bytes(), original); !bytes.Equal(out, p.Bytes()) {
		t.Error("a PNG was changed")
	}
	rendered := jpegWith(nil, picture())
	if out := spliceEXIF("image/jpeg", rendered, jpegWith(nil, picture())); !bytes.Equal(out, rendered) {
		t.Error("an original without EXIF changed the picture")
	}
	if out := spliceEXIF("image/jpeg", []byte("not a jpeg"), original); string(out) != "not a jpeg" {
		t.Error("garbage was changed")
	}
}

// TestSpliceFromACanonRawKeepsDateAndPlaceFromTheLaterBlocks: a CR3 holds the camera in CMT1, the Exif tags in CMT2 and
// the GPS tags in CMT4, each as its own TIFF block with the tags in its IFD0.
func TestSpliceFromACanonRawKeepsDateAndPlaceFromTheLaterBlocks(t *testing.T) {
	order := binary.LittleEndian
	ascii := func(s string) []byte { return append([]byte(s), 0) }
	short := func(v uint16) []byte { b := make([]byte, 2); order.PutUint16(b, v); return b }
	rationals := func(vs ...uint32) []byte {
		b := make([]byte, 4*len(vs))
		for i, v := range vs {
			order.PutUint32(b[4*i:], v)
		}
		return b
	}
	cmt1 := writeTIFF(order, []tiffEntry{
		{tag: 0x010F, typ: 2, count: 6, value: ascii("Canon")},
		{tag: 0x0110, typ: 2, count: 13, value: ascii("Canon EOS R5")},
	}, nil, nil)
	cmt2 := writeTIFF(order, []tiffEntry{
		{tag: 0x9003, typ: 2, count: 20, value: ascii("2025:07:14 09:30:00")},
		{tag: 0x9011, typ: 2, count: 7, value: ascii("+02:00")},
		{tag: 0x8827, typ: 3, count: 1, value: short(400)},
	}, nil, nil)
	cmt4 := writeTIFF(order, []tiffEntry{
		{tag: 1, typ: 2, count: 2, value: ascii("N")},
		{tag: 2, typ: 5, count: 3, value: rationals(52, 1, 22, 1, 0, 1)},
		{tag: 3, typ: 2, count: 2, value: ascii("E")},
		{tag: 4, typ: 5, count: 3, value: rationals(4, 1, 54, 1, 0, 1)},
	}, nil, nil)
	head := append([]byte("\x00\x00\x00\x18ftypcrx \x00\x00\x00\x01"), cmt1...)
	head = append(head, cmt2...)
	head = append(head, cmt4...)

	out := spliceEXIF("image/jpeg", jpegWith(nil, picture()), head)
	taken := extract.ImageTaken(out)
	if !taken.HasOffset || taken.Offset != 120 || taken.At.Format(time.DateTime) != "2025-07-14 07:30:00" {
		t.Errorf("taken = %+v, want 09:30 at +02:00", taken)
	}
	pos, ok := extract.ImagePosition(out)
	if !ok || math.Abs(pos.Lat-(52+22.0/60)) > 1e-6 {
		t.Errorf("position = %+v, %v", pos, ok)
	}
	if facts := extract.ImageFacts(out); facts["camera"] != "Canon EOS R5" || facts["iso"] != 400 {
		t.Errorf("facts = %v", facts)
	}
}
