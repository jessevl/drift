// @file screenshot.go
// @description The screenshot heuristic of the Photos Screenshots filter: a file name that starts with a known screenshot prefix, or a PNG without an EXIF camera make.
// Used by: extract.go (writes `meta.screenshot`), backfill.go (existing photos).
//
// It is a heuristic by design: a name prefix catches the operating systems' own screenshots in many languages, and a PNG
// that no camera wrote catches renamed ones. Wrong guesses cost one photo in the wrong chip, never a hidden photo.
package extract

import (
	"encoding/binary"
	"strings"
)

// tagMake is the EXIF Make tag (IFD0): present when a camera or phone wrote the picture.
const tagMake = 0x010F

var screenshotPrefixes = []string{
	"screenshot", "screen shot", "schermafbeelding", "bildschirmfoto", "capture d'écran", "capture d’écran", "captura de pantalla",
}

// NameLooksLikeScreenshot reports whether a file name starts with a screenshot prefix, ignoring case.
func NameLooksLikeScreenshot(name string) bool {
	lower := strings.ToLower(strings.TrimSpace(name))
	for _, p := range screenshotPrefixes {
		if strings.HasPrefix(lower, p) {
			return true
		}
	}
	return false
}

// IsScreenshot applies the whole heuristic to a file's name, MIME type and the head of its bytes (head may be nil when
// the name already decides).
func IsScreenshot(name, mime string, head []byte) bool {
	if NameLooksLikeScreenshot(name) {
		return true
	}
	return strings.EqualFold(mime, "image/png") && !hasCameraMake(head)
}

// hasCameraMake reports whether an EXIF block in the head carries a Make tag.
func hasCameraMake(head []byte) bool {
	for _, tiff := range tiffBlocks(head) {
		if !isTIFFHeader(tiff) {
			continue
		}
		var order binary.ByteOrder = binary.LittleEndian
		if tiff[0] == 'M' {
			order = binary.BigEndian
		}
		for _, e := range readIFD(tiff, int(order.Uint32(tiff[4:8])), order) {
			if e.tag == tagMake {
				return true
			}
		}
	}
	return false
}
