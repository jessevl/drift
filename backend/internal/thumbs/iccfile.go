// @file iccfile.go
// @description Extractors for the embedded ICC profile of PNG (iCCP chunk), WebP (ICCP chunk of a VP8X file) and TIFF
// (tag 34675). Each reads only the header, the chunks before the image data or the first image directory, with the
// profile capped at maxICCBytes, so a hostile file cannot make it read or allocate much. A missing, damaged or
// oversized profile is nil: the picture is then shown as sRGB.
// Used by: decode.go.
package thumbs

import (
	"bufio"
	"bytes"
	"compress/zlib"
	"encoding/binary"
	"io"
)

// maxICCBytes caps a profile (real ones are 0.5 to 600 KB) both compressed and unpacked.
const maxICCBytes = 4 << 20

// pngICC returns the profile of a PNG: the iCCP chunk (name, NUL, compression method 0, zlib stream), which must come
// before PLTE and IDAT.
func pngICC(r io.Reader) []byte {
	br := bufio.NewReader(r)
	var sig [8]byte
	if _, err := io.ReadFull(br, sig[:]); err != nil || string(sig[:]) != "\x89PNG\r\n\x1a\n" {
		return nil
	}
	for i := 0; i < 64; i++ {
		var h [8]byte
		if _, err := io.ReadFull(br, h[:]); err != nil {
			return nil
		}
		n := int64(binary.BigEndian.Uint32(h[:4]))
		switch string(h[4:]) {
		case "IDAT", "PLTE", "IEND":
			return nil
		case "iCCP":
			if n > maxICCBytes {
				return nil
			}
			data := make([]byte, n)
			if _, err := io.ReadFull(br, data); err != nil {
				return nil
			}
			nul := bytes.IndexByte(data, 0)
			if nul < 1 || nul > 80 || nul+2 > len(data) || data[nul+1] != 0 {
				return nil
			}
			zr, err := zlib.NewReader(bytes.NewReader(data[nul+2:]))
			if err != nil {
				return nil
			}
			defer zr.Close()
			icc, err := io.ReadAll(io.LimitReader(zr, maxICCBytes+1))
			if err != nil || len(icc) > maxICCBytes {
				return nil
			}
			return icc
		}
		if _, err := br.Discard(int(n) + 4); err != nil { // the data and its CRC
			return nil
		}
	}
	return nil
}

// webpICC returns the profile of an extended (VP8X) WebP: the ICCP chunk, which comes before the image data.
func webpICC(r io.Reader) []byte {
	br := bufio.NewReader(r)
	var head [12]byte
	if _, err := io.ReadFull(br, head[:]); err != nil || string(head[:4]) != "RIFF" || string(head[8:]) != "WEBP" {
		return nil
	}
	for i := 0; i < 16; i++ {
		var h [8]byte
		if _, err := io.ReadFull(br, h[:]); err != nil {
			return nil
		}
		n := int64(binary.LittleEndian.Uint32(h[4:]))
		switch string(h[:4]) {
		case "ICCP":
			if n > maxICCBytes {
				return nil
			}
			icc := make([]byte, n)
			if _, err := io.ReadFull(br, icc); err != nil {
				return nil
			}
			return icc
		case "VP8X":
		default: // image data, animation or alpha: the profile would have come first
			return nil
		}
		if _, err := br.Discard(int(n + n&1)); err != nil {
			return nil
		}
	}
	return nil
}

// tiffICC returns the profile of a TIFF: tag 34675 (InterColorProfile) of the first image directory.
func tiffICC(r io.ReaderAt) []byte {
	var head [8]byte
	if _, err := r.ReadAt(head[:], 0); err != nil {
		return nil
	}
	var order binary.ByteOrder
	switch string(head[:2]) {
	case "II":
		order = binary.LittleEndian
	case "MM":
		order = binary.BigEndian
	default:
		return nil
	}
	if order.Uint16(head[2:]) != 42 { // classic TIFF; BigTIFF is not read
		return nil
	}
	ifd := int64(order.Uint32(head[4:]))
	var count [2]byte
	if _, err := r.ReadAt(count[:], ifd); err != nil {
		return nil
	}
	entries := make([]byte, 12*int(order.Uint16(count[:])))
	if _, err := r.ReadAt(entries, ifd+2); err != nil {
		return nil
	}
	for e := entries; len(e) >= 12; e = e[12:] {
		if order.Uint16(e) != 34675 {
			continue
		}
		size := int64(order.Uint32(e[4:])) // type UNDEFINED or BYTE: one byte each
		if t := order.Uint16(e[2:]); (t != 7 && t != 1) || size > maxICCBytes || size < 1 {
			return nil
		}
		icc := make([]byte, size)
		if size <= 4 {
			copy(icc, e[8:])
		} else if _, err := r.ReadAt(icc, int64(order.Uint32(e[8:]))); err != nil {
			return nil
		}
		return icc
	}
	return nil
}
