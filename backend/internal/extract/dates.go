// @file dates.go
// @description Capture dates: EXIF from the head of an image (JPEG, TIFF, and the EXIF blocks of HEIC, AVIF, WebP and PNG; without one, its XMP packet) and the creation time and duration from an MP4 or QuickTime container.
// Used by: extract.go (the Photos timeline sorts by `takenAt`).
//
// No dependency: EXIF is a TIFF structure read for three tags, and MP4 is a tree of boxes of which only `mvhd` matters.
// A time with a known UTC offset (EXIF OffsetTimeOriginal, or the offset derived from the GPS clock, or the QuickTime
// creation date) is stored as true UTC next to its offset in minutes; a time without one (most cameras) keeps its wall
// clock labelled as UTC and no offset. `items.takenLocal` (migration 040a) is the wall clock in both cases.
package extract

import (
	"bytes"
	"encoding/binary"
	"io"
	"time"
)

// EXIF tags read.
const (
	tagDateTime         = 0x0132 // IFD0: when the file was last changed (cameras: when it was taken)
	tagExifIFD          = 0x8769 // IFD0: pointer to the Exif sub-IFD
	tagDateTimeOriginal = 0x9003
	tagDateTimeDigital  = 0x9004
	tagOffsetTime       = 0x9010 // "+02:00", for DateTime
	tagOffsetTimeOrig   = 0x9011 // for DateTimeOriginal
	tagOffsetTimeDigit  = 0x9012 // for DateTimeDigitized
)

const exifLayout = "2006:01:02 15:04:05"

// Taken is a capture time: At is true UTC when HasOffset, else the wall clock labelled UTC; Offset is minutes east of UTC.
type Taken struct {
	At        time.Time
	Offset    int
	HasOffset bool
}

// ImageTakenAt returns the capture time found in the head of an image file, or the zero time.
func ImageTakenAt(head []byte) time.Time { return ImageTaken(head).At }

// ImageTaken returns the capture time and, when it is known, the UTC offset where the photo was taken.
func ImageTaken(head []byte) Taken {
	for _, tiff := range tiffBlocks(head) {
		if t := exifTaken(tiff); !t.At.IsZero() {
			return t
		}
	}
	return xmpTaken(head)
}

// TIFFBlocks returns the TIFF-structured EXIF blocks found in an image head (JPEG, TIFF and raws, HEIC, AVIF, WebP,
// PNG), each running from its TIFF header to the end of the head. The photo editor copies the EXIF of an original from it.
func TIFFBlocks(head []byte) [][]byte {
	var out [][]byte
	for _, b := range tiffBlocks(head) {
		if isTIFFHeader(b) {
			out = append(out, b)
		}
	}
	return out
}

// tiffBlocks locates the TIFF-structured EXIF data in an image head.
func tiffBlocks(head []byte) [][]byte {
	switch {
	case len(head) > 4 && head[0] == 0xFF && head[1] == 0xD8: // JPEG: the APP1 "Exif" segment
		pos := 2
		for pos+4 <= len(head) && head[pos] == 0xFF {
			marker := head[pos+1]
			if marker == 0xDA || marker == 0xD9 {
				break
			}
			size := int(binary.BigEndian.Uint16(head[pos+2:]))
			if size < 2 {
				break
			}
			end := min(pos+2+size, len(head))
			if marker == 0xE1 && end-pos-4 > 6 && string(head[pos+4:pos+10]) == "Exif\x00\x00" {
				return [][]byte{head[pos+10 : end]}
			}
			pos += 2 + size
		}
		return nil
	case isTIFFHeader(head): // TIFF itself
		return [][]byte{head}
	}
	// HEIC, AVIF, WebP, PNG: an EXIF block somewhere in the head; try each place a TIFF header appears.
	var blocks [][]byte
	for _, magic := range [][]byte{[]byte("MM\x00\x2a"), []byte("II\x2a\x00")} {
		search := head
		offset := 0
		for len(blocks) < 4 {
			i := bytes.Index(search, magic)
			if i < 0 {
				break
			}
			blocks = append(blocks, head[offset+i:])
			offset += i + 1
			search = head[offset:]
		}
	}
	return blocks
}

