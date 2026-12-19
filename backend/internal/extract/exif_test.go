// @file exif_test.go
// @description Tests the camera facts read from EXIF: camera, lens, ISO, aperture, shutter and focal length from a JPEG, from a raw TIFF container (including the Olympus and Panasonic header variants), the way make and model are joined, and that photos without them give nothing.
package extract_test

import (
	"bytes"
	"encoding/binary"
	"reflect"
	"testing"

	"drift/internal/extract"
)

// cameraTIFF builds a TIFF block with Make, Model and an Exif IFD holding the shooting facts.
func cameraTIFF(order binary.ByteOrder, magic, maker, model, lens string, iso uint16, fnum, exposure, focal [2]uint32) []byte {
	var strs []byte
	data := make([]byte, 8+2+3*12+4+2+5*12+4) // header, IFD0 (3 entries), Exif IFD (5 entries)
	copy(data, magic)
	order.PutUint32(data[4:], 8)
	ifd0, exifIFD := 8, 8+2+3*12+4
	put := func(at int, tag, typ uint16, count, value uint32) {
		order.PutUint16(data[at:], tag)
		order.PutUint16(data[at+2:], typ)
		order.PutUint32(data[at+4:], count)
		order.PutUint32(data[at+8:], value)
	}
	text := func(s string) (count, offset uint32) {
		if len(s)+1 <= 4 { // short text lives in the value field itself
			var inline [4]byte
			copy(inline[:], s)
			return uint32(len(s) + 1), binary.BigEndian.Uint32(inline[:]) // the four bytes are copied as they are, so the order is the byte order of the bytes
		}
		offset = uint32(len(data) + len(strs))
		strs = append(strs, []byte(s+"\x00")...)
		return uint32(len(s) + 1), offset
	}
	rational := func(r [2]uint32) uint32 {
		offset := uint32(len(data) + len(strs))
		pair := make([]byte, 8)
		order.PutUint32(pair, r[0])
		order.PutUint32(pair[4:], r[1])
		strs = append(strs, pair...)
		return offset
	}
	order.PutUint16(data[ifd0:], 3)
	c, o := text(maker)
	put(ifd0+2, 0x010F, 2, c, o)
	c, o = text(model)
	put(ifd0+2+12, 0x0110, 2, c, o)
	put(ifd0+2+24, 0x8769, 4, 1, uint32(exifIFD))
	order.PutUint16(data[exifIFD:], 5)
	put(exifIFD+2, 0x829A, 5, 1, rational(exposure))
	put(exifIFD+2+12, 0x829D, 5, 1, rational(fnum))
	data[exifIFD+2+24] = 0
	put(exifIFD+2+24, 0x8827, 3, 1, 0)
	order.PutUint16(data[exifIFD+2+24+8:], iso)
	put(exifIFD+2+36, 0x920A, 5, 1, rational(focal))
	c, o = text(lens)
	put(exifIFD+2+48, 0xA434, 2, c, o)
	return append(data, strs...)
}

func jpegWithEXIF(tiff []byte) []byte {
	app1 := append([]byte("Exif\x00\x00"), tiff...)
	var out bytes.Buffer
	out.Write([]byte{0xFF, 0xD8, 0xFF, 0xE1})
	_ = binary.Write(&out, binary.BigEndian, uint16(len(app1)+2))
	out.Write(app1)
	out.Write([]byte{0xFF, 0xD9})
	return out.Bytes()
}

func TestImageFacts(t *testing.T) {
	want := map[string]any{"camera": "Canon EOS R5", "lens": "RF24-70mm F2.8 L IS USM", "iso": 400, "aperture": 2.8, "shutter": "1/250", "focalLength": 50.0}
	tiff := cameraTIFF(binary.BigEndian, "MM\x00\x2a", "Canon", "Canon EOS R5", "RF24-70mm F2.8 L IS USM", 400, [2]uint32{28, 10}, [2]uint32{1, 250}, [2]uint32{50, 1})
	if got := extract.ImageFacts(jpegWithEXIF(tiff)); !reflect.DeepEqual(got, want) {
		t.Errorf("JPEG: %v, want %v", got, want)
	}
	// The same block as a raw container, with Olympus' and Panasonic's header variants.
	for _, magic := range []string{"II\x2a\x00", "IIRO", "IIU\x00"} {
		raw := cameraTIFF(binary.LittleEndian, magic, "OLYMPUS", "E-M1", "", 200, [2]uint32{40, 10}, [2]uint32{4, 1}, [2]uint32{125, 10})
		got := extract.ImageFacts(raw)
		if got["camera"] != "OLYMPUS E-M1" || got["shutter"] != "4" || got["aperture"] != 4.0 || got["focalLength"] != 12.5 || got["iso"] != 200 {
			t.Errorf("raw %q: %v", magic, got)
		}
		if _, has := got["lens"]; has {
			t.Errorf("raw %q: an empty lens must be left out: %v", magic, got)
		}
	}
}

func TestImageFactsNeedAnExifBlock(t *testing.T) {
	for _, junk := range [][]byte{nil, []byte("not an image"), {0xFF, 0xD8, 0xFF, 0xD9}} {
		if got := extract.ImageFacts(junk); got != nil {
			t.Errorf("%q gave %v", junk, got)
		}
	}
}
