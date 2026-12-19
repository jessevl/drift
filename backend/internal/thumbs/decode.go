// @file decode.go
// @description Decodes an image file for the thumbnail pipeline: a size check from the header before decoding, then the image upright (EXIF orientation of JPEGs).
// Used by: thumbs.go.
//
// Formats: JPEG, PNG and GIF (standard library), BMP and TIFF (golang.org/x/image), WebP (gen2brain), HEIF and AVIF
// (heic.go: a Go container parser with libde265 and libavif in WebAssembly, the gen2brain decoders as fallback).
// HEIF and AVIF carry their crop and rotation in the container (heic.go applies them); JPEG's EXIF orientation is
// applied here. Colour is managed for what cameras and phones produce: a JPEG's embedded ICC profile (Display P3 from
// phones, Adobe RGB from cameras) and a HEIF's or AVIF's colr box are converted to sRGB, and HDR (PQ, HLG) is tone
// mapped to an SDR rendition. A gain-map photo (Ultra HDR JPEG, Apple or ISO 21496-1 HEIF) shows its SDR base image.
// A HEIF decodes as its primary image only (alpha, depth maps, thumbnails and gain maps are ignored), always opaque.
package thumbs

import (
	"bufio"
	"context"
	"encoding/binary"
	"errors"
	"fmt"
	"image"
	_ "image/gif" // decoders register themselves with image.Decode
	_ "image/jpeg"
	_ "image/png"
	"io"
	"os"

	_ "github.com/gen2brain/avif"
	_ "github.com/gen2brain/heic"
	_ "github.com/gen2brain/webp"
	_ "golang.org/x/image/bmp"
	_ "golang.org/x/image/tiff"

	"drift/internal/thumbs/colour"
)

// decodeImage reads the image at path. Images larger than MaxPixels are ErrUnsupported (checked from the header, so a
// decompression bomb is never decoded).
func decodeImage(path, mime string) (image.Image, error) {
	return decodeUpright(path, mime, Sizes[0].Max)
}

// decodeUpright is decodeImage with the size an oriented JPEG is reduced to: orienting a full-size photo pixel by
// pixel is slow, so the pipeline passes its largest variant; 0 keeps every pixel (the image editor).
func decodeUpright(path, mime string, orientLimit int) (image.Image, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()

	if isHEIF(mime) || mime == "image/avif" {
		// The gen2brain decoders (AVIF here, HEIF as the fallback) compile a WebAssembly module on first use; it is
		// released again when no decode has needed it for a while (codecs.go).
		defer HoldCodecs()()
		decode := decodeAVIF
		if mime != "image/avif" {
			decode = func(f *os.File, limit int) (image.Image, error) { return decodeHEIF(context.Background(), f, limit) }
		}
		img, err := decode(f, orientLimit)
		if err == nil || errors.Is(err, ErrUnsupported) {
			return img, err
		}
		noteFallback(path, err)
		if _, err := f.Seek(0, io.SeekStart); err != nil {
			return nil, err
		}
	}

	cfg, format, err := image.DecodeConfig(bufio.NewReader(f))
	if err != nil {
		return nil, fmt.Errorf("read %s header: %w", mime, err)
	}
	if cfg.Width <= 0 || cfg.Height <= 0 || int64(cfg.Width)*int64(cfg.Height) > MaxPixels {
		return nil, fmt.Errorf("%w: %d×%d pixels", ErrUnsupported, cfg.Width, cfg.Height)
	}
	if _, err := f.Seek(0, io.SeekStart); err != nil {
		return nil, err
	}
	img, _, err := image.Decode(bufio.NewReader(f))
	if err != nil {
		return nil, fmt.Errorf("decode %s: %w", format, err)
	}
	if format == "heic" {
		// The fallback decoder reads HEIF's alpha plane (a monochrome HEVC auxiliary image) as mid-grey noise, so a cut-out
		// photo would get ghostly, half-transparent thumbnails. The colour planes are right: show the picture opaque.
		return withoutAlpha(img), nil
	}
	var embedded func(*os.File) []byte
	switch format {
	case "png":
		embedded = func(f *os.File) []byte { return pngICC(f) }
	case "webp":
		embedded = func(f *os.File) []byte { return webpICC(f) }
	case "tiff":
		embedded = func(f *os.File) []byte { return tiffICC(f) }
	}
	if embedded != nil {
		// These formats are not oriented here, only colour-managed. The header is read again from the start (a few KB).
		if _, err := f.Seek(0, io.SeekStart); err != nil {
			return nil, err
		}
		if icc := embedded(f); icc != nil {
			if conv := colour.NewConverter(colour.Description{ICC: icc}); !conv.Identity() {
				full := img.Bounds().Size()
				if orientLimit > 0 {
					img = fit(img, orientLimit)
				}
				return withFullSize(conv.ConvertImage(img), full), nil
			}
		}
		return img, nil
	}
	if format != "jpeg" {
		return img, nil
	}
	if _, err := f.Seek(0, io.SeekStart); err != nil {
		return nil, err
	}
	o, icc := jpegHeader(f)
	full := uprightSize(img.Bounds().Size(), o)
	if o != 1 && orientLimit > 0 {
		img = fit(img, orientLimit)
	}
	if icc != nil {
		// Converting colour costs per pixel: a thumbnail's picture is reduced first (the pipeline reduces it anyway).
		if conv := colour.NewConverter(colour.Description{ICC: icc}); !conv.Identity() {
			if orientLimit > 0 {
				img = fit(img, orientLimit)
			}
			img = conv.ConvertImage(img)
		}
	}
	return withFullSize(orient(img, o), full), nil
}

