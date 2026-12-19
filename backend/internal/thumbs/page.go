// @file page.go
// @description Renders one image file as a single WebP scaled to a limit, for the pages of a comic archive (CBZ), which are decoded on request rather than ahead of time.
// Used by: internal/filepreview (GET /api/items/{id}/pages/{n}).
package thumbs

import (
	"bytes"
	"fmt"

	"github.com/gen2brain/webp"
)

// PageWebP decodes the image at path (any format the pipeline knows; mime only names it in errors), scales it down to
// limit × limit when larger and returns it as lossy WebP. Files the pipeline will not decode give ErrUnsupported.
func PageWebP(path, mime string, limit int) ([]byte, error) {
	img, err := decodeImage(path, mime)
	if err != nil {
		return nil, err
	}
	var out bytes.Buffer
	if err := webp.Encode(&out, fit(img, limit), webp.Options{Quality: webpQuality}); err != nil {
		return nil, fmt.Errorf("encode page: %w", err)
	}
	return out.Bytes(), nil
}
