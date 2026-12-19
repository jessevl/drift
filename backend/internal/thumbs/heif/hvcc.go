// @file hvcc.go
// @description Reads an HEVC decoder configuration record (hvcC): the NAL unit length size of the coded data and the
// parameter sets (VPS, SPS, PPS, SEI) a decoder needs before the first slice.
// Used by: internal/thumbs (heic.go).
package heif

import "fmt"

// HEVCConfig returns the parameter-set NAL units of an hvcC payload and the byte length of the NAL size field that
// precedes every NAL unit of the coded image data (1, 2 or 4).
func HEVCConfig(hvcC []byte) (nals [][]byte, lengthSize int, err error) {
	if len(hvcC) < 23 {
		return nil, 0, fmt.Errorf("%w: short hvcC", ErrUnsupported)
	}
	lengthSize = int(hvcC[21]&3) + 1
	if lengthSize == 3 {
		return nil, 0, fmt.Errorf("%w: NAL length size 3", ErrUnsupported)
	}
	c := cursor{b: hvcC[23:]}
	for arrays := int(hvcC[22]); arrays > 0 && !c.bad; arrays-- {
		c.u8() // completeness and NAL unit type
		for n := int(c.u16()); n > 0 && !c.bad; n-- {
			if nal := c.bytes(int(c.u16())); !c.bad && len(nal) > 0 {
				nals = append(nals, nal)
			}
		}
	}
	if c.bad || len(nals) == 0 {
		return nil, 0, fmt.Errorf("%w: malformed hvcC", ErrUnsupported)
	}
	return nals, lengthSize, nil
}
