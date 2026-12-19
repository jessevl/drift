// @file heif.go
// @description A HEIF/AVIF container parser in pure Go: finds what to show (the primary image, the tiles of a grid,
// the SDR base of an ISO 21496-1 gain-map image, or the first frame of an image sequence) and how to show it (clean
// aperture crop, rotation, mirroring, colour description, bit depth, light level). It reads no pixels.
// Used by: internal/thumbs (heic.go), which decodes the tiles with internal/thumbs/hevc.
//
// Boxes: ftyp, meta (hdlr, pitm, iinf/infe, iloc, iref, idat, iprp/ipco/ipma with ispe, irot, imir, clap, pixi,
// colr nclx and ICC, hvcC, av1C, clli, mdcv) and moov/trak for sequences (sequence.go). Only the `meta` box and the
// movie header are read into memory, both bounded; the picture data stays in the file, located by Extent. A malformed
// or unexpected structure is ErrUnsupported, never a panic (FuzzParse).
//
// Auxiliary images (alpha, depth, Apple's HDR gain map) are ignored on purpose: Drift shows the primary image opaque,
// and a gain-map photo's primary image is its SDR rendition.
package heif

import (
	"errors"
	"fmt"
	"image"
	"io"
)

// ErrUnsupported means the file is not a HEIF this parser understands; the caller falls back to another decoder.
var ErrUnsupported = errors.New("heif: unsupported file")

const (
	maxTopBoxes = 4096
	maxMetaSize = 16 << 20 // the meta box of a 200 MP grid photo is well under 1 MB
	maxTiles    = 4096
	maxExtents  = 1024
)

// Colour is the colour description of the picture: an nclx box (H.273 code points) and/or an ICC profile.
type Colour struct {
	NCLX                        bool
	Primaries, Transfer, Matrix uint16
	FullRange                   bool
	ICC                         []byte
}

// Light is the HDR light level metadata (clli, mdcv) in cd/m²; zero when absent.
type Light struct {
	MaxCLL, MasteringMax float64
}

// Extent is a byte range in the file.
type Extent struct{ Offset, Length int64 }

// Tile is one coded image: its byte ranges in the file, or its bytes when they live in the meta box (idat).
type Tile struct {
	Extents []Extent
	Inline  []byte
}

// Size is the number of coded bytes.
func (t Tile) Size() int64 {
	if t.Inline != nil {
		return int64(len(t.Inline))
	}
	var n int64
	for _, e := range t.Extents {
		n += e.Length
	}
	return n
}

// Image is what to decode and how to present it.
type Image struct {
	// Codec is the coded image type: "hvc1" (HEVC) or "av01" (AV1, decoded elsewhere).
	Codec string
	// Config is the decoder configuration record (the hvcC or av1C payload) shared by the tiles.
	Config []byte
	// Width and Height are the size of the reconstructed picture (a grid's output size), before Crop and rotation.
	Width, Height int
	// Columns × Rows tiles of TileWidth × TileHeight, row by row; a plain image is one tile.
	Columns, Rows         int
	TileWidth, TileHeight int
	Tiles                 []Tile
	// Crop is the clean aperture inside Width × Height (clap), or nil.
	Crop *image.Rectangle
	// Rotation is the irot angle in quarter turns anti-clockwise; Mirror the imir axis (0: top-bottom, 1: left-right)
	// or -1. They apply after the crop, rotation first.
	Rotation, Mirror int
	Colour           Colour
	Light            Light
	// BitDepth is the pixi depth of the first channel (0 when absent: the decoder knows).
	BitDepth int
	// DisplayWidth and DisplayHeight are a sequence track's presentation size (tkhd), 0 for items.
	DisplayWidth, DisplayHeight int
}