// isTIFFHeader reports a TIFF header, including the variants of Olympus (ORF: "IIRO", "IIRS") and Panasonic (RW2: "IIU").
func isTIFFHeader(b []byte) bool {
	if len(b) < 8 {
		return false
	}
	switch string(b[:4]) {
	case "II\x2a\x00", "MM\x00\x2a", "IIRO", "IIRS", "IIU\x00":
		return true
	}
	return false
}

// exifTaken reads the capture time from a TIFF block. Each date pairs with its own offset tag; a date without one gets
// the offset implied by the GPS clock when the file has it.
func exifTaken(tiff []byte) Taken {
	if !isTIFFHeader(tiff) {
		return Taken{}
	}
	var order binary.ByteOrder = binary.LittleEndian
	if tiff[0] == 'M' {
		order = binary.BigEndian
	}
	ifd0 := int(order.Uint32(tiff[4:8]))

	var original, digitized, changed, zoneOriginal, zoneDigitized, zoneChanged string
	var exifIFD, gpsIFD int
	for _, e := range readIFD(tiff, ifd0, order) {
		switch e.tag {
		case tagDateTime:
			changed = e.ascii(tiff, order)
		case tagExifIFD:
			exifIFD = int(order.Uint32(e.value[:]))
		case tagGPSIFD:
			gpsIFD = int(order.Uint32(e.value[:]))
		}
	}
	if exifIFD > 0 {
		for _, e := range readIFD(tiff, exifIFD, order) {
			switch e.tag {
			case tagDateTimeOriginal:
				original = e.ascii(tiff, order)
			case tagDateTimeDigital:
				digitized = e.ascii(tiff, order)
			case tagOffsetTime:
				zoneChanged = e.ascii(tiff, order)
			case tagOffsetTimeOrig:
				zoneOriginal = e.ascii(tiff, order)
			case tagOffsetTimeDigit:
				zoneDigitized = e.ascii(tiff, order)
			}
		}
	}
	for _, c := range []struct{ wall, zone string }{{original, zoneOriginal}, {digitized, zoneDigitized}, {changed, zoneChanged}} {
		wall, ok := parseWall(c.wall)
		if !ok {
			continue
		}
		offset, known := parseZone(c.zone)
		if !known && gpsIFD > 0 {
			offset, known = gpsOffset(tiff, order, gpsIFD, wall)
		}
		if !known {
			if plausible(wall) {
				return Taken{At: wall}
			}
			continue
		}
		if utc := wall.Add(-time.Duration(offset) * time.Minute); plausible(utc) {
			return Taken{At: utc, Offset: offset, HasOffset: true}
		}
	}
	return Taken{}
}

type ifdEntry struct {
	tag   uint16
	typ   uint16
	count uint32
	value [4]byte
}

// ascii returns an ASCII entry's text (inline when it fits in four bytes, else at the offset in the value).
func (e ifdEntry) ascii(tiff []byte, order binary.ByteOrder) string {
	if e.typ != 2 || e.count == 0 || e.count > 64 {
		return ""
	}
	raw := e.value[:]
	if e.count > 4 {
		at := int(order.Uint32(e.value[:]))
		if at < 0 || at+int(e.count) > len(tiff) {
			return ""
		}
		raw = tiff[at : at+int(e.count)]
	} else {
		raw = raw[:e.count]
	}
	return string(bytes.TrimRight(raw, "\x00 "))
}

// readIFD reads the entries of the IFD at offset (at most 256 of them).
func readIFD(tiff []byte, offset int, order binary.ByteOrder) []ifdEntry {
	if offset < 8 || offset+2 > len(tiff) {
		return nil
	}
	n := int(order.Uint16(tiff[offset:]))
	if n > 256 {
		return nil
	}
	var out []ifdEntry
	for i := 0; i < n; i++ {
		at := offset + 2 + i*12
		if at+12 > len(tiff) {
			break
		}
		e := ifdEntry{tag: order.Uint16(tiff[at:]), typ: order.Uint16(tiff[at+2:]), count: order.Uint32(tiff[at+4:])}
		copy(e.value[:], tiff[at+8:at+12])
		out = append(out, e)
	}
	return out
}

