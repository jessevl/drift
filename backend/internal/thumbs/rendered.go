// @file rendered.go
// @description Derives the list-size WebP variants (s and m) of an image the browser rendered, such as a whiteboard's thumbnail.
// Used by: internal/items (PUT /api/items/{id}/thumbnail).
package thumbs

import (
	"bytes"
	"fmt"
	"image/png"

	"github.com/gen2brain/webp"
)

// RenderedVariants decodes a PNG and returns its "m" (up to 768 px) and "s" (up to 256 px) lossy WebP variants.
// The browser sends the picture, so it is checked like any upload: a PNG that does not decode, or is larger than
// MaxPixels, is rejected with an error and no variants.
func RenderedVariants(data []byte) (map[string][]byte, error) {
	cfg, err := png.DecodeConfig(bytes.NewReader(data))
	if err != nil {
		return nil, fmt.Errorf("read png header: %w", err)
	}
	if cfg.Width <= 0 || cfg.Height <= 0 || cfg.Width*cfg.Height > MaxPixels {
		return nil, fmt.Errorf("png of %dx%d pixels is out of bounds", cfg.Width, cfg.Height)
	}
	img, err := png.Decode(bytes.NewReader(data))
	if err != nil {
		return nil, fmt.Errorf("decode png: %w", err)
	}
	out := map[string][]byte{}
	for _, size := range Sizes {
		if size.Name == "l" {
			continue
		}
		img = fit(img, size.Max)
		var buf bytes.Buffer
		if err := webp.Encode(&buf, img, webp.Options{Quality: webpQuality}); err != nil {
			return nil, fmt.Errorf("variant %s: %w", size.Name, err)
		}
		out[size.Name] = buf.Bytes()
	}
	return out, nil
}