// Parse reads the container of the file r (size bytes long) and returns the image to show.
func Parse(r io.ReaderAt, size int64) (*Image, error) {
	tops, err := topLevel(r, size)
	if err != nil {
		return nil, fmt.Errorf("%w: %v", ErrUnsupported, err)
	}
	var metaBox, moovBox *topBox
	for i := range tops {
		switch tops[i].typ {
		case "meta":
			if metaBox == nil {
				metaBox = &tops[i]
			}
		case "moov":
			if moovBox == nil {
				moovBox = &tops[i]
			}
		}
	}
	if metaBox != nil {
		img, err := parseMeta(r, size, *metaBox)
		if err == nil || moovBox == nil {
			return img, err
		}
	}
	if moovBox != nil {
		return parseSequence(r, size, *moovBox)
	}
	return nil, fmt.Errorf("%w: no meta or moov box", ErrUnsupported)
}

func readTop(r io.ReaderAt, b topBox) ([]byte, error) {
	if b.size > maxMetaSize {
		return nil, fmt.Errorf("%w: %s box of %d bytes", ErrUnsupported, b.typ, b.size)
	}
	buf := make([]byte, b.size)
	if _, err := r.ReadAt(buf, b.offset); err != nil {
		return nil, fmt.Errorf("%w: read %s: %v", ErrUnsupported, b.typ, err)
	}
	return buf, nil
}

func parseMeta(r io.ReaderAt, size int64, b topBox) (*Image, error) {
	payload, err := readTop(r, b)
	if err != nil {
		return nil, err
	}
	m, err := readMeta(payload)
	if err != nil {
		return nil, err
	}
	m.r, m.size = r, size
	return m.primary()
}

// resolve turns an item's iloc entry into a Tile.
func (m *meta) tile(id uint32) (Tile, error) {
	loc, ok := m.locs[id]
	if !ok || len(loc.extents) == 0 {
		return Tile{}, fmt.Errorf("%w: item %d has no location", ErrUnsupported, id)
	}
	switch loc.method {
	case 0:
		t := Tile{Extents: make([]Extent, 0, len(loc.extents))}
		for _, e := range loc.extents {
			off, n := int64(loc.base+e.offset), int64(e.length)
			if loc.base+e.offset > uint64(m.size) || off < 0 {
				return Tile{}, fmt.Errorf("%w: item %d starts past the end", ErrUnsupported, id)
			}
			if e.length == 0 { // to the end of the file
				n = m.size - off
			}
			if n < 0 || n > m.size-off {
				return Tile{}, fmt.Errorf("%w: item %d runs past the end", ErrUnsupported, id)
			}
			t.Extents = append(t.Extents, Extent{Offset: off, Length: n})
		}
		return t, nil
	case 1:
		var data []byte
		for _, e := range loc.extents {
			end := loc.base + e.offset + e.length
			if e.length == 0 {
				end = uint64(len(m.idat))
			}
			if loc.base+e.offset > end || end > uint64(len(m.idat)) {
				return Tile{}, fmt.Errorf("%w: item %d outside idat", ErrUnsupported, id)
			}
			if len(data)+int(end-loc.base-e.offset) > len(m.idat) {
				return Tile{}, fmt.Errorf("%w: item %d repeats idat", ErrUnsupported, id)
			}
			data = append(data, m.idat[loc.base+e.offset:end]...)
		}
		return Tile{Inline: data}, nil
	}
	return Tile{}, fmt.Errorf("%w: item %d uses construction method %d", ErrUnsupported, id, loc.method)
}

// readTile reads a small item (a grid descriptor) into memory.
func (m *meta) readTile(t Tile, limit int64) ([]byte, error) {
	if t.Inline != nil {
		return t.Inline, nil
	}
	if t.Size() > limit {
		return nil, fmt.Errorf("%w: item of %d bytes", ErrUnsupported, t.Size())
	}
	buf := make([]byte, 0, t.Size())
	for _, e := range t.Extents {
		part := make([]byte, e.Length)
		if _, err := m.r.ReadAt(part, e.Offset); err != nil {
			return nil, fmt.Errorf("%w: read item: %v", ErrUnsupported, err)
		}
		buf = append(buf, part...)
	}
	return buf, nil
}

