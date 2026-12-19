// @file groups.go
// @description Live photo, motion photo and burst keys: the Apple content identifier and burst UUID from the MakerNote of a HEIC or JPEG, the same content identifier from the `keys` and `ilst` boxes of a MOV, Android burst file names, and the byte range of the video inside a Google or Samsung motion photo.
// Used by: extract.go (stored as `meta.group` and `meta.motion`; internal/mediagroup pairs the items by it).
//
// Nothing here is guessed from time: a key is either in the file's own metadata or in a vendor naming scheme. The Apple
// MakerNote is a small IFD of its own ("Apple iOS\0", a version, a byte order mark, then entries whose offsets count from
// the start of the note); the tags read are ContentIdentifier (0x0011, the live photo's id, equal to the one in its MOV)
// and BurstUUID (0x000B). Motion photos keep the video inside the still: Google's XMP says how long it is (it is the end
// of the file), Samsung appends it behind a "MotionPhoto_Data" marker and a directory ("SEFH ... SEFT").
package extract

import (
	"bytes"
	"encoding/binary"
	"io"
	"regexp"
	"strconv"
	"strings"
)

// GroupVersion is written as `meta.gx` once a file was read for group keys, so the backfill knows which files to read again.
const GroupVersion = 1

// Group is the live photo or burst a file belongs to; Key is unique within the workspace.
type Group struct {
	// Kind is "live" or "burst".
	Kind string `json:"kind"`
	Key  string `json:"key"`
	// Cover is set for the frame an Android camera named as the burst's cover.
	Cover bool `json:"cover,omitempty"`
}

// ID is the value of `items.mediaGroup`.
func (g Group) ID() string { return g.Kind + ":" + g.Key }

// Motion is the embedded video of a motion photo: where it starts in the file and how long it is.
type Motion struct {
	Offset int64 `json:"offset"`
	Length int64 `json:"length"`
}

const (
	tagMakerNote       = 0x927C
	appleBurstUUID     = 0x000B
	appleContentID     = 0x0011
	appleMakerNoteHead = "Apple iOS\x00"
)

// ImageGroup returns the live photo or burst key of an image: from the Apple MakerNote, else from the file name.
func ImageGroup(head []byte, name string) *Group {
	var live, burst string
	for _, tiff := range tiffBlocks(head) {
		if l, b := appleKeys(tiff); l != "" || b != "" {
			live, burst = l, b
			break
		}
	}
	switch {
	case live != "":
		return &Group{Kind: "live", Key: live}
	case burst != "":
		return &Group{Kind: "burst", Key: burst}
	}
	return burstFromName(name)
}

// appleKeys reads the content identifier and burst UUID from the MakerNote of one TIFF block.
func appleKeys(tiff []byte) (contentID, burstUUID string) {
	if !isTIFFHeader(tiff) {
		return "", ""
	}
	var order binary.ByteOrder = binary.LittleEndian
	if tiff[0] == 'M' {
		order = binary.BigEndian
	}
	var exifIFD int
	for _, e := range readIFD(tiff, int(order.Uint32(tiff[4:8])), order) {
		if e.tag == tagExifIFD {
			exifIFD = int(order.Uint32(e.value[:]))
		}
	}
	if exifIFD == 0 {
		return "", ""
	}
	for _, e := range readIFD(tiff, exifIFD, order) {
		if e.tag != tagMakerNote || e.typ != 7 || e.count < 16 {
			continue
		}
		at := int(order.Uint32(e.value[:]))
		if at < 0 || at+int(e.count) > len(tiff) {
			continue
		}
		note := tiff[at : at+int(e.count)]
		if !bytes.HasPrefix(note, []byte(appleMakerNoteHead)) || len(note) < 16 {
			continue
		}
		var noteOrder binary.ByteOrder = binary.BigEndian
		if string(note[12:14]) == "II" {
			noteOrder = binary.LittleEndian
		}
		for _, n := range readIFD(note, 14, noteOrder) {
			switch n.tag {
			case appleContentID:
				contentID = n.ascii(note, noteOrder)
			case appleBurstUUID:
				burstUUID = n.ascii(note, noteOrder)
			}
		}
		return contentID, burstUUID
	}
	return "", ""
}

