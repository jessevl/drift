// @file sequence.go
// @description HEIF image sequences (.heics, brand msf1) without a still image: the first sample of the first picture
// or video track, with its sample entry's hvcC, clean aperture and colour, and the track's presentation size (tkhd).
// Used by: heif.go.
package heif

import (
	"encoding/binary"
	"fmt"
	"io"
)

// visualSampleEntryHeader is the size of a VisualSampleEntry's fields before its child boxes.
const visualSampleEntryHeader = 78

func parseSequence(r io.ReaderAt, size int64, moov topBox) (*Image, error) {
	payload, err := readTop(r, moov)
	if err != nil {
		return nil, err
	}
	for _, trak := range children(payload) {
		if trak.typ != "trak" {
			continue
		}
		img, ok := parseTrak(trak.data, size)
		if ok {
			return img, nil
		}
	}
	return nil, fmt.Errorf("%w: no HEVC picture track", ErrUnsupported)
}

func parseTrak(data []byte, size int64) (*Image, bool) {
	boxes := children(data)
	mdia, ok := find(boxes, "mdia")
	if !ok {
		return nil, false
	}
	mboxes := children(mdia.data)
	hdlr, ok := find(mboxes, "hdlr")
	if !ok || len(hdlr.data) < 12 || (string(hdlr.data[8:12]) != "pict" && string(hdlr.data[8:12]) != "vide") {
		return nil, false
	}
	minf, ok := find(mboxes, "minf")
	if !ok {
		return nil, false
	}
	stblBox, ok := find(children(minf.data), "stbl")
	if !ok {
		return nil, false
	}
	stbl := children(stblBox.data)
	img := &Image{Mirror: -1, Columns: 1, Rows: 1}
	if !sampleEntry(stbl, img) {
		return nil, false
	}
	offset, length, ok := firstSample(stbl)
	if !ok || offset < 0 || length <= 0 || offset > size || length > size-offset {
		return nil, false
	}
	img.Tiles = []Tile{{Extents: []Extent{{Offset: offset, Length: length}}}}
	if tkhd, ok := find(boxes, "tkhd"); ok && len(tkhd.data) >= 8 {
		w := binary.BigEndian.Uint32(tkhd.data[len(tkhd.data)-8:]) >> 16
		h := binary.BigEndian.Uint32(tkhd.data[len(tkhd.data)-4:]) >> 16
		if w > 0 && h > 0 && w < 1<<16 && h < 1<<16 {
			img.DisplayWidth, img.DisplayHeight = int(w), int(h)
		}
	}
	img.Crop = clampCrop(img.Crop, img.Width, img.Height)
	return img, true
}

// sampleEntry reads the first hvc1/hev1 sample entry: coded size, hvcC, clap and colour.
func sampleEntry(stbl []box, img *Image) bool {
	stsd, ok := find(stbl, "stsd")
	if !ok || len(stsd.data) < 8 {
		return false
	}
	for _, entry := range children(stsd.data[8:]) {
		if (entry.typ != "hvc1" && entry.typ != "hev1") || len(entry.data) < visualSampleEntryHeader {
			continue
		}
		img.Codec = "hvc1"
		img.Width = int(binary.BigEndian.Uint16(entry.data[24:]))
		img.Height = int(binary.BigEndian.Uint16(entry.data[26:]))
		img.TileWidth, img.TileHeight = img.Width, img.Height
		for _, p := range children(entry.data[visualSampleEntryHeader:]) {
			switch p.typ {
			case "hvcC":
				img.Config = p.data
			case "clap":
				img.Crop = parseClap(p.data, img.Width, img.Height)
			case "colr":
				// The same colr layout as an item property.
				m := &meta{ipco: []box{p}, assoc: map[uint32][]int{0: {1}}}
				img.Colour = m.colour(0)
			}
		}
		return img.Config != nil && img.Width > 0 && img.Height > 0
	}
	return false
}

// firstSample locates sample 1: the first chunk's offset (stco or co64) and the first size in stsz.
func firstSample(stbl []box) (int64, int64, bool) {
	var offset int64 = -1
	if b, ok := find(stbl, "stco"); ok {
		c := cursor{b: b.data}
		c.fullBox()
		if n := c.u32(); n > 0 {
			offset = int64(c.u32())
		}
		if c.bad {
			return 0, 0, false
		}
	} else if b, ok := find(stbl, "co64"); ok {
		c := cursor{b: b.data}
		c.fullBox()
		if n := c.u32(); n > 0 {
			offset = int64(c.uint(8))
		}
		if c.bad {
			return 0, 0, false
		}
	}
	b, ok := find(stbl, "stsz")
	if !ok || offset < 0 {
		return 0, 0, false
	}
	c := cursor{b: b.data}
	c.fullBox()
	length, count := int64(c.u32()), c.u32()
	if length == 0 && count > 0 {
		length = int64(c.u32())
	}
	return offset, length, !c.bad && count > 0
}
