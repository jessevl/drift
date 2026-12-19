// @file raw.go
// @description Finds the JPEG preview that every camera raw file embeds, and the orientation the camera recorded: TIFF-structured raws (CR2, NEF, ARW, DNG, ORF, RW2, PEF, SRW) by walking their IFDs, Canon CR3 by walking its ISO box tree (PRVW, THMB and the CMT1 EXIF block), and Fujifilm RAF by the offset in its header. Pure Go, no demosaicing: Drift shows what the camera itself rendered.
// Used by: embedded.go (KindRaw).
//
// The file is read with ReadAt at the offsets it names, never whole, and only candidates that start like a baseline or
// progressive JPEG are kept (the raw data of CR2 and DNG is also "JPEG" but lossless, which no decoder here reads). A file
// with no usable preview is ErrUnsupported and keeps the type's glyph.
package thumbs

import (
	"bytes"
	"encoding/binary"
	"io"
	"os"
)

// Limits of the walk.
const (
	// maxRawJPEG bounds one preview (a 100 MP camera's preview is a few megabytes).
	maxRawJPEG = 32 << 20
	// maxIFDs bounds how many IFDs of one file are read, so a looping or hostile chain ends.
	maxIFDs = 48
	// maxBoxes bounds the ISO boxes of a CR3 that are visited.
	maxBoxes = 4096
)

// rawPreview is the JPEG preview found in a raw file.
type rawPreview struct {
	data []byte
	// orientation is the EXIF orientation (1 to 8) recorded outside the JPEG, or 1.
	orientation int
}

// readRawPreview opens the raw file at path and returns its largest embedded JPEG.
func readRawPreview(path string) (*rawPreview, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil {
		return nil, err
	}
	size := info.Size()
	var head [32]byte
	n, _ := f.ReadAt(head[:], 0)

	var cands []candidate
	orientation := 1
	switch {
	case n >= 16 && string(head[:15]) == "FUJIFILMCCD-RAW":
		cands = rafCandidates(f, size)
	case n >= 12 && string(head[4:8]) == "ftyp":
		cands, orientation = cr3Candidates(f, size)
	case n >= 8 && (string(head[:2]) == "II" || string(head[:2]) == "MM"):
		cands, orientation = tiffCandidates(f, size)
	default:
		return nil, ErrUnsupported
	}
	return bestPreview(f, cands, orientation)
}

// candidate is where a JPEG might be.
type candidate struct{ offset, length int64 }

// bestPreview picks the preview to decode. The largest variant Drift makes is 1600 px, so the smallest decodable JPEG whose
// long side reaches that is enough and far cheaper to decode than a full-size 30 megapixel one; if none reaches it, the largest wins.
func bestPreview(r io.ReaderAt, cands []candidate, orientation int) (*rawPreview, error) {
	var best *candidate
	var bestPixels int64
	bestEnough := false
	for i := range cands {
		c := &cands[i]
		if c.length < 1024 || c.length > maxRawJPEG {
			continue
		}
		w, h, ok := jpegFrame(r, c.offset, c.length)
		if !ok {
			continue
		}
		pixels := int64(w) * int64(h)
		enough := max(w, h) >= Sizes[0].Max
		switch {
		case best == nil,
			enough && !bestEnough,
			enough && bestEnough && pixels < bestPixels,
			!enough && !bestEnough && pixels > bestPixels:
			best, bestPixels, bestEnough = c, pixels, enough
		}
	}
	if best == nil {
		return nil, ErrUnsupported
	}
	data := make([]byte, best.length)
	if _, err := r.ReadAt(data, best.offset); err != nil && err != io.EOF {
		return nil, err
	}
	return &rawPreview{data: data, orientation: orientation}, nil
}

// jpegFrame returns the pixel size of a JPEG whose first frame header is baseline, extended or progressive (SOF0 to SOF2).
// Anything else is refused: lossless JPEG (SOF3) holds the raw sensor data of some formats and no decoder here reads it.
func jpegFrame(r io.ReaderAt, offset, length int64) (width, height int, ok bool) {
	head := make([]byte, min(length, 64<<10))
	if n, _ := r.ReadAt(head, offset); n < 4 {
		return 0, 0, false
	}
	if head[0] != 0xFF || head[1] != 0xD8 {
		return 0, 0, false
	}
	for pos := 2; pos+4 <= len(head); {
		if head[pos] != 0xFF {
			return 0, 0, false
		}
		marker := head[pos+1]
		switch {
		case marker == 0xFF: // fill byte
			pos++
			continue
		case marker >= 0xC0 && marker <= 0xC2:
			if pos+9 > len(head) {
				return 0, 0, false
			}
			return int(binary.BigEndian.Uint16(head[pos+7:])), int(binary.BigEndian.Uint16(head[pos+5:])), true
		case marker == 0xC3 || (marker >= 0xC5 && marker <= 0xCF && marker != 0xC8 && marker != 0xCC):
			return 0, 0, false // lossless, differential or arithmetic-coded frames
		case marker == 0xDA || marker == 0xD9:
			return 0, 0, false
		}
		pos += 2 + int(binary.BigEndian.Uint16(head[pos+2:]))
	}
	return 0, 0, false
}