var (
	// IMG_20150813_161139_BURST001_COVER.jpg: the frames share what comes before _BURST.
	burstSerial = regexp.MustCompile(`(?i)^(.+?)_BURST(\d{1,4})(_COVER)?(?:\.|$)`)
	// 00001IMG_00001_BURST20181231103545123_COVER.jpg: the long number after BURST is the burst's own id.
	burstStamp = regexp.MustCompile(`(?i)_BURST(\d{10,})(_COVER)?(?:\.|$)`)
)

// burstFromName reads the Android burst naming schemes; it returns nil for any other name.
func burstFromName(name string) *Group {
	if m := burstStamp.FindStringSubmatch(name); m != nil {
		return &Group{Kind: "burst", Key: "android-" + m[1], Cover: m[2] != ""}
	}
	if m := burstSerial.FindStringSubmatch(name); m != nil {
		return &Group{Kind: "burst", Key: "android-" + strings.ToLower(m[1]), Cover: m[3] != ""}
	}
	return nil
}

const contentIDKey = "com.apple.quicktime.content.identifier"

// VideoGroup reads the live-photo content identifier of a QuickTime movie: the `keys` box names the metadata items and
// `ilst` holds their values under the same 1-based index. Movies without the key give nil.
func VideoGroup(r io.ReadSeeker) *Group {
	buf, ok := moovBytes(r)
	if !ok || !bytes.Contains(buf, []byte(contentIDKey)) {
		return nil
	}
	index := 0
	if i := bytes.Index(buf, []byte("keys")); i >= 4 && i+16 <= len(buf) {
		end := min(len(buf), i-4+int(binary.BigEndian.Uint32(buf[i-4:])))
		count := int(binary.BigEndian.Uint32(buf[i+8:]))
		pos := i + 12
		for k := 1; k <= count && pos+8 <= end; k++ {
			size := int(binary.BigEndian.Uint32(buf[pos:]))
			if size < 8 || pos+size > end {
				break
			}
			if string(buf[pos+8:pos+size]) == contentIDKey {
				index = k
				break
			}
			pos += size
		}
	}
	if index == 0 {
		return nil
	}
	i := bytes.Index(buf, []byte("ilst"))
	if i < 4 {
		return nil
	}
	end := min(len(buf), i-4+int(binary.BigEndian.Uint32(buf[i-4:])))
	for pos := i + 4; pos+8 <= end; {
		size := int(binary.BigEndian.Uint32(buf[pos:]))
		if size < 8 || pos+size > end {
			break
		}
		if int(binary.BigEndian.Uint32(buf[pos+4:])) == index {
			// item { data { type(4) locale(4) value } }
			item := buf[pos+8 : pos+size]
			if len(item) > 16 && string(item[4:8]) == "data" {
				if id := strings.TrimRight(string(item[16:]), "\x00 "); id != "" {
					return &Group{Kind: "live", Key: strings.ToUpper(id)}
				}
			}
			return nil
		}
		pos += size
	}
	return nil
}

var (
	xmpItem        = regexp.MustCompile(`<Container:Item\b[^>]*Item:Semantic="MotionPhoto"[^>]*>`)
	xmpItemLength  = regexp.MustCompile(`Item:Length="(\d+)"`)
	xmpMicroOffset = regexp.MustCompile(`GCamera:MicroVideoOffset(?:="|>)(\d+)`)
	xmpFlag        = regexp.MustCompile(`GCamera:(?:MotionPhoto|MicroVideo)(?:="|>)1`)
)

