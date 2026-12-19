// @file exiftiff.go
// @description Rebuilds the EXIF of an original as a fresh, self-contained TIFF block for the edited picture: the camera, dates and GPS survive, the orientation becomes 1 (the editor saves upright pixels), thumbnails, raw strips and maker notes are left behind.
// Used by: exifsplice.go.
//
// The original's block is found with extract.TIFFBlocks, so every format the capture date is read from works here too
// (JPEG, HEIC, AVIF, WebP, TIFF raws). Values are copied as raw bytes in the original's byte order, which is also the
// order of the new block, so no value is ever reinterpreted. CR3 keeps its Exif IFD (CMT2) and GPS IFD (CMT4) in
// further TIFF blocks, which are merged into the first one so an edited CR3 keeps its capture date, offset and place.
package imageedit

import (
	"encoding/binary"
	"sort"

	"drift/internal/extract"
)

// TIFF tags the rebuild treats specially.
const (
	tagOrientation = 0x0112
	tagExifIFD     = 0x8769
	tagGPSIFD      = 0x8825
	tagMakerNote   = 0x927C
	tagInteropIFD  = 0xA005
)

// ifd0Keep is what IFD0 carries over: Make, Model, Software, DateTime, Artist, Copyright. Orientation is written as 1
// and the two pointers are rebuilt.
var ifd0Keep = map[uint16]bool{0x010F: true, 0x0110: true, 0x0131: true, 0x0132: true, 0x013B: true, 0x8298: true}

// maxEXIF keeps the block inside one JPEG APP1 segment (65,533 bytes less the "Exif\0\0" prefix).
const maxEXIF = 65_000

// tiffEntry is one IFD entry with its value bytes, in the source's byte order.
type tiffEntry struct {
	tag, typ uint16
	count    uint32
	value    []byte
}

// typeSizes are the byte sizes of the TIFF field types (1 BYTE to 13 IFD); other types are skipped.
var typeSizes = map[uint16]int{1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8, 13: 4}

// readEntries reads the IFD at offset; entries whose value lies outside the block are dropped.
func readEntries(tiff []byte, at int, order binary.ByteOrder) []tiffEntry {
	if at < 8 || at+2 > len(tiff) {
		return nil
	}
	n := int(order.Uint16(tiff[at:]))
	var out []tiffEntry
	for i := 0; i < n; i++ {
		p := at + 2 + i*12
		if p+12 > len(tiff) {
			break
		}
		e := tiffEntry{tag: order.Uint16(tiff[p:]), typ: order.Uint16(tiff[p+2:]), count: order.Uint32(tiff[p+4:])}
		size, ok := typeSizes[e.typ]
		if !ok || e.count == 0 || e.count > maxEXIF {
			continue
		}
		total := size * int(e.count)
		if total > maxEXIF {
			continue
		}
		if total <= 4 {
			e.value = append([]byte(nil), tiff[p+8:p+8+total]...)
		} else {
			off := int(order.Uint32(tiff[p+8:]))
			if off < 0 || off+total > len(tiff) {
				continue
			}
			e.value = append([]byte(nil), tiff[off:off+total]...)
		}
		out = append(out, e)
	}
	return out
}

// pointer reads a LONG (or IFD) pointer entry's target.
func pointer(entries []tiffEntry, tag uint16, order binary.ByteOrder) (int, bool) {
	for _, e := range entries {
		if e.tag == tag && (e.typ == 4 || e.typ == 13) && len(e.value) >= 4 {
			return int(order.Uint32(e.value)), true
		}
	}
	return 0, false
}

// parts are the entries of one original's EXIF that the rebuild keeps.
type parts struct {
	order           binary.ByteOrder
	ifd0, exif, gps []tiffEntry
}

// rebuildEXIF returns the new TIFF block for the original whose head is given, or nil when it carries no EXIF.
// The first block with an IFD0 is the base; a CR3 keeps its Exif IFD (CMT2) and GPS IFD (CMT4) in further blocks,
// whose entries are added when the base lacks them.
func rebuildEXIF(head []byte) []byte {
	blocks := extract.TIFFBlocks(head)
	for i, tiff := range blocks {
		p, _ := parseBlock(tiff)
		if p == nil {
			continue
		}
		for _, later := range blocks[i+1:] {
			p.addFromSibling(later)
		}
		return p.build()
	}
	return nil
}

func byteOrder(tiff []byte) binary.ByteOrder {
	if tiff[0] == 'M' {
		return binary.BigEndian
	}
	return binary.LittleEndian
}

// parseBlock reads the kept entries of one block; nil when its IFD0 is empty.
func parseBlock(tiff []byte) (*parts, []tiffEntry) {
	order := byteOrder(tiff)
	src0 := readEntries(tiff, int(order.Uint32(tiff[4:8])), order)
	if len(src0) == 0 {
		return nil, nil
	}
	p := &parts{order: order}
	for _, e := range src0 {
		if ifd0Keep[e.tag] {
			p.ifd0 = append(p.ifd0, e)
		}
	}
	orientation := make([]byte, 4)
	order.PutUint16(orientation, 1)
	p.ifd0 = append(p.ifd0, tiffEntry{tag: tagOrientation, typ: 3, count: 1, value: orientation[:2]})
	if at, ok := pointer(src0, tagExifIFD, order); ok {
		for _, e := range readEntries(tiff, at, order) {
			if e.tag != tagMakerNote && e.tag != tagInteropIFD {
				p.exif = append(p.exif, e)
			}
		}
	}
	if at, ok := pointer(src0, tagGPSIFD, order); ok {
		p.gps = readEntries(tiff, at, order)
	}
	return p, src0
}

