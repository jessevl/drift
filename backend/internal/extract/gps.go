// @file gps.go
// @description GPS positions: the EXIF GPS IFD of an image head (JPEG, TIFF and the EXIF blocks of HEIC, AVIF, WebP and PNG) and the ISO 6709 location of an MP4 or QuickTime movie.
// Used by: extract.go (stores `lat`/`lon` and `meta.place`), backfill_gps.go.
//
// Same approach as dates.go and without a dependency: IFD0 tag 0x8825 points at the GPS IFD, whose latitude and longitude
// are three rationals (degrees, minutes, seconds) with a hemisphere letter. Positions of (0, 0) ("null island", what many
// devices write when they have no fix) and out-of-range values are rejected.
package extract

import (
	"bytes"
	"encoding/binary"
	"io"
	"math"
	"regexp"
	"strconv"
)

// EXIF GPS tags.
const (
	tagGPSIFD          = 0x8825 // IFD0: pointer to the GPS IFD
	tagGPSLatitudeRef  = 0x0001
	tagGPSLatitude     = 0x0002
	tagGPSLongitudeRef = 0x0003
	tagGPSLongitude    = 0x0004
)

// Position is a WGS84 coordinate.
type Position struct{ Lat, Lon float64 }

// validPosition reports whether a coordinate is in range and not the (0, 0) of a missing fix.
func validPosition(lat, lon float64) bool {
	if math.IsNaN(lat) || math.IsNaN(lon) || math.IsInf(lat, 0) || math.IsInf(lon, 0) {
		return false
	}
	if lat < -90 || lat > 90 || lon < -180 || lon > 180 {
		return false
	}
	return lat != 0 || lon != 0
}

// ImagePosition returns the GPS position found in the head of an image file.
func ImagePosition(head []byte) (Position, bool) {
	for _, tiff := range tiffBlocks(head) {
		if p, ok := exifPosition(tiff); ok {
			return p, true
		}
	}
	return Position{}, false
}

func exifPosition(tiff []byte) (Position, bool) {
	if !isTIFFHeader(tiff) {
		return Position{}, false
	}
	var order binary.ByteOrder = binary.LittleEndian
	if tiff[0] == 'M' {
		order = binary.BigEndian
	}
	var gpsIFD int
	for _, e := range readIFD(tiff, int(order.Uint32(tiff[4:8])), order) {
		if e.tag == tagGPSIFD {
			gpsIFD = int(order.Uint32(e.value[:]))
		}
	}
	if gpsIFD == 0 {
		return Position{}, false
	}
	var latRef, lonRef string
	var lat, lon float64
	var haveLat, haveLon bool
	for _, e := range readIFD(tiff, gpsIFD, order) {
		switch e.tag {
		case tagGPSLatitudeRef:
			latRef = e.ascii(tiff, order)
		case tagGPSLongitudeRef:
			lonRef = e.ascii(tiff, order)
		case tagGPSLatitude:
			lat, haveLat = e.degrees(tiff, order)
		case tagGPSLongitude:
			lon, haveLon = e.degrees(tiff, order)
		}
	}
	if !haveLat || !haveLon {
		return Position{}, false
	}
	if latRef == "S" {
		lat = -lat
	} else if latRef != "N" && latRef != "" {
		return Position{}, false
	}
	if lonRef == "W" {
		lon = -lon
	} else if lonRef != "E" && lonRef != "" {
		return Position{}, false
	}
	if !validPosition(lat, lon) {
		return Position{}, false
	}
	return Position{lat, lon}, true
}

// degrees reads three RATIONAL values (degrees, minutes, seconds) as decimal degrees.
func (e ifdEntry) degrees(tiff []byte, order binary.ByteOrder) (float64, bool) {
	if e.typ != 5 || e.count != 3 {
		return 0, false
	}
	at := int(order.Uint32(e.value[:]))
	if at < 8 || at+24 > len(tiff) {
		return 0, false
	}
	var parts [3]float64
	for i := range parts {
		num := float64(order.Uint32(tiff[at+i*8:]))
		den := float64(order.Uint32(tiff[at+i*8+4:]))
		if den == 0 {
			return 0, false
		}
		parts[i] = num / den
	}
	if parts[0] < 0 || parts[1] < 0 || parts[1] >= 60 || parts[2] < 0 || parts[2] >= 61 {
		return 0, false
	}
	return parts[0] + parts[1]/60 + parts[2]/3600, true
}

// --- MP4 and QuickTime ----------------------------------------------------------------------------------------

// maxMoovBytes bounds how much of the movie box is searched for a location.
const maxMoovBytes = 1 << 20

// iso6709 matches "+38.7223-009.1393/" and "+38.7223-009.1393+012.5/".
var iso6709 = regexp.MustCompile(`([+-]\d{1,2}(?:\.\d+)?)([+-]\d{1,3}(?:\.\d+)?)(?:[+-]\d+(?:\.\d+)?)?/`)

// VideoPosition reads the location of an MP4 or QuickTime movie: the `©xyz` atom (Android and older cameras) or the
// `com.apple.quicktime.location.ISO6709` key (iPhones), both holding an ISO 6709 string.
func VideoPosition(r io.ReadSeeker) (Position, bool) {
	buf, ok := moovBytes(r)
	if !ok {
		return Position{}, false
	}
	return positionInMoov(buf)
}

// moovBytes returns the start (at most maxMoovBytes) of the content of the top-level `moov` box, found by walking the
// boxes with seeks so a `moov` behind gigabytes of `mdat` costs a few small reads.
func moovBytes(r io.ReadSeeker) ([]byte, bool) {
	var pos int64
	for i := 0; i < 64; i++ {
		var hdr [16]byte
		if _, err := r.Seek(pos, io.SeekStart); err != nil {
			return nil, false
		}
		n, _ := io.ReadFull(r, hdr[:])
		if n < 8 {
			return nil, false
		}
		size := int64(binary.BigEndian.Uint32(hdr[:4]))
		header := int64(8)
		if size == 1 {
			if n < 16 {
				return nil, false
			}
			size, header = int64(binary.BigEndian.Uint64(hdr[8:16])), 16
		}
		if string(hdr[4:8]) == "moov" {
			if _, err := r.Seek(pos+header, io.SeekStart); err != nil {
				return nil, false
			}
			limit := int64(maxMoovBytes)
			if size > header && size-header < limit {
				limit = size - header
			}
			buf, _ := io.ReadAll(io.LimitReader(r, limit))
			return buf, true
		}
		if size < header {
			return nil, false
		}
		pos += size
	}
	return nil, false
}

func positionInMoov(buf []byte) (Position, bool) {
	for _, marker := range []string{"\xa9xyz", "com.apple.quicktime.location.ISO6709"} {
		for from := 0; ; {
			j := bytes.Index(buf[from:], []byte(marker))
			if j < 0 {
				break
			}
			i := from + j
			end := min(len(buf), i+len(marker)+160)
			if m := iso6709.FindSubmatch(buf[i+len(marker) : end]); m != nil {
				lat, e1 := strconv.ParseFloat(string(m[1]), 64)
				lon, e2 := strconv.ParseFloat(string(m[2]), 64)
				if e1 == nil && e2 == nil && validPosition(lat, lon) {
					return Position{lat, lon}, true
				}
			}
			from = i + len(marker)
		}
	}
	return Position{}, false
}
