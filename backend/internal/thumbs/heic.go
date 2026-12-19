// @file heic.go
// @description The HEIF path of the image decoder: the container parsed in Go (internal/thumbs/heif), each HEVC tile
// decoded by libde265 in WebAssembly (internal/thumbs/hevc) at its native bit depth and written straight into the
// picture through its colour description (internal/thumbs/colour: wide gamut to sRGB, PQ/HLG tone mapped), then the
// clean aperture, the track's display size and the rotation and mirroring. AVIF reuses the container parser for its
// colour, crop and orientation around gen2brain's libavif decode.
// Used by: decode.go.
//
// Anything this path rejects falls back to the gen2brain decoders (decode.go), and every fallback is counted and
// logged ("[thumbs] heif fallback").
package thumbs

import (
	"context"
	"errors"
	"fmt"
	"image"
	"io"
	"log"
	"os"
	"sync"
	"sync/atomic"

	"github.com/gen2brain/avif"

	"drift/internal/thumbs/colour"
	"drift/internal/thumbs/heif"
	"drift/internal/thumbs/hevc"
)

// heifFallbacks counts the HEIF and AVIF files the new path handed to the gen2brain decoders.
var heifFallbacks atomic.Int64

func noteFallback(path string, err error) {
	n := heifFallbacks.Add(1)
	log.Printf("[thumbs] heif fallback %d (%s): %v", n, path, err)
}

// isHEIF reports whether the MIME type is decoded by this path.
func isHEIF(mime string) bool {
	return mime == "image/heic" || mime == "image/heif" || mime == "image/heic-sequence" || mime == "image/heif-sequence"
}

// orientationOf maps irot (quarter turns anti-clockwise) followed by imir (0: top-bottom, 1: left-right, -1: none) to
// the EXIF orientation that orient() applies.
func orientationOf(rotation, mirror int) int {
	table := [4][3]int{{1, 4, 2}, {8, 5, 7}, {3, 2, 4}, {6, 7, 5}}
	return table[rotation&3][min(max(mirror, -1), 1)+1]
}

// decodeHEIF decodes a HEIF file's picture upright, cropped and in sRGB. orientLimit is as in decodeUpright.
func decodeHEIF(ctx context.Context, f *os.File, orientLimit int) (image.Image, error) {
	info, err := f.Stat()
	if err != nil {
		return nil, err
	}
	pic, err := heif.Parse(f, info.Size())
	if err != nil {
		return nil, err
	}
	if pic.Codec != "hvc1" {
		return nil, fmt.Errorf("%w: codec %q", heif.ErrUnsupported, pic.Codec)
	}
	if int64(pic.Width)*int64(pic.Height) > MaxPixels {
		return nil, fmt.Errorf("%w: %d×%d pixels", ErrUnsupported, pic.Width, pic.Height)
	}
	params, nalLen, err := heif.HEVCConfig(pic.Config)
	if err != nil {
		return nil, err
	}
	var (
		dst      *image.NRGBA
		conv     *colour.Converter
		convOnce sync.Once
		next     atomic.Int64
	)
	if len(pic.Tiles) > 1 {
		dst = image.NewNRGBA(image.Rect(0, 0, pic.Width, pic.Height))
	}
	// Grid tiles decode side by side, one module instance each (hevc.MaxConcurrent bounds them overall).
	workers := min(len(pic.Tiles), hevc.MaxConcurrent)
	errs := make([]error, workers)
	var wg sync.WaitGroup
	for w := range workers {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for i := int(next.Add(1) - 1); i < len(pic.Tiles); i = int(next.Add(1) - 1) {
				tile := pic.Tiles[i]
				at := image.Pt(i%pic.Columns*pic.TileWidth, i/pic.Columns*pic.TileHeight)
				err := hevc.Decode(ctx, params, nalLen, tile.Size(), fillTile(f, tile), func(p *hevc.Picture) error {
					convOnce.Do(func() { conv = colour.NewConverter(describe(pic, p)) })
					if dst == nil { // a single image (one worker): its decoded size, inside the declared one
						w, h := p.Width, p.Height
						if pic.Width > 0 {
							w, h = min(w, pic.Width), min(h, pic.Height)
						}
						dst = image.NewNRGBA(image.Rect(0, 0, w, h))
					}
					// A tile never writes outside its cell: the workers share dst.
					w, h := p.Width, p.Height
					if len(pic.Tiles) > 1 {
						w, h = min(w, pic.TileWidth), min(h, pic.TileHeight)
					}
					conv.ConvertPlanes(dst, at, colour.Planes{Width: w, Height: h, Chroma: p.Chroma, Bits: p.BitsY,
						Y: p.Y, Cb: p.Cb, Cr: p.Cr, StrideY: p.StrideY, StrideC: p.StrideC})
					return nil
				})
				if err != nil {
					errs[w] = fmt.Errorf("tile %d: %w", i, err)
					next.Store(int64(len(pic.Tiles))) // stop the other workers
					return
				}
			}
		}()
	}
	wg.Wait()
	if err := errors.Join(errs...); err != nil {
		return nil, err
	}
	return present(dst, pic, orientLimit), nil
}