// isExifTag reports a tag that belongs in the Exif IFD (exposure, dates and offsets, lens): a CR3's CMT2 block lists
// them directly in its IFD0.
func isExifTag(tag uint16) bool {
	return tag >= 0x829A && tag <= 0xA500 && !ifd0Keep[tag] && tag != tagExifIFD && tag != tagGPSIFD &&
		tag != tagMakerNote && tag != tagInteropIFD && tag != tagOrientation
}

// addFromSibling adds what another block of the same file holds: Exif tags and GPS tags listed in its IFD0 (a CR3's
// CMT2 and CMT4), or the Exif and GPS IFDs it points to. Entries the base has are kept as they are, and a block in
// the other byte order is skipped (values are copied as raw bytes).
func (p *parts) addFromSibling(tiff []byte) {
	if len(tiff) < 8 || byteOrder(tiff) != p.order {
		return
	}
	q, src0 := parseBlock(tiff)
	if q == nil {
		return
	}
	have := map[uint16]bool{}
	for _, e := range p.exif {
		have[e.tag] = true
	}
	add := func(e tiffEntry) {
		if !have[e.tag] {
			have[e.tag] = true
			p.exif = append(p.exif, e)
		}
	}
	for _, e := range q.exif {
		add(e)
	}
	var gps []tiffEntry
	for _, e := range src0 {
		switch {
		case isExifTag(e.tag):
			add(e)
		case e.tag < 0x100:
			gps = append(gps, e)
		}
	}
	if len(p.gps) == 0 {
		if len(q.gps) > 0 {
			p.gps = q.gps
		} else if hasGPSRef(gps) {
			p.gps = gps
		}
	}
}

// hasGPSRef reports a plausible GPS IFD: it holds the latitude and longitude references (tags 1 and 3).
func hasGPSRef(entries []tiffEntry) bool {
	var lat, lon bool
	for _, e := range entries {
		lat = lat || e.tag == 1
		lon = lon || e.tag == 3
	}
	return lat && lon
}

func (p *parts) build() []byte {
	out := writeTIFF(p.order, p.ifd0, p.exif, p.gps)
	if len(out) > maxEXIF {
		// Too much to splice: keep the essentials (dates, camera facts, GPS) by dropping the largest values.
		out = writeTIFF(p.order, p.ifd0, smallOnly(p.exif), p.gps)
		if len(out) > maxEXIF {
			return nil
		}
	}
	return out
}

// smallOnly drops entries whose value is larger than 256 bytes (user comments, embedded tables).
func smallOnly(entries []tiffEntry) []tiffEntry {
	var out []tiffEntry
	for _, e := range entries {
		if len(e.value) <= 256 {
			out = append(out, e)
		}
	}
	return out
}

// writeTIFF lays out header, IFD0, Exif IFD, GPS IFD and then the values that do not fit in an entry.
func writeTIFF(order binary.ByteOrder, ifd0, exif, gps []tiffEntry) []byte {
	ifdSize := func(n int) int { return 2 + 12*n + 4 }
	n0 := len(ifd0)
	if len(exif) > 0 {
		n0++
	}
	if len(gps) > 0 {
		n0++
	}
	exifAt := 8 + ifdSize(n0)
	gpsAt := exifAt
	if len(exif) > 0 {
		gpsAt += ifdSize(len(exif))
	}
	dataAt := gpsAt
	if len(gps) > 0 {
		dataAt += ifdSize(len(gps))
	}
	ptr := func(tag uint16, at int) tiffEntry {
		v := make([]byte, 4)
		order.PutUint32(v, uint32(at))
		return tiffEntry{tag: tag, typ: 4, count: 1, value: v}
	}
	if len(exif) > 0 {
		ifd0 = append(ifd0, ptr(tagExifIFD, exifAt))
	}
	if len(gps) > 0 {
		ifd0 = append(ifd0, ptr(tagGPSIFD, gpsAt))
	}

	buf := make([]byte, dataAt)
	if order == binary.BigEndian {
		copy(buf, "MM\x00\x2a")
	} else {
		copy(buf, "II\x2a\x00")
	}
	order.PutUint32(buf[4:], 8)
	writeIFD := func(at int, entries []tiffEntry) {
		sort.SliceStable(entries, func(i, j int) bool { return entries[i].tag < entries[j].tag })
		order.PutUint16(buf[at:], uint16(len(entries)))
		for i, e := range entries {
			p := at + 2 + 12*i
			order.PutUint16(buf[p:], e.tag)
			order.PutUint16(buf[p+2:], e.typ)
			order.PutUint32(buf[p+4:], e.count)
			if len(e.value) <= 4 {
				copy(buf[p+8:p+12], e.value)
				continue
			}
			order.PutUint32(buf[p+8:], uint32(len(buf)))
			buf = append(buf, e.value...)
			if len(buf)%2 == 1 { // values start on a word boundary
				buf = append(buf, 0)
			}
		}
		// The next-IFD offset stays 0: no IFD1, so no thumbnail.
	}
	writeIFD(8, ifd0)
	if len(exif) > 0 {
		writeIFD(exifAt, exif)
	}
	if len(gps) > 0 {
		writeIFD(gpsAt, gps)
	}
	return buf
}