// primary builds the Image of the primary item.
func (m *meta) primary() (*Image, error) {
	id, typ := m.pitm, m.types[m.pitm]
	if typ == "tmap" { // ISO 21496-1: the first input of the tone-map item is the SDR base image
		refs := m.refs["dimg"][id]
		if len(refs) == 0 {
			return nil, fmt.Errorf("%w: tmap without inputs", ErrUnsupported)
		}
		id, typ = refs[0], m.types[refs[0]]
	}
	img := &Image{Mirror: -1}
	m.present(id, img)
	switch typ {
	case "hvc1", "av01":
		t, err := m.tile(id)
		if err != nil {
			return nil, err
		}
		img.Codec, img.Tiles, img.Columns, img.Rows = typ, []Tile{t}, 1, 1
		img.TileWidth, img.TileHeight = img.Width, img.Height
		m.coding(id, img)
	case "grid":
		if err := m.grid(id, img); err != nil {
			return nil, err
		}
	default:
		return nil, fmt.Errorf("%w: primary item of type %q", ErrUnsupported, typ)
	}
	if img.Codec == "hvc1" && img.Config == nil {
		return nil, fmt.Errorf("%w: no hvcC", ErrUnsupported)
	}
	if img.Width <= 0 || img.Height <= 0 {
		return nil, fmt.Errorf("%w: no image size", ErrUnsupported)
	}
	img.Crop = clampCrop(img.Crop, img.Width, img.Height)
	return img, nil
}

// grid fills img with the tiles of a grid item.
func (m *meta) grid(id uint32, img *Image) error {
	t, err := m.tile(id)
	if err != nil {
		return err
	}
	desc, err := m.readTile(t, 64)
	if err != nil {
		return err
	}
	c := cursor{b: desc}
	c.u8() // version
	flags := c.u8()
	img.Rows, img.Columns = int(c.u8())+1, int(c.u8())+1
	size := 2
	if flags&1 != 0 {
		size = 4
	}
	img.Width, img.Height = int(c.uint(size)), int(c.uint(size))
	if c.bad {
		return fmt.Errorf("%w: short grid descriptor", ErrUnsupported)
	}
	refs := m.refs["dimg"][id]
	if len(refs) != img.Rows*img.Columns || len(refs) > maxTiles {
		return fmt.Errorf("%w: grid of %d×%d with %d tiles", ErrUnsupported, img.Columns, img.Rows, len(refs))
	}
	img.Tiles = make([]Tile, 0, len(refs))
	inline := 0
	for i, ref := range refs {
		typ := m.types[ref]
		if i == 0 {
			img.Codec = typ
		} else if typ != img.Codec {
			return fmt.Errorf("%w: grid mixes %s and %s tiles", ErrUnsupported, img.Codec, typ)
		}
		tile, err := m.tile(ref)
		if err != nil {
			return err
		}
		if inline += len(tile.Inline); inline > maxMetaSize {
			return fmt.Errorf("%w: grid tiles repeat idat", ErrUnsupported)
		}
		img.Tiles = append(img.Tiles, tile)
	}
	first := refs[0]
	tw, th, ok := m.ispe(first)
	if !ok || tw*img.Columns < img.Width || th*img.Rows < img.Height {
		return fmt.Errorf("%w: grid tiles of %d×%d do not cover %d×%d", ErrUnsupported, tw, th, img.Width, img.Height)
	}
	img.TileWidth, img.TileHeight = tw, th
	m.coding(first, img)
	// Colour and depth usually sit on the grid item and its tiles alike; when the grid has none, the tiles say.
	if !img.Colour.NCLX && img.Colour.ICC == nil {
		img.Colour = m.colour(first)
	}
	if img.BitDepth == 0 {
		img.BitDepth = m.pixi(first)
	}
	return nil
}

