// @file redo_test.go
// @description RedoForVersion: version 3 redoes the PNGs, WebPs and TIFFs tagged with a wide-gamut profile, and
// leaves the HEIFs and JPEGs version 2 already drew, the untagged files and the current version alone.
package thumbs

import "testing"

func TestRedoForVersionFollowsWhatEachVersionChanged(t *testing.T) {
	p3 := p3Profile()
	cases := []struct {
		name string
		mime string
		tv   int
		head []byte
		want bool
	}{
		{"P3 PNG from version 2", "image/png", 2, pngWith(t, iccpPayload(p3)), true},
		{"P3 WebP from version 0", "image/webp", 0, webpWith(t, p3), true},
		{"P3 TIFF from version 2", "image/tiff", 2, tiffWith(t, p3), true},
		{"untagged PNG", "image/png", 2, plainPNG(t), false},
		{"untagged TIFF", "image/tiff", 1, plainTIFF(t), false},
		{"P3 PNG already version 3", "image/png", 3, pngWith(t, iccpPayload(p3)), false},
		{"HEIC from version 2", "image/heic", 2, nil, false},
		{"HEIC from version 1", "image/heic", 1, nil, true},
		{"JPEG from version 2", "image/jpeg", 2, nil, false},
	}
	for _, c := range cases {
		redo, needsHead := RedoForVersion(c.mime, c.tv, nil)
		if needsHead {
			redo, _ = RedoForVersion(c.mime, c.tv, c.head)
		}
		if redo != c.want {
			t.Errorf("%s: redo %v, want %v", c.name, redo, c.want)
		}
	}
}
