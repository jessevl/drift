// @file fuzz_test.go
// @description Fuzz target for the HEIF container parser: whatever the bytes, Parse returns an image or ErrUnsupported,
// never panics, and never points outside the file. Seeded with the fixtures in ../testdata/heic.
package heif

import (
	"bytes"
	"errors"
	"image"
	"os"
	"path/filepath"
	"testing"
)

func FuzzParse(f *testing.F) {
	names, _ := filepath.Glob(filepath.Join("..", "testdata", "heic", "*.hei*"))
	avifs, _ := filepath.Glob(filepath.Join("..", "testdata", "heic", "*.avif"))
	for _, name := range append(names, avifs...) {
		if data, err := os.ReadFile(name); err == nil {
			f.Add(data)
		}
	}
	f.Fuzz(func(t *testing.T, data []byte) {
		img, err := Parse(bytes.NewReader(data), int64(len(data)))
		if err != nil {
			if !errors.Is(err, ErrUnsupported) {
				t.Fatalf("error %v is not ErrUnsupported", err)
			}
			return
		}
		if len(img.Tiles) == 0 || len(img.Tiles) != img.Columns*img.Rows {
			t.Fatalf("%d tiles for %dx%d", len(img.Tiles), img.Columns, img.Rows)
		}
		for _, tile := range img.Tiles {
			for _, e := range tile.Extents {
				if e.Offset < 0 || e.Length < 0 || e.Offset+e.Length > int64(len(data)) {
					t.Fatalf("extent %+v outside %d bytes", e, len(data))
				}
			}
		}
		if img.Crop != nil && !img.Crop.In(imageRect(img)) {
			t.Fatalf("crop %v outside %dx%d", img.Crop, img.Width, img.Height)
		}
		_, _, _ = HEVCConfig(img.Config)
	})
}

func imageRect(img *Image) (r image.Rectangle) { return image.Rect(0, 0, img.Width, img.Height) }
