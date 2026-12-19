// @file box.go
// @description ISOBMFF box reading for the HEIF parser: top-level boxes from the file through io.ReaderAt (nothing but
// the `meta` box and the movie header is read into memory), child boxes from a byte slice, and a bounds-checked cursor.
// Used by: heif.go, sequence.go.
package heif

import (
	"encoding/binary"
	"io"
)

// box is one box: its type and payload (after the size, type and any 64-bit size).
type box struct {
	typ  string
	data []byte
}

// topBox is a top-level box located in the file without reading its payload.
type topBox struct {
	typ          string
	offset, size int64 // payload offset and size
}

// topLevel lists the top-level boxes of the file. A box running past the end ends the list (the file may be cut).
func topLevel(r io.ReaderAt, size int64) ([]topBox, error) {
	var out []topBox
	var hdr [16]byte
	for at := int64(0); at+8 <= size && len(out) < maxTopBoxes; {
		if _, err := r.ReadAt(hdr[:8], at); err != nil {
			return nil, err
		}
		n, head := int64(binary.BigEndian.Uint32(hdr[:4])), int64(8)
		switch n {
		case 0: // to the end of the file
			n = size - at
		case 1:
			if _, err := r.ReadAt(hdr[8:16], at+8); err != nil {
				return nil, err
			}
			n, head = int64(binary.BigEndian.Uint64(hdr[8:16])), 16
		}
		if n < head || n > size-at {
			break
		}
		out = append(out, topBox{typ: string(hdr[4:8]), offset: at + head, size: n - head})
		at += n
	}
	return out, nil
}

// children splits a payload into its boxes; a malformed tail is ignored (the boxes before it are kept).
func children(data []byte) []box {
	var out []box
	for len(data) >= 8 {
		n, head := uint64(binary.BigEndian.Uint32(data)), uint64(8)
		switch n {
		case 0:
			n = uint64(len(data))
		case 1:
			if len(data) < 16 {
				return out
			}
			n, head = binary.BigEndian.Uint64(data[8:]), 16
		}
		if n < head || n > uint64(len(data)) {
			return out
		}
		out = append(out, box{typ: string(data[4:8]), data: data[head:n]})
		data = data[n:]
	}
	return out
}

// find returns the first child of the given type.
func find(boxes []box, typ string) (box, bool) {
	for _, b := range boxes {
		if b.typ == typ {
			return b, true
		}
	}
	return box{}, false
}

// cursor reads big-endian fields from a payload; a read past the end sets bad and returns zero.
type cursor struct {
	b   []byte
	bad bool
}

func (c *cursor) skip(n int) {
	if n < 0 || n > len(c.b) {
		c.bad, c.b = true, nil
		return
	}
	c.b = c.b[n:]
}

func (c *cursor) bytes(n int) []byte {
	if n < 0 || n > len(c.b) {
		c.bad, c.b = true, nil
		return nil
	}
	v := c.b[:n]
	c.b = c.b[n:]
	return v
}

func (c *cursor) u8() uint8 {
	if v := c.bytes(1); v != nil {
		return v[0]
	}
	return 0
}

func (c *cursor) u16() uint16 {
	if v := c.bytes(2); v != nil {
		return binary.BigEndian.Uint16(v)
	}
	return 0
}

func (c *cursor) u32() uint32 {
	if v := c.bytes(4); v != nil {
		return binary.BigEndian.Uint32(v)
	}
	return 0
}

// uint reads an unsigned field of 0, 4 (as 8 bits is not used by iloc), or 1, 2, 4 or 8 bytes.
func (c *cursor) uint(size int) uint64 {
	switch size {
	case 0:
		return 0
	case 1:
		return uint64(c.u8())
	case 2:
		return uint64(c.u16())
	case 4:
		return uint64(c.u32())
	case 8:
		if v := c.bytes(8); v != nil {
			return binary.BigEndian.Uint64(v)
		}
		return 0
	}
	c.bad = true
	return 0
}

// fullBox reads the version and flags of a FullBox.
func (c *cursor) fullBox() (version uint8, flags uint32) {
	v := c.u32()
	return uint8(v >> 24), v & 0xFFFFFF
}
