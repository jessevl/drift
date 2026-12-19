// @file edit_test.go
// @description DecodeForEdit: an oriented JPEG comes back upright at full size (not reduced to the largest thumbnail), formats are classified for the editor, and non-images are refused.
package thumbs

import (
	"errors"
	"image"
	"testing"
)

func TestDecodeForEditKeepsEveryPixelUpright(t *testing.T) {
	wide := Sizes[0].Max + 200
	src := writeFile(t, "big.jpg", jpegWithOrientation(t, gradientImage(wide, 40), 6))
	img, err := DecodeForEdit(src, "image/jpeg", t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	if got := img.Bounds().Size(); got != image.Pt(40, wide) {
		t.Errorf("size %v, want 40x%d", got, wide)
	}
	if _, err := DecodeForEdit(src, "application/pdf", t.TempDir()); !errors.Is(err, ErrUnsupported) {
		t.Errorf("a PDF: %v, want ErrUnsupported", err)
	}
}

func TestEditorFormats(t *testing.T) {
	for mime, want := range map[string][2]bool{
		"image/jpeg": {true, true}, "image/gif": {true, true}, "image/heic": {false, true}, "image/avif": {false, true},
		"image/x-sony-arw": {false, true}, "image/svg+xml": {false, false}, "application/pdf": {false, false},
	} {
		if got := [2]bool{BrowserDecodable(mime), Decodable(mime)}; got != want {
			t.Errorf("%s: browser, decodable = %v, want %v", mime, got, want)
		}
	}
}
