// @file raw_test.go
// @description Tests the camera raw preview finder on files built in the test: TIFF-structured raws (a lossless raw stream that must be skipped, a thumbnail and a larger preview, big and little endian, Panasonic's private tag, orientation), Canon CR3 boxes, Fujifilm RAF headers, and files with no preview.
package thumbs

import (
	"bytes"
	"context"
	"encoding/binary"
	"image"
	"image/jpeg"
	"testing"
)

// jpegBytes is a baseline JPEG of the given size.
func jpegBytes(t testing.TB, w, h int) []byte {
	t.Helper()
	var buf bytes.Buffer
	if err := jpeg.Encode(&buf, gradientImage(w, h), &jpeg.Options{Quality: 80}); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

// losslessJPEG is the start of a JPEG whose frame is SOF3 (lossless), as the sensor data of CR2 and DNG files is: not decodable here.
func losslessJPEG(size int) []byte {
	b := []byte{0xFF, 0xD8, 0xFF, 0xC3, 0x00, 0x0B, 0x08, 0x00, 0x10, 0x00, 0x10, 0x01, 0x01, 0x11, 0x00}
	return append(b, make([]byte, size-len(b))...)
}

// tiffBuilder lays out a TIFF with IFDs at chosen offsets.
type tiffBuilder struct {
	order binary.ByteOrder
	buf   []byte
}

func newTIFF(order binary.ByteOrder, size int) *tiffBuilder {
	b := &tiffBuilder{order: order, buf: make([]byte, size)}
	if order == binary.LittleEndian {
		copy(b.buf, "II*\x00")
	} else {
		copy(b.buf, "MM\x00*")
	}
	return b
}

type tag struct {
	id, typ uint16
	count   uint32
	value   uint32
}

// ifd writes an IFD at off with the entries and the next pointer.
func (b *tiffBuilder) ifd(off int, next uint32, tags ...tag) {
	b.order.PutUint16(b.buf[off:], uint16(len(tags)))
	for i, t := range tags {
		e := b.buf[off+2+i*12:]
		b.order.PutUint16(e, t.id)
		b.order.PutUint16(e[2:], t.typ)
		b.order.PutUint32(e[4:], t.count)
		if t.typ == 3 && t.count == 1 {
			b.order.PutUint16(e[8:], uint16(t.value))
		} else {
			b.order.PutUint32(e[8:], t.value)
		}
	}
	b.order.PutUint32(b.buf[off+2+len(tags)*12:], next)
}

func (b *tiffBuilder) put(off int, data []byte) { copy(b.buf[off:], data) }

func writeRaw(t *testing.T, name string, data []byte) string {
	t.Helper()
	return writeFile(t, name, data)
}

func previewSize(t *testing.T, g *Generator, path, mime string) image.Point {
	t.Helper()
	res := generate(t, g, path, mime)
	return image.Pt(res.Width, res.Height)
}

func TestRawPreviewFromTIFFContainers(t *testing.T) {
	g := NewGenerator()
	defer g.Close()
	small, large := jpegBytes(t, 160, 120), jpegBytes(t, 600, 400)

	for _, order := range []binary.ByteOrder{binary.LittleEndian, binary.BigEndian} {
		// IFD0 (orientation, a SubIFD pointer) -> IFD1 (thumbnail via 0x0201); SubIFD holds a lossless raw strip and a JPEG preview strip.
		b := newTIFF(order, 200_000)
		b.order.PutUint32(b.buf[4:], 8)
		const ifd1, sub, subRaw, subJPEG = 200, 400, 600, 800
		b.ifd(8, ifd1, tag{0x0112, 3, 1, 1}, tag{0x014A, 4, 2, sub - 100}, tag{0x0100, 4, 1, 1})
		b.order.PutUint32(b.buf[sub-100:], sub)
		b.order.PutUint32(b.buf[sub-100+4:], sub+100)
		b.ifd(ifd1, 0, tag{0x0201, 4, 1, 5000}, tag{0x0202, 4, 1, uint32(len(small))})
		b.put(5000, small)
		raw := losslessJPEG(50_000) // larger than the preview, but undecodable
		b.ifd(sub, 0, tag{0x0103, 3, 1, 7}, tag{0x0111, 4, 1, 100_000}, tag{0x0117, 4, 1, uint32(len(raw))})
		b.put(100_000, raw)
		b.ifd(sub+100, 0, tag{0x0103, 3, 1, 6}, tag{0x0111, 4, 1, 10_000}, tag{0x0117, 4, 1, uint32(len(large))})
		b.put(10_000, large)
		_ = subRaw
		_ = subJPEG

		path := writeRaw(t, "a.nef", b.buf)
		for _, mime := range []string{"image/x-nikon-nef", "image/x-sony-arw", "image/x-adobe-dng"} {
			if got := previewSize(t, g, path, mime); got != image.Pt(600, 400) {
				t.Errorf("%v %s: %v, want the 600×400 preview (not the thumbnail, not the lossless stream)", order, mime, got)
			}
		}
	}
}

// The largest variant is 1600 px, so the smallest preview that reaches it is decoded, not the full-size one.
func TestRawPrefersTheSmallestPreviewThatIsBigEnough(t *testing.T) {
	g := NewGenerator()
	defer g.Close()
	thumb, medium, full := jpegBytes(t, 160, 120), jpegBytes(t, 2000, 1333), jpegBytes(t, 4000, 2666)
	const thumbAt, mediumAt = 2_000, 20_000
	fullAt := mediumAt + len(medium) + 1_000
	b := newTIFF(binary.LittleEndian, fullAt+len(full)+1_000)
	b.order.PutUint32(b.buf[4:], 8)
	// IFD0 holds the thumbnail and points at two SubIFDs: the full-size and the medium preview, each a JPEG strip.
	b.ifd(8, 0, tag{0x0201, 4, 1, thumbAt}, tag{0x0202, 4, 1, uint32(len(thumb))}, tag{0x014A, 4, 2, 300})
	b.order.PutUint32(b.buf[300:], 400)
	b.order.PutUint32(b.buf[304:], 500)
	b.ifd(400, 0, tag{0x0103, 3, 1, 6}, tag{0x0111, 4, 1, uint32(fullAt)}, tag{0x0117, 4, 1, uint32(len(full))})
	b.ifd(500, 0, tag{0x0103, 3, 1, 6}, tag{0x0111, 4, 1, mediumAt}, tag{0x0117, 4, 1, uint32(len(medium))})
	b.put(thumbAt, thumb)
	b.put(mediumAt, medium)
	b.put(fullAt, full)
	// Width and height are those of the picture that was decoded.
	if got := previewSize(t, g, writeRaw(t, "a.arw", b.buf), "image/x-sony-arw"); got != image.Pt(2000, 1333) {
		t.Errorf("decoded %v, want the 2000×1333 preview (not the thumbnail, not the 4000×2666 one)", got)
	}
}

func TestRawOrientationFromTheContainerTurnsThePreviewUpright(t *testing.T) {
	g := NewGenerator()
	defer g.Close()
	preview := jpegBytes(t, 300, 200) // no EXIF of its own
	b := newTIFF(binary.LittleEndian, 40_000)
	b.order.PutUint32(b.buf[4:], 8)
	b.ifd(8, 0, tag{0x0112, 3, 1, 6}, tag{0x0201, 4, 1, 2000}, tag{0x0202, 4, 1, uint32(len(preview))})
	b.put(2000, preview)
	if got := previewSize(t, g, writeRaw(t, "turned.cr2", b.buf), "image/x-canon-cr2"); got != image.Pt(200, 300) {
		t.Errorf("size = %v, want 200×300 (orientation 6 turns the picture)", got)
	}
}

func TestRawPanasonicAndFujifilm(t *testing.T) {
	g := NewGenerator()
	defer g.Close()
	preview := jpegBytes(t, 320, 240)

	rw2 := newTIFF(binary.LittleEndian, 60_000)
	copy(rw2.buf, "IIU\x00")
	rw2.order.PutUint32(rw2.buf[4:], 8)
	rw2.ifd(8, 0, tag{0x002E, 7, uint32(len(preview)), 3000})
	rw2.put(3000, preview)
	if got := previewSize(t, g, writeRaw(t, "a.rw2", rw2.buf), "image/x-panasonic-rw2"); got != image.Pt(320, 240) {
		t.Errorf("RW2: %v", got)
	}

	raf := make([]byte, 20_000)
	copy(raf, "FUJIFILMCCD-RAW 0201")
	binary.BigEndian.PutUint32(raf[84:], 1000)
	binary.BigEndian.PutUint32(raf[88:], uint32(len(preview)))
	copy(raf[1000:], preview)
	if got := previewSize(t, g, writeRaw(t, "a.raf", raf), "image/x-fuji-raf"); got != image.Pt(320, 240) {
		t.Errorf("RAF: %v", got)
	}
}

// box writes an ISO box.
func box(kind string, content ...[]byte) []byte {
	body := bytes.Join(content, nil)
	out := make([]byte, 8, 8+len(body))
	binary.BigEndian.PutUint32(out, uint32(8+len(body)))
	copy(out[4:], kind)
	return append(out, body...)
}

func TestRawCanonCR3(t *testing.T) {
	g := NewGenerator()
	defer g.Close()
	thumb, preview := jpegBytes(t, 160, 120), jpegBytes(t, 640, 480)
	// PRVW: 4 zero bytes, 3 uint16 fields, width and height, 2 more, a size, then the JPEG.
	prvw := append(append(make([]byte, 16), preview...), 0)
	prvw = prvw[:16+len(preview)]
	exif := newTIFF(binary.LittleEndian, 64)
	exif.order.PutUint32(exif.buf[4:], 8)
	exif.ifd(8, 0, tag{0x0112, 3, 1, 8})
	uuid := func(children ...[]byte) []byte {
		return box("uuid", append(make([]byte, 16), bytes.Join(children, nil)...))
	}
	file := bytes.Join([][]byte{
		box("ftyp", []byte("crx \x00\x00\x00\x01crx isom")),
		box("moov", uuid(box("CMT1", exif.buf), box("THMB", append(make([]byte, 16), thumb...)))),
		uuid(box("PRVW", prvw)),
		box("mdat", make([]byte, 1000)),
	}, nil)
	if got := previewSize(t, g, writeRaw(t, "a.cr3", file), "image/x-canon-cr3"); got != image.Pt(480, 640) {
		t.Errorf("CR3: %v, want the 640×480 PRVW turned by orientation 8 to 480×640", got)
	}
}

func TestRawWithoutAPreviewIsUnsupported(t *testing.T) {
	g := NewGenerator()
	defer g.Close()
	b := newTIFF(binary.LittleEndian, 4000)
	b.order.PutUint32(b.buf[4:], 8)
	b.ifd(8, 0, tag{0x0112, 3, 1, 1})
	loop := newTIFF(binary.LittleEndian, 4000)
	loop.order.PutUint32(loop.buf[4:], 8)
	loop.ifd(8, 8) // an IFD chain that points at itself
	for name, data := range map[string][]byte{
		"no jpeg":   b.buf,
		"loop":      loop.buf,
		"garbage":   []byte("this is not a raw file at all, not even close"),
		"too short": []byte("II"),
		"lossless": func() []byte {
			x := newTIFF(binary.LittleEndian, 80_000)
			x.order.PutUint32(x.buf[4:], 8)
			x.ifd(8, 0, tag{0x0201, 4, 1, 1000}, tag{0x0202, 4, 1, 50_000})
			x.put(1000, losslessJPEG(50_000))
			return x.buf
		}(),
	} {
		_, err := g.Generate(context.Background(), writeRaw(t, "x.dng", data), "image/x-adobe-dng", t.TempDir())
		if err != ErrUnsupported {
			t.Errorf("%s: err = %v, want ErrUnsupported", name, err)
		}
	}
}

// TestRawHugePreviewIsRefused: a preview beyond the pixel limit is never decoded.
func TestRawHugePreviewIsRefused(t *testing.T) {
	g := NewGenerator()
	defer g.Close()
	// A JPEG header that declares 20,000 × 20,000 pixels (400 MP) followed by nothing decodable.
	huge := []byte{0xFF, 0xD8, 0xFF, 0xC0, 0x00, 0x11, 0x08, 0x4E, 0x20, 0x4E, 0x20, 0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01}
	huge = append(huge, make([]byte, 4000)...)
	b := newTIFF(binary.LittleEndian, 20_000)
	b.order.PutUint32(b.buf[4:], 8)
	b.ifd(8, 0, tag{0x0201, 4, 1, 1000}, tag{0x0202, 4, 1, uint32(len(huge))})
	b.put(1000, huge)
	if _, err := g.Generate(context.Background(), writeRaw(t, "huge.nef", b.buf), "image/x-nikon-nef", t.TempDir()); err == nil {
		t.Fatal("a 400 MP preview must be refused")
	}
}