// --- TIFF-structured raws ---------------------------------------------------------------------------------------

// TIFF tags read.
const (
	tagCompression      = 0x0103
	tagStripOffsets     = 0x0111
	tagOrientation      = 0x0112
	tagStripByteCounts  = 0x0117
	tagSubIFDs          = 0x014A
	tagJPEGOffset       = 0x0201
	tagJPEGLength       = 0x0202
	tagPanasonicJpgFrom = 0x002E // RW2: the full-size JPEG as an undefined-type value
)

// tiffFile reads IFDs from a file at offsets.
type tiffFile struct {
	r     io.ReaderAt
	size  int64
	order binary.ByteOrder
}

type tiffEntry struct {
	tag, typ uint16
	count    uint32
	value    [4]byte
}

func (t *tiffFile) bytesAt(off int64, n int) ([]byte, bool) {
	if off < 0 || n < 0 || off+int64(n) > t.size {
		return nil, false
	}
	b := make([]byte, n)
	if _, err := t.r.ReadAt(b, off); err != nil && err != io.EOF {
		return nil, false
	}
	return b, true
}

// ifd reads the entries of the IFD at off and the offset of the next one.
func (t *tiffFile) ifd(off int64) ([]tiffEntry, int64) {
	head, ok := t.bytesAt(off, 2)
	if !ok {
		return nil, 0
	}
	n := int(t.order.Uint16(head))
	if n == 0 || n > 512 {
		return nil, 0
	}
	raw, ok := t.bytesAt(off+2, n*12+4)
	if !ok {
		return nil, 0
	}
	entries := make([]tiffEntry, n)
	for i := range entries {
		e := raw[i*12:]
		entries[i] = tiffEntry{tag: t.order.Uint16(e), typ: t.order.Uint16(e[2:]), count: t.order.Uint32(e[4:])}
		copy(entries[i].value[:], e[8:12])
	}
	return entries, int64(t.order.Uint32(raw[n*12:]))
}

// uints returns up to 16 integer values of a SHORT or LONG entry.
func (t *tiffFile) uints(e tiffEntry) []uint32 {
	width := map[uint16]int{3: 2, 4: 4}[e.typ]
	if width == 0 || e.count == 0 {
		return nil
	}
	n := int(min(e.count, 16))
	raw := e.value[:]
	if width*int(e.count) > 4 {
		var ok bool
		if raw, ok = t.bytesAt(int64(t.order.Uint32(e.value[:])), width*n); !ok {
			return nil
		}
	}
	out := make([]uint32, 0, n)
	for i := 0; i < n && (i+1)*width <= len(raw); i++ {
		if width == 2 {
			out = append(out, uint32(t.order.Uint16(raw[i*2:])))
		} else {
			out = append(out, t.order.Uint32(raw[i*4:]))
		}
	}
	return out
}

// tiffCandidates walks IFD0, its chain and its SubIFDs for embedded JPEGs and reads IFD0's orientation.
func tiffCandidates(r io.ReaderAt, size int64) ([]candidate, int) {
	t := &tiffFile{r: r, size: size}
	var head [8]byte
	if _, err := r.ReadAt(head[:], 0); err != nil {
		return nil, 1
	}
	switch string(head[:2]) {
	case "II":
		t.order = binary.LittleEndian
	case "MM":
		t.order = binary.BigEndian
	default:
		return nil, 1
	}
	var (
		cands       []candidate
		orientation = 1
		seen        = map[int64]bool{}
		queue       = []int64{int64(t.order.Uint32(head[4:8]))}
	)
	for visited := 0; len(queue) > 0 && visited < maxIFDs; visited++ {
		off := queue[0]
		queue = queue[1:]
		if off < 8 || seen[off] {
			continue
		}
		seen[off] = true
		entries, next := t.ifd(off)
		if next != 0 {
			queue = append(queue, next)
		}
		var jpegOffset, jpegLength, stripOffset, stripCount, compression uint32
		for _, e := range entries {
			values := t.uints(e)
			first := uint32(0)
			if len(values) > 0 {
				first = values[0]
			}
			switch e.tag {
			case tagOrientation:
				if off == int64(t.order.Uint32(head[4:8])) && first >= 1 && first <= 8 {
					orientation = int(first)
				}
			case tagCompression:
				compression = first
			case tagJPEGOffset:
				jpegOffset = first
			case tagJPEGLength:
				jpegLength = first
			case tagStripOffsets:
				stripOffset = first
				if len(values) > 1 {
					stripOffset = 0 // several strips: not a single JPEG stream
				}
			case tagStripByteCounts:
				stripCount = first
				if len(values) > 1 {
					stripCount = 0
				}
			case tagSubIFDs:
				for _, v := range values {
					queue = append(queue, int64(v))
				}
			case tagPanasonicJpgFrom:
				if e.typ == 7 && e.count > 4 {
					cands = append(cands, candidate{int64(t.order.Uint32(e.value[:])), int64(e.count)})
				}
			}
		}
		if jpegOffset != 0 && jpegLength != 0 {
			cands = append(cands, candidate{int64(jpegOffset), int64(jpegLength)})
		}
		if (compression == 6 || compression == 7) && stripOffset != 0 && stripCount != 0 {
			cands = append(cands, candidate{int64(stripOffset), int64(stripCount)})
		}
	}
	return cands, orientation
}