// XMPMotion returns the byte length of the video at the end of a Google motion photo, from the XMP in the head of
// the file: Container:Directory item lengths (Motion Photo format 1.0) or MicroVideoOffset (the older format).
// Samsung and Google both write the video last, so its offset is the file size minus this length.
func XMPMotion(head []byte) (int64, bool) {
	start := bytes.Index(head, []byte("<x:xmpmeta"))
	if start < 0 {
		return 0, false
	}
	xmp := head[start:]
	if end := bytes.Index(xmp, []byte("</x:xmpmeta>")); end > 0 {
		xmp = xmp[:end]
	}
	if !xmpFlag.Match(xmp) {
		return 0, false
	}
	if tag := xmpItem.Find(xmp); tag != nil {
		if m := xmpItemLength.FindSubmatch(tag); m != nil {
			if n, err := strconv.ParseInt(string(m[1]), 10, 64); err == nil && n > 0 {
				return n, true
			}
		}
	}
	if m := xmpMicroOffset.FindSubmatch(xmp); m != nil {
		if n, err := strconv.ParseInt(string(m[1]), 10, 64); err == nil && n > 0 {
			return n, true
		}
	}
	return 0, false
}

// ImageMotion finds the video embedded in a JPEG motion photo: Google's XMP first, then Samsung's trailer. It checks
// that an MP4 `ftyp` box really starts at the offset it found, so a wrong length never produces a bogus range.
func ImageMotion(r io.ReadSeeker, head []byte, size int64) (Motion, bool) {
	if len(head) < 2 || head[0] != 0xFF || head[1] != 0xD8 {
		return Motion{}, false
	}
	if length, ok := XMPMotion(head); ok && length < size {
		m := Motion{Offset: size - length, Length: length}
		if isMP4At(r, m.Offset) {
			return m, true
		}
	}
	return samsungMotion(r, size)
}

// isMP4At reports an `ftyp` box at the offset.
func isMP4At(r io.ReadSeeker, offset int64) bool {
	var b [8]byte
	if _, err := r.Seek(offset, io.SeekStart); err != nil {
		return false
	}
	if _, err := io.ReadFull(r, b[:]); err != nil {
		return false
	}
	return string(b[4:8]) == "ftyp"
}

const samsungMarker = "MotionPhoto_Data"

// samsungMotion reads Samsung's trailer: the file ends with "SEFH" (a directory of data blocks, each with its offset
// counted back from the directory and its length) followed by its own length and "SEFT". The block named MotionPhoto_Data
// holds the video after the name.
func samsungMotion(r io.ReadSeeker, size int64) (Motion, bool) {
	if size < 64 {
		return Motion{}, false
	}
	tail := min(size, 8192)
	if _, err := r.Seek(size-tail, io.SeekStart); err != nil {
		return Motion{}, false
	}
	buf := make([]byte, tail)
	if _, err := io.ReadFull(r, buf); err != nil || string(buf[len(buf)-4:]) != "SEFT" {
		return Motion{}, false
	}
	dirLen := int64(binary.LittleEndian.Uint32(buf[len(buf)-8:]))
	if dirLen < 12 || dirLen > int64(len(buf))-8 {
		return Motion{}, false
	}
	dir := buf[len(buf)-8-int(dirLen) : len(buf)-8]
	if string(dir[:4]) != "SEFH" {
		return Motion{}, false
	}
	dirStart := size - 8 - dirLen
	count := int(binary.LittleEndian.Uint32(dir[8:12]))
	for i := 0; i < count && 12+(i+1)*12 <= len(dir); i++ {
		e := dir[12+i*12:]
		back, length := int64(binary.LittleEndian.Uint32(e[4:])), int64(binary.LittleEndian.Uint32(e[8:]))
		blockStart := dirStart - back
		if length < 16 || blockStart < 0 || blockStart+length > dirStart {
			continue
		}
		head := make([]byte, min(length, 64))
		if _, err := r.Seek(blockStart, io.SeekStart); err != nil {
			continue
		}
		if _, err := io.ReadFull(r, head); err != nil {
			continue
		}
		at := bytes.Index(head, []byte(samsungMarker))
		if at < 0 {
			continue
		}
		offset := blockStart + int64(at+len(samsungMarker))
		if isMP4At(r, offset) {
			return Motion{Offset: offset, Length: blockStart + length - offset}, true
		}
	}
	return Motion{}, false
}