// parseWall parses "2006:01:02 15:04:05" as a wall clock labelled UTC.
func parseWall(s string) (time.Time, bool) {
	if len(s) != len(exifLayout) {
		return time.Time{}, false
	}
	t, err := time.Parse(exifLayout, s)
	return t, err == nil
}

// plausible reports whether a capture time is between the first digital cameras and tomorrow.
func plausible(t time.Time) bool {
	return t.Year() >= 1990 && t.Before(time.Now().Add(48*time.Hour))
}

// --- MP4 and QuickTime ----------------------------------------------------------------------------------------

// MP4Info is what the movie header holds.
type MP4Info struct {
	Created  time.Time
	Duration float64 // seconds
}

var mp4Epoch = time.Date(1904, 1, 1, 0, 0, 0, 0, time.UTC)

// ParseMP4 finds the movie header (`moov/mvhd`) by walking the top-level boxes with seeks, so a `moov` placed after
// gigabytes of `mdat` (phones do this) costs a few small reads.
func ParseMP4(r io.ReadSeeker) (MP4Info, bool) {
	var pos int64
	for i := 0; i < 64; i++ {
		var hdr [16]byte
		if _, err := r.Seek(pos, io.SeekStart); err != nil {
			return MP4Info{}, false
		}
		n, _ := io.ReadFull(r, hdr[:])
		if n < 8 {
			return MP4Info{}, false
		}
		size := int64(binary.BigEndian.Uint32(hdr[:4]))
		kind := string(hdr[4:8])
		header := int64(8)
		switch size {
		case 1:
			if n < 16 {
				return MP4Info{}, false
			}
			size, header = int64(binary.BigEndian.Uint64(hdr[8:16])), 16
		case 0:
			size = -1 // to the end of the file
		}
		if kind == "moov" {
			return readMovieHeader(r, pos+header)
		}
		if size < header {
			return MP4Info{}, false
		}
		pos += size
	}
	return MP4Info{}, false
}

// readMovieHeader reads the start of the `moov` box's content and looks for `mvhd`, normally its first child.
func readMovieHeader(r io.ReadSeeker, at int64) (MP4Info, bool) {
	if _, err := r.Seek(at, io.SeekStart); err != nil {
		return MP4Info{}, false
	}
	buf, _ := io.ReadAll(io.LimitReader(r, 4096))
	for pos := 0; pos+8 <= len(buf); {
		size := int(binary.BigEndian.Uint32(buf[pos:]))
		if string(buf[pos+4:pos+8]) == "mvhd" {
			return parseMvhd(buf[pos+8:])
		}
		if size < 8 {
			break
		}
		pos += size
	}
	return MP4Info{}, false
}

func parseMvhd(b []byte) (MP4Info, bool) {
	if len(b) < 20 {
		return MP4Info{}, false
	}
	var created, duration uint64
	var timescale uint32
	switch b[0] { // version
	case 0:
		created = uint64(binary.BigEndian.Uint32(b[4:8]))
		timescale = binary.BigEndian.Uint32(b[12:16])
		duration = uint64(binary.BigEndian.Uint32(b[16:20]))
	case 1:
		if len(b) < 32 {
			return MP4Info{}, false
		}
		created = binary.BigEndian.Uint64(b[4:12])
		timescale = binary.BigEndian.Uint32(b[20:24])
		duration = binary.BigEndian.Uint64(b[24:32])
	default:
		return MP4Info{}, false
	}
	info := MP4Info{}
	if created > 0 && created < 1<<40 {
		if t := mp4Epoch.Add(time.Duration(created) * time.Second); plausible(t) {
			info.Created = t
		}
	}
	if timescale > 0 {
		info.Duration = float64(duration) / float64(timescale)
	}
	return info, true
}