// describe combines the container's colour description with the bitstream's (VUI), the container's winning.
func describe(pic *heif.Image, p *hevc.Picture) colour.Description {
	d := colour.Description{Matrix: p.Matrix, Primaries: p.Primaries, Transfer: p.Transfer, FullRange: p.FullRange,
		ICC: pic.Colour.ICC, MaxCLL: pic.Light.MaxCLL, MasteringMax: pic.Light.MasteringMax, Bits: p.BitsY}
	if pic.Colour.NCLX {
		d.Matrix, d.Primaries, d.Transfer, d.FullRange = int(pic.Colour.Matrix), int(pic.Colour.Primaries), int(pic.Colour.Transfer), pic.Colour.FullRange
	}
	return d
}

// fillTile returns the writer of a tile's coded bytes into the decoder's input buffer.
func fillTile(r io.ReaderAt, t heif.Tile) func([]byte) error {
	return func(buf []byte) error {
		if t.Inline != nil {
			copy(buf, t.Inline)
			return nil
		}
		at := 0
		for _, e := range t.Extents {
			if _, err := r.ReadAt(buf[at:at+int(e.Length)], e.Offset); err != nil {
				return fmt.Errorf("read tile: %w", err)
			}
			at += int(e.Length)
		}
		return nil
	}
}

// present applies the clean aperture, a sequence's display size and the orientation. Thumbnails (orientLimit > 0)
// are reduced before they are turned, which is much cheaper than turning every pixel of the full picture.
func present(img *image.NRGBA, pic *heif.Image, orientLimit int) image.Image {
	var out image.Image = img
	if pic.Crop != nil {
		out = img.SubImage(pic.Crop.Intersect(img.Bounds()))
	}
	if dw, dh := pic.DisplayWidth, pic.DisplayHeight; dw > 0 && dh > 0 && (dw != out.Bounds().Dx() || dh != out.Bounds().Dy()) &&
		int64(dw)*int64(dh) <= MaxPixels {
		out = resize(out, dw, dh)
	}
	o := orientationOf(pic.Rotation, pic.Mirror)
	if o == 1 {
		return out
	}
	full := uprightSize(out.Bounds().Size(), o)
	if orientLimit > 0 {
		out = fit(out, orientLimit)
	}
	return withFullSize(orient(out, o), full)
}

// decodeAVIF decodes an AVIF with gen2brain's libavif, then applies what the container says: colour (wide gamut and
// PQ/HLG, which libavif leaves as code values), crop and orientation.
func decodeAVIF(f *os.File, orientLimit int) (image.Image, error) {
	info, err := f.Stat()
	if err != nil {
		return nil, err
	}
	pic, err := heif.Parse(f, info.Size())
	if err != nil {
		return nil, err
	}
	if pic.Codec != "av01" {
		return nil, fmt.Errorf("%w: codec %q", heif.ErrUnsupported, pic.Codec)
	}
	if int64(pic.Width)*int64(pic.Height) > MaxPixels {
		return nil, fmt.Errorf("%w: %d×%d pixels", ErrUnsupported, pic.Width, pic.Height)
	}
	if _, err := f.Seek(0, io.SeekStart); err != nil {
		return nil, err
	}
	decoded, err := avif.Decode(f)
	if err != nil {
		return nil, fmt.Errorf("decode avif: %w", err)
	}
	bits := 8
	switch decoded.(type) {
	case *image.RGBA64, *image.NRGBA64:
		bits = 16
	}
	d := colour.Description{Primaries: int(pic.Colour.Primaries), Transfer: int(pic.Colour.Transfer), ICC: pic.Colour.ICC,
		MaxCLL: pic.Light.MaxCLL, MasteringMax: pic.Light.MasteringMax, Bits: bits}
	if !pic.Colour.NCLX {
		d.Primaries, d.Transfer = colour.PrimariesBT709, colour.TransferSRGB
	}
	img := colour.NewConverter(d).ConvertImage(decoded)
	pic.Width, pic.Height = img.Bounds().Dx(), img.Bounds().Dy()
	return present(img, pic, orientLimit), nil
}
