// @file exif.go
// @description Camera facts from the EXIF of a photo or a camera raw: the camera, lens, ISO, aperture, shutter time and focal length, stored on the item as `meta.exif` for the Info drawer.
// Used by: extract.go (images).
//
// Same approach as the capture dates (dates.go): the TIFF-structured EXIF block is found in the head of the file and four
// or five tags are read from it. Raws that are TIFF containers (CR2, NEF, ARW, DNG, ORF, RW2) keep these tags in IFD0 and its
// Exif IFD; CR3 keeps them in two TIFF blocks (CMT1 and CMT2), which is why every block found is read and the first value wins.
package extract

import (
	"bytes"
	"encoding/binary"
	"fmt"
	"math"
	"strings"
)

// EXIF tags of the camera facts (the Make tag is declared with the screenshot heuristic).
const (
	tagModel        = 0x0110
	tagExposureTime = 0x829A
	tagFNumber      = 0x829D
	tagISO          = 0x8827
	tagFocalLength  = 0x920A
	tagLensModel    = 0xA434
)

// rational reads a RATIONAL entry (two uint32: numerator and denominator).
func (e ifdEntry) rational(tiff []byte, order binary.ByteOrder) (num, den uint32, ok bool) {
	if e.typ != 5 || e.count == 0 {
		return 0, 0, false
	}
	at := int(order.Uint32(e.value[:]))
	if at < 0 || at+8 > len(tiff) {
		return 0, 0, false
	}
	return order.Uint32(tiff[at:]), order.Uint32(tiff[at+4:]), true
}

// short reads the first value of a SHORT or LONG entry.
func (e ifdEntry) short(order binary.ByteOrder) (uint32, bool) {
	switch {
	case e.typ == 3 && e.count >= 1:
		return uint32(order.Uint16(e.value[:])), true
	case e.typ == 4 && e.count >= 1:
		return order.Uint32(e.value[:]), true
	}
	return 0, false
}

// ImageFacts returns the camera facts found in the head of an image: `camera`, `lens`, `iso`, `aperture` (f-number),
// `shutter` (as text, "1/250" or "2"), and `focalLength` (millimetres). Missing facts are left out; a file with none gives nil.
func ImageFacts(head []byte) map[string]any {
	facts := map[string]any{}
	set := func(key string, value any) {
		if _, taken := facts[key]; !taken {
			facts[key] = value
		}
	}
	var make_, model string
	for _, tiff := range tiffBlocks(head) {
		if !isTIFFHeader(tiff) {
			continue
		}
		var order binary.ByteOrder = binary.LittleEndian
		if tiff[0] == 'M' {
			order = binary.BigEndian
		}
		ifd0 := int(order.Uint32(tiff[4:8]))
		var exifIFD int
		read := func(entries []ifdEntry) {
			for _, e := range entries {
				switch e.tag {
				case tagMake:
					if make_ == "" {
						make_ = e.ascii(tiff, order)
					}
				case tagModel:
					if model == "" {
						model = e.ascii(tiff, order)
					}
				case tagExifIFD:
					exifIFD = int(order.Uint32(e.value[:]))
				case tagLensModel:
					if lens := cleanFact(e.ascii(tiff, order)); lens != "" {
						set("lens", lens)
					}
				case tagISO:
					if v, ok := e.short(order); ok && v > 0 && v < 10_000_000 {
						set("iso", int(v))
					}
				case tagFNumber:
					if n, d, ok := e.rational(tiff, order); ok && d != 0 && n != 0 {
						set("aperture", math.Round(float64(n)/float64(d)*10)/10)
					}
				case tagExposureTime:
					if n, d, ok := e.rational(tiff, order); ok && d != 0 && n != 0 {
						set("shutter", shutterText(n, d))
					}
				case tagFocalLength:
					if n, d, ok := e.rational(tiff, order); ok && d != 0 && n != 0 {
						set("focalLength", math.Round(float64(n)/float64(d)*10)/10)
					}
				}
			}
		}
		read(readIFD(tiff, ifd0, order))
		if exifIFD > 0 {
			read(readIFD(tiff, exifIFD, order))
		}
	}
	if camera := cameraName(make_, model); camera != "" {
		facts["camera"] = camera
	}
	if len(facts) == 0 {
		return nil
	}
	return facts
}

// cameraName joins make and model without repeating the make ("Canon" + "Canon EOS R5" is "Canon EOS R5").
func cameraName(maker, model string) string {
	maker, model = cleanFact(maker), cleanFact(model)
	switch {
	case model == "":
		return maker
	case maker == "" || strings.HasPrefix(strings.ToLower(model), strings.ToLower(maker)):
		return model
	}
	return maker + " " + model
}

// cleanFact trims the padding cameras leave in text values and drops unprintable bytes.
func cleanFact(s string) string {
	s = string(bytes.TrimRight([]byte(s), "\x00 "))
	return strings.TrimSpace(strings.Map(func(r rune) rune {
		if r < 32 || r == 127 {
			return -1
		}
		return r
	}, s))
}

// shutterText writes an exposure time the way cameras show it: "1/250" for a fraction of a second, "2" or "0.8" at a second or more.
func shutterText(num, den uint32) string {
	seconds := float64(num) / float64(den)
	if seconds >= 1 {
		return fmt.Sprintf("%g", math.Round(seconds*10)/10)
	}
	return fmt.Sprintf("1/%d", int(math.Round(1/seconds)))
}
