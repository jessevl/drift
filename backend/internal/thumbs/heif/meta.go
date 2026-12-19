// @file meta.go
// @description Reads the item tables of a HEIF `meta` box: pitm, iinf, iloc, iref, idat and the property associations
// (ipco, ipma). Everything is bounded by the size of the meta box, which Parse caps.
// Used by: heif.go.
package heif

import (
	"fmt"
	"io"
)

type extent struct{ offset, length uint64 }

type location struct {
	method  int
	base    uint64
	extents []extent
}

type meta struct {
	r     io.ReaderAt
	size  int64
	pitm  uint32
	types map[uint32]string
	locs  map[uint32]location
	refs  map[string]map[uint32][]uint32
	ipco  []box
	assoc map[uint32][]int // item -> property indexes (1-based), in ipma order
	idat  []byte
}

// props returns the properties associated with an item, in ipma order.
func (m *meta) props(id uint32) []box {
	var out []box
	for _, i := range m.assoc[id] {
		if i >= 1 && i <= len(m.ipco) {
			out = append(out, m.ipco[i-1])
		}
	}
	return out
}

func readMeta(payload []byte) (*meta, error) {
	c := cursor{b: payload}
	c.fullBox()
	if c.bad {
		return nil, fmt.Errorf("%w: empty meta box", ErrUnsupported)
	}
	m := &meta{types: map[uint32]string{}, locs: map[uint32]location{}, refs: map[string]map[uint32][]uint32{}, assoc: map[uint32][]int{}}
	boxes := children(c.b)
	if b, ok := find(boxes, "hdlr"); !ok || len(b.data) < 12 || string(b.data[8:12]) != "pict" {
		return nil, fmt.Errorf("%w: not a picture meta box", ErrUnsupported)
	}
	b, ok := find(boxes, "pitm")
	if !ok {
		return nil, fmt.Errorf("%w: no primary item", ErrUnsupported)
	}
	pc := cursor{b: b.data}
	if v, _ := pc.fullBox(); v == 0 {
		m.pitm = uint32(pc.u16())
	} else {
		m.pitm = pc.u32()
	}
	if pc.bad {
		return nil, fmt.Errorf("%w: short pitm", ErrUnsupported)
	}
	if b, ok := find(boxes, "iinf"); ok {
		m.readIinf(b.data)
	}
	if b, ok := find(boxes, "iloc"); ok {
		if err := m.readIloc(b.data); err != nil {
			return nil, err
		}
	}
	if b, ok := find(boxes, "iref"); ok {
		m.readIref(b.data)
	}
	if b, ok := find(boxes, "idat"); ok {
		m.idat = b.data
	}
	if b, ok := find(boxes, "iprp"); ok {
		m.readIprp(b.data)
	}
	if _, ok := m.types[m.pitm]; !ok {
		return nil, fmt.Errorf("%w: primary item %d is not listed", ErrUnsupported, m.pitm)
	}
	return m, nil
}

func (m *meta) readIinf(data []byte) {
	c := cursor{b: data}
	if v, _ := c.fullBox(); v == 0 {
		c.skip(2)
	} else {
		c.skip(4)
	}
	if c.bad {
		return
	}
	for _, infe := range children(c.b) {
		if infe.typ != "infe" {
			continue
		}
		ic := cursor{b: infe.data}
		v, _ := ic.fullBox()
		if v < 2 {
			continue // version 0 and 1 items are not images
		}
		var id uint32
		if v == 2 {
			id = uint32(ic.u16())
		} else {
			id = ic.u32()
		}
		ic.skip(2) // protection index
		typ := ic.bytes(4)
		if !ic.bad {
			m.types[id] = string(typ)
		}
	}
}

func (m *meta) readIloc(data []byte) error {
	c := cursor{b: data}
	v, _ := c.fullBox()
	sizes := c.u16()
	offSize, lenSize, baseSize, idxSize := int(sizes>>12), int(sizes>>8&15), int(sizes>>4&15), 0
	if v == 1 || v == 2 {
		idxSize = int(sizes & 15)
	}
	var count uint32
	if v < 2 {
		count = uint32(c.u16())
	} else {
		count = c.u32()
	}
	for i := uint32(0); i < count && !c.bad; i++ {
		var id uint32
		if v < 2 {
			id = uint32(c.u16())
		} else {
			id = c.u32()
		}
		var loc location
		if v == 1 || v == 2 {
			loc.method = int(c.u16() & 15)
		}
		if ref := c.u16(); ref != 0 {
			loc.method = -1 // data in another file
		}
		loc.base = c.uint(baseSize)
		n := int(c.u16())
		if n > maxExtents {
			return fmt.Errorf("%w: item %d has %d extents", ErrUnsupported, id, n)
		}
		for j := 0; j < n && !c.bad; j++ {
			c.uint(idxSize)
			off, length := c.uint(offSize), c.uint(lenSize)
			loc.extents = append(loc.extents, extent{off, length})
		}
		m.locs[id] = loc
	}
	if c.bad {
		return fmt.Errorf("%w: short iloc", ErrUnsupported)
	}
	return nil
}

func (m *meta) readIref(data []byte) {
	c := cursor{b: data}
	v, _ := c.fullBox()
	for _, ref := range children(c.b) {
		rc := cursor{b: ref.data}
		var from uint32
		if v == 0 {
			from = uint32(rc.u16())
		} else {
			from = rc.u32()
		}
		n := int(rc.u16())
		to := make([]uint32, 0, min(n, maxTiles))
		for i := 0; i < n && !rc.bad; i++ {
			if v == 0 {
				to = append(to, uint32(rc.u16()))
			} else {
				to = append(to, rc.u32())
			}
		}
		if rc.bad {
			continue
		}
		if m.refs[ref.typ] == nil {
			m.refs[ref.typ] = map[uint32][]uint32{}
		}
		if _, seen := m.refs[ref.typ][from]; !seen {
			m.refs[ref.typ][from] = to
		}
	}
}

func (m *meta) readIprp(data []byte) {
	boxes := children(data)
	if b, ok := find(boxes, "ipco"); ok {
		m.ipco = children(b.data)
	}
	for _, b := range boxes {
		if b.typ != "ipma" {
			continue
		}
		c := cursor{b: b.data}
		v, flags := c.fullBox()
		count := c.u32()
		for i := uint32(0); i < count && !c.bad; i++ {
			var id uint32
			if v < 1 {
				id = uint32(c.u16())
			} else {
				id = c.u32()
			}
			n := int(c.u8())
			for j := 0; j < n && !c.bad; j++ {
				var idx int
				if flags&1 != 0 {
					idx = int(c.u16() & 0x7FFF)
				} else {
					idx = int(c.u8() & 0x7F)
				}
				m.assoc[id] = append(m.assoc[id], idx)
			}
		}
	}
}