// reduced is a picture the decoder already reduced for the thumbnail pipeline (to orient or colour-convert fewer
// pixels); full is the upright size of the original, which the pipeline records (Result.Width and Height).
type reduced struct {
	image.Image
	full image.Point
}

// withFullSize wraps img when it is smaller than the original's upright size.
func withFullSize(img image.Image, full image.Point) image.Image {
	if img.Bounds().Size() == full {
		return img
	}
	return reduced{Image: img, full: full}
}

// unwrapReduced returns the picture and the upright size of the original.
func unwrapReduced(img image.Image) (image.Image, image.Point) {
	if r, ok := img.(reduced); ok {
		return r.Image, r.full
	}
	return img, img.Bounds().Size()
}

// uprightSize is the size of a picture of size s once turned by an EXIF orientation.
func uprightSize(s image.Point, orientation int) image.Point {
	if orientation >= 5 && orientation <= 8 {
		return image.Pt(s.Y, s.X)
	}
	return s
}

// withoutAlpha makes a decoded NRGBA image fully opaque in place; any other image type is returned as it is.
func withoutAlpha(img image.Image) image.Image {
	nrgba, ok := img.(*image.NRGBA)
	if !ok {
		return img
	}
	for i := 3; i < len(nrgba.Pix); i += 4 {
		nrgba.Pix[i] = 0xFF
	}
	return nrgba
}

// jpegOrientation returns the EXIF orientation (1-8) of a JPEG, or 1 when there is none or it cannot be read.
func jpegOrientation(r io.Reader) int {
	o, _ := jpegHeader(r)
	return o
}

// jpegHeader reads the EXIF orientation (1-8, 1 when there is none) and the embedded ICC profile (nil when there is
// none) of a JPEG from the segments before its image data.
func jpegHeader(r io.Reader) (int, []byte) {
	br := bufio.NewReader(r)
	var soi [2]byte
	if _, err := io.ReadFull(br, soi[:]); err != nil || soi != [2]byte{0xFF, 0xD8} {
		return 1, nil
	}
	orientation := 1
	var chunks [][]byte // ICC_PROFILE chunks by sequence number (1-based)
	for {
		var marker [4]byte
		if _, err := io.ReadFull(br, marker[:]); err != nil || marker[0] != 0xFF {
			break
		}
		if marker[1] == 0xDA || marker[1] == 0xD9 { // image data or the end
			break
		}
		length := int(binary.BigEndian.Uint16(marker[2:])) - 2
		if length < 0 {
			break
		}
		segment := make([]byte, length)
		if _, err := io.ReadFull(br, segment); err != nil {
			break
		}
		switch {
		case marker[1] == 0xE1 && len(segment) > 6 && string(segment[:6]) == "Exif\x00\x00" && orientation == 1:
			orientation = exifOrientation(segment[6:])
		case marker[1] == 0xE2 && len(segment) > 14 && string(segment[:12]) == "ICC_PROFILE\x00":
			seq, total := int(segment[12]), int(segment[13])
			if total > 0 && seq >= 1 && seq <= total {
				if len(chunks) != total {
					chunks = make([][]byte, total)
				}
				chunks[seq-1] = segment[14:]
			}
		}
	}
	var icc []byte
	for _, c := range chunks {
		if c == nil {
			return orientation, nil
		}
		icc = append(icc, c...)
	}
	return orientation, icc
}

// exifOrientation reads tag 0x0112 from IFD0 of a TIFF-structured EXIF block.
func exifOrientation(tiff []byte) int {
	if len(tiff) < 8 {
		return 1
	}
	var order binary.ByteOrder
	switch string(tiff[:2]) {
	case "II":
		order = binary.LittleEndian
	case "MM":
		order = binary.BigEndian
	default:
		return 1
	}
	ifd := int(order.Uint32(tiff[4:8]))
	if ifd < 8 || ifd+2 > len(tiff) {
		return 1
	}
	entries := int(order.Uint16(tiff[ifd:]))
	for i := 0; i < entries; i++ {
		at := ifd + 2 + i*12
		if at+12 > len(tiff) {
			return 1
		}
		if order.Uint16(tiff[at:]) == 0x0112 {
			if v := int(order.Uint16(tiff[at+8:])); v >= 1 && v <= 8 {
				return v
			}
			return 1
		}
	}
	return 1
}

// orient returns img turned upright for an EXIF orientation: 2 mirrors, 3 turns 180°, 4 flips, 5 transposes,
// 6 turns 90° clockwise, 7 transverses, 8 turns 90° counter-clockwise.
func orient(img image.Image, orientation int) image.Image {
	if orientation <= 1 || orientation > 8 {
		return img
	}
	b := img.Bounds()
	w, h := b.Dx(), b.Dy()
	swap := orientation >= 5
	dw, dh := w, h
	if swap {
		dw, dh = h, w
	}
	dst := image.NewNRGBA(image.Rect(0, 0, dw, dh))
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			var dx, dy int
			switch orientation {
			case 2:
				dx, dy = w-1-x, y
			case 3:
				dx, dy = w-1-x, h-1-y
			case 4:
				dx, dy = x, h-1-y
			case 5:
				dx, dy = y, x
			case 6:
				dx, dy = h-1-y, x
			case 7:
				dx, dy = h-1-y, w-1-x
			case 8:
				dx, dy = y, w-1-x
			}
			dst.Set(dx, dy, img.At(b.Min.X+x, b.Min.Y+y))
		}
	}
	return dst
}
