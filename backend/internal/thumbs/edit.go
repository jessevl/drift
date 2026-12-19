// @file edit.go
// @description DecodeForEdit: the full-size, upright picture of an image the browser cannot decode itself (HEIC, AVIF, TIFF, BMP, a camera raw's embedded preview), for the photo editor's source endpoint.
// Used by: internal/imageedit.
//
// The editor renders in the browser. JPEG, PNG, WebP and GIF go to it as they are; for the other formats the server
// decodes the picture once and hands it over as a high-quality JPEG. Unlike the thumbnail pipeline nothing is reduced:
// an oriented JPEG or raw preview is turned upright at full size. The pixel limit (MaxPixels) still applies.
package thumbs

import (
	"bytes"
	"image"
	"os"
)

// BrowserDecodable reports whether browsers decode the MIME type themselves (the editor then reads the original bytes).
func BrowserDecodable(mime string) bool {
	switch mime {
	case "image/jpeg", "image/png", "image/webp", "image/gif":
		return true
	}
	return false
}

// Decodable reports whether DecodeForEdit can read the MIME type: an image with a registered decoder, or a camera raw.
func Decodable(mime string) bool {
	k := KindOf(mime)
	return k == KindImage || k == KindRaw
}

// DecodeForEdit decodes the picture at src upright and at full size. tmpDir holds a raw's extracted preview briefly.
func DecodeForEdit(src, mime, tmpDir string) (image.Image, error) {
	switch KindOf(mime) {
	case KindImage:
		return decodeUpright(src, mime, 0)
	case KindRaw:
		return decodeRawForEdit(src, tmpDir)
	}
	return nil, ErrUnsupported
}

// decodeRawForEdit is decodeEmbedded for a raw without the reduction: the preview at its own size, upright.
func decodeRawForEdit(src, tmpDir string) (image.Image, error) {
	found, err := findEmbedded(KindRaw, src)
	if err != nil {
		return nil, err
	}
	tmp, err := os.CreateTemp(tmpDir, "edit-raw-*"+extOf(found.mime))
	if err != nil {
		return nil, err
	}
	defer os.Remove(tmp.Name())
	if _, err := tmp.Write(found.data); err != nil {
		tmp.Close()
		return nil, err
	}
	if err := tmp.Close(); err != nil {
		return nil, err
	}
	img, err := decodeUpright(tmp.Name(), found.mime, 0)
	if err != nil || found.orientation <= 1 || jpegOrientation(bytes.NewReader(found.data)) != 1 {
		return img, err
	}
	return orient(img, found.orientation), nil
}
