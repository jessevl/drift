// @file exifsplice.go
// @description Puts the original's EXIF (rebuilt by exiftiff.go) into the edited picture the browser rendered: an APP1 segment in a JPEG, an EXIF chunk in a WebP (a simple WebP becomes an extended one). PNG is stored as it came.
// Used by: save.go.
//
// Browsers write no metadata when they encode a canvas, so without this an edit would lose its capture date, its
// place and its camera, and the photo would jump to the day it was edited in Photos.
package imageedit

import (
	"encoding/binary"
	"errors"
)

// spliceEXIF returns the rendered picture with the EXIF of the original whose head is given. Pictures without a place
// for it (PNG), originals without EXIF and pictures that cannot be parsed come back unchanged.
func spliceEXIF(mime string, picture, originalHead []byte) []byte {
	tiff := rebuildEXIF(originalHead)
	if tiff == nil {
		return picture
	}
	var out []byte
	var err error
	switch mime {
	case "image/jpeg":
		out, err = spliceJPEG(picture, tiff)
	case "image/webp":
		out, err = spliceWebP(picture, tiff)
	default:
		return picture
	}
	if err != nil {
		return picture
	}
	return out
}

var errNotParsed = errors.New("the picture could not be parsed")

// spliceJPEG drops any Exif APP1 segment and inserts the new one after SOI and a leading APP0 (JFIF).
func spliceJPEG(jpg, tiff []byte) ([]byte, error) {
	if len(jpg) < 4 || jpg[0] != 0xFF || jpg[1] != 0xD8 {
		return nil, errNotParsed
	}
	payload := append([]byte("Exif\x00\x00"), tiff...)
	if len(payload)+2 > 0xFFFF {
		return nil, errNotParsed
	}
	segment := []byte{0xFF, 0xE1, 0, 0}
	binary.BigEndian.PutUint16(segment[2:], uint16(len(payload)+2))
	segment = append(segment, payload...)

	out := make([]byte, 0, len(jpg)+len(segment))
	out = append(out, jpg[:2]...)
	pos, inserted := 2, false
	for pos+4 <= len(jpg) && jpg[pos] == 0xFF {
		marker := jpg[pos+1]
		if marker == 0xDA || marker == 0xD9 { // scan data or the end: the headers are over
			break
		}
		size := int(binary.BigEndian.Uint16(jpg[pos+2:]))
		end := pos + 2 + size
		if size < 2 || end > len(jpg) {
			return nil, errNotParsed
		}
		if !inserted && marker != 0xE0 {
			out = append(out, segment...)
			inserted = true
		}
		isExif := marker == 0xE1 && size >= 8 && string(jpg[pos+4:pos+10]) == "Exif\x00\x00"
		if !isExif {
			out = append(out, jpg[pos:end]...)
		}
		pos = end
	}
	if !inserted {
		out = append(out, segment...)
	}
	return append(out, jpg[pos:]...), nil
}

// WebP extended-format flags (VP8X).
const (
	webpFlagEXIF  = 0x08
	webpFlagAlpha = 0x10
)

// spliceWebP adds an EXIF chunk. A simple file (one VP8 or VP8L chunk) gets a VP8X header first, which needs the
// canvas size, read from the bitstream's own header.
func spliceWebP(webp, tiff []byte) ([]byte, error) {
	if len(webp) < 20 || string(webp[:4]) != "RIFF" || string(webp[8:12]) != "WEBP" {
		return nil, errNotParsed
	}
	type chunk struct {
		fourCC string
		data   []byte
	}
	var chunks []chunk
	for pos := 12; pos+8 <= len(webp); {
		size := int(binary.LittleEndian.Uint32(webp[pos+4:]))
		end := pos + 8 + size
		if size < 0 || end > len(webp) {
			return nil, errNotParsed
		}
		chunks = append(chunks, chunk{string(webp[pos : pos+4]), webp[pos+8 : end]})
		pos = end + size%2
	}
	if len(chunks) == 0 {
		return nil, errNotParsed
	}
	if chunks[0].fourCC != "VP8X" {
		w, h, alpha, err := bitstreamSize(chunks[0].fourCC, chunks[0].data)
		if err != nil {
			return nil, err
		}
		x := make([]byte, 10)
		if alpha {
			x[0] = webpFlagAlpha
		}
		put24 := func(at, v int) { x[at], x[at+1], x[at+2] = byte(v), byte(v>>8), byte(v>>16) }
		put24(4, w-1)
		put24(7, h-1)
		chunks = append([]chunk{{"VP8X", x}}, chunks...)
	}
	header := append([]byte(nil), chunks[0].data...)
	if len(header) < 10 {
		return nil, errNotParsed
	}
	header[0] |= webpFlagEXIF
	chunks[0].data = header

	body := []byte("WEBP")
	write := func(c chunk) {
		var size [4]byte
		binary.LittleEndian.PutUint32(size[:], uint32(len(c.data)))
		body = append(body, c.fourCC...)
		body = append(body, size[:]...)
		body = append(body, c.data...)
		if len(c.data)%2 == 1 {
			body = append(body, 0)
		}
	}
	for _, c := range chunks {
		if c.fourCC != "EXIF" {
			write(c)
		}
	}
	write(chunk{"EXIF", tiff})
	out := []byte("RIFF\x00\x00\x00\x00")
	binary.LittleEndian.PutUint32(out[4:], uint32(len(body)))
	return append(out, body...), nil
}

// bitstreamSize reads the picture size from a VP8 (lossy) or VP8L (lossless) chunk, and whether a VP8L uses alpha.
func bitstreamSize(fourCC string, data []byte) (w, h int, alpha bool, err error) {
	switch fourCC {
	case "VP8 ":
		// A 3-byte frame tag, the start code 9d 01 2a, then 14-bit width and height.
		if len(data) < 10 || data[3] != 0x9d || data[4] != 0x01 || data[5] != 0x2a {
			return 0, 0, false, errNotParsed
		}
		return int(binary.LittleEndian.Uint16(data[6:]) & 0x3fff), int(binary.LittleEndian.Uint16(data[8:]) & 0x3fff), false, nil
	case "VP8L":
		// The signature 0x2f, then width-1 (14 bits), height-1 (14 bits), the alpha hint (1 bit).
		if len(data) < 5 || data[0] != 0x2f {
			return 0, 0, false, errNotParsed
		}
		bits := binary.LittleEndian.Uint32(data[1:])
		return int(bits&0x3fff) + 1, int((bits>>14)&0x3fff) + 1, bits>>28&1 == 1, nil
	}
	return 0, 0, false, errNotParsed
}
