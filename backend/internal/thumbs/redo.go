// @file redo.go
// @description Which existing thumbnails the current pipeline would draw differently. Version 2 changed every HEIF
// and AVIF (new decoder, crop, colour and HDR) and the JPEGs whose embedded ICC profile is not sRGB (phones' Display
// P3, cameras' Adobe RGB); version 3 the PNGs, WebPs and TIFFs whose embedded profile is not sRGB. Other images look
// the same as before and are left alone.
// Used by: internal/extract (media-reprocess).
package thumbs

import (
	"bytes"

	"drift/internal/thumbs/colour"
)

// RedoHeadBytes is how much of a file RedoForVersion needs: a JPEG's segments before the image data, where EXIF (at
// most 64 KB) comes before the ICC profile, and the chunks of a PNG or WebP before theirs. A TIFF whose profile lies
// further in is left as it is.
const RedoHeadBytes = 256 << 10

// RedoForVersion reports whether thumbnails made by pipeline version tv should be made again. head is the start of
// the file (RedoHeadBytes), read only for the formats whose answer depends on their profile: needsHead says so.
func RedoForVersion(mime string, tv int, head []byte) (redo, needsHead bool) {
	if tv >= PipelineVersion || KindOf(mime) != KindImage {
		return false, false
	}
	var profile func([]byte) []byte
	switch {
	case tv < 2 && (isHEIF(mime) || mime == "image/avif"):
		return true, false
	case tv < 2 && mime == "image/jpeg":
		profile = func(h []byte) []byte { _, icc := jpegHeader(bytes.NewReader(h)); return icc }
	case mime == "image/png":
		profile = func(h []byte) []byte { return pngICC(bytes.NewReader(h)) }
	case mime == "image/webp":
		profile = func(h []byte) []byte { return webpICC(bytes.NewReader(h)) }
	case mime == "image/tiff":
		profile = func(h []byte) []byte { return tiffICC(bytes.NewReader(h)) }
	default:
		return false, false
	}
	if head == nil {
		return false, true
	}
	icc := profile(head)
	return icc != nil && !colour.NewConverter(colour.Description{ICC: icc}).Identity(), true
}