// --- Fujifilm RAF -----------------------------------------------------------------------------------------------

// rafCandidates reads the JPEG offset and length from the RAF header (big-endian, at bytes 84 and 88).
func rafCandidates(r io.ReaderAt, size int64) []candidate {
	var h [8]byte
	if _, err := r.ReadAt(h[:], 84); err != nil {
		return nil
	}
	off, length := int64(binary.BigEndian.Uint32(h[:4])), int64(binary.BigEndian.Uint32(h[4:]))
	if off <= 0 || length <= 0 || off+length > size {
		return nil
	}
	return []candidate{{off, length}}
}

// --- Canon CR3 --------------------------------------------------------------------------------------------------

// cr3Candidates walks the ISO boxes for the PRVW and THMB previews and the EXIF orientation in CMT1.
func cr3Candidates(r io.ReaderAt, size int64) ([]candidate, int) {
	var cands []candidate
	orientation := 1
	boxes := 0
	var walk func(start, end int64, depth int)
	walk = func(start, end int64, depth int) {
		for pos := start; pos+8 <= end && boxes < maxBoxes; {
			boxes++
			var h [16]byte
			n, _ := r.ReadAt(h[:], pos)
			if n < 8 {
				return
			}
			boxSize, header := int64(binary.BigEndian.Uint32(h[:4])), int64(8)
			switch boxSize {
			case 1:
				if n < 16 {
					return
				}
				boxSize, header = int64(binary.BigEndian.Uint64(h[8:16])), 16
			case 0:
				boxSize = end - pos
			}
			if boxSize < header || pos+boxSize > end {
				return
			}
			content, contentEnd := pos+header, pos+boxSize
			switch kind := string(h[4:8]); kind {
			case "moov":
				if depth < 4 {
					walk(content, contentEnd, depth+1)
				}
			case "uuid":
				if depth < 4 && contentEnd-content > 16 {
					walk(content+16, contentEnd, depth+1)
				}
			case "PRVW", "THMB":
				if c, ok := findJPEGInBox(r, content, contentEnd); ok {
					cands = append(cands, c)
				}
			case "CMT1":
				if o := tiffOrientationAt(r, content, contentEnd); o > 1 {
					orientation = o
				}
			}
			pos += boxSize
		}
	}
	walk(0, size, 0)
	return cands, orientation
}

// findJPEGInBox locates the JPEG inside a PRVW or THMB box: it starts at the first SOI marker in the box's fixed
// fields and runs to the end of the box.
func findJPEGInBox(r io.ReaderAt, start, end int64) (candidate, bool) {
	probe := make([]byte, min(end-start, 64))
	n, _ := r.ReadAt(probe, start)
	i := bytes.Index(probe[:n], []byte{0xFF, 0xD8, 0xFF})
	if i < 0 {
		return candidate{}, false
	}
	return candidate{start + int64(i), end - start - int64(i)}, true
}

// tiffOrientationAt reads IFD0's orientation from a TIFF block stored in a box.
func tiffOrientationAt(r io.ReaderAt, start, end int64) int {
	t := &tiffFile{r: io.NewSectionReader(r, start, end-start), size: end - start}
	var head [8]byte
	if _, err := t.r.ReadAt(head[:], 0); err != nil {
		return 1
	}
	switch string(head[:2]) {
	case "II":
		t.order = binary.LittleEndian
	case "MM":
		t.order = binary.BigEndian
	default:
		return 1
	}
	entries, _ := t.ifd(int64(t.order.Uint32(head[4:8])))
	for _, e := range entries {
		if e.tag == tagOrientation {
			if v := t.uints(e); len(v) > 0 && v[0] >= 1 && v[0] <= 8 {
				return int(v[0])
			}
		}
	}
	return 1
}