// present reads the presentation properties of an item: size, crop, rotation, mirror, colour, depth, light.
func (m *meta) present(id uint32, img *Image) {
	img.Width, img.Height, _ = m.ispe(id)
	img.Colour = m.colour(id)
	img.BitDepth = m.pixi(id)
	for _, p := range m.props(id) {
		c := cursor{b: p.data}
		switch p.typ {
		case "irot":
			img.Rotation = int(c.u8() & 3)
		case "imir":
			img.Mirror = int(c.u8() & 1)
		case "clap":
			img.Crop = parseClap(p.data, img.Width, img.Height)
		case "clli":
			if v := c.u16(); !c.bad {
				img.Light.MaxCLL = float64(v)
			}
		case "mdcv":
			c.skip(16)
			if v := c.u32(); !c.bad {
				img.Light.MasteringMax = float64(v) / 10000
			}
		}
	}
}

// coding reads the decoder configuration of a coded item.
func (m *meta) coding(id uint32, img *Image) {
	for _, p := range m.props(id) {
		if p.typ == "hvcC" || p.typ == "av1C" {
			img.Config = p.data
			return
		}
	}
}

func (m *meta) ispe(id uint32) (int, int, bool) {
	for _, p := range m.props(id) {
		if p.typ == "ispe" {
			c := cursor{b: p.data}
			c.fullBox()
			w, h := c.u32(), c.u32()
			if !c.bad && w > 0 && h > 0 && w < 1<<20 && h < 1<<20 {
				return int(w), int(h), true
			}
		}
	}
	return 0, 0, false
}

func (m *meta) colour(id uint32) Colour {
	var out Colour
	for _, p := range m.props(id) {
		if p.typ != "colr" || len(p.data) < 4 {
			continue
		}
		switch string(p.data[:4]) {
		case "nclx":
			c := cursor{b: p.data[4:]}
			pr, tr, mx, fr := c.u16(), c.u16(), c.u16(), c.u8()
			if !c.bad && !out.NCLX {
				out.NCLX, out.Primaries, out.Transfer, out.Matrix, out.FullRange = true, pr, tr, mx, fr&0x80 != 0
			}
		case "prof", "rICC":
			if out.ICC == nil {
				out.ICC = p.data[4:]
			}
		}
	}
	return out
}

func (m *meta) pixi(id uint32) int {
	for _, p := range m.props(id) {
		if p.typ == "pixi" {
			c := cursor{b: p.data}
			c.fullBox()
			if n := c.u8(); n > 0 {
				if d := c.u8(); !c.bad {
					return int(d)
				}
			}
		}
	}
	return 0
}

// parseClap converts a clean aperture box to a rectangle inside w × h (rounded to whole pixels).
func parseClap(data []byte, w, h int) *image.Rectangle {
	c := cursor{b: data}
	wn, wd, hn, hd := c.u32(), c.u32(), c.u32(), c.u32()
	ho, hod, vo, vod := int32(c.u32()), c.u32(), int32(c.u32()), c.u32()
	if c.bad || wd == 0 || hd == 0 || hod == 0 || vod == 0 {
		return nil
	}
	cw, ch := float64(wn)/float64(wd), float64(hn)/float64(hd)
	// The aperture is centred on the picture centre plus the offset.
	left := (float64(w)-cw)/2 + float64(ho)/float64(hod)
	top := (float64(h)-ch)/2 + float64(vo)/float64(vod)
	r := image.Rect(int(left+0.5), int(top+0.5), int(left+cw+0.5), int(top+ch+0.5))
	return &r
}

// clampCrop keeps a crop inside the picture and drops one that is empty or the whole picture.
func clampCrop(r *image.Rectangle, w, h int) *image.Rectangle {
	if r == nil {
		return nil
	}
	c := r.Intersect(image.Rect(0, 0, w, h))
	if c.Empty() || c == image.Rect(0, 0, w, h) {
		return nil
	}
	return &c
}
