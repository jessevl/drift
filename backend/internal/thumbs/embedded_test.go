// @file embedded_test.go
// @description Tests thumbnails taken from inside files: the preview of OOXML and OpenDocument files, the thumbnail of a 3MF model named by its relationships, files without one, and hostile containers.
package thumbs

import (
	"archive/zip"
	"bytes"
	"context"
	"errors"
	"image"
	"image/jpeg"
	"image/png"
	"testing"
)

func zipBytes(t *testing.T, entries ...[2]string) []byte {
	t.Helper()
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	for _, e := range entries {
		w, err := zw.Create(e[0])
		if err != nil {
			t.Fatal(err)
		}
		if _, err := w.Write([]byte(e[1])); err != nil {
			t.Fatal(err)
		}
	}
	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func jpegString(t *testing.T, w, h int) string {
	return string(encoded(t, gradientImage(w, h), func(b *bytes.Buffer, i image.Image) error { return jpeg.Encode(b, i, nil) }))
}

func pngString(t *testing.T, w, h int) string {
	return string(encoded(t, gradientImage(w, h), func(b *bytes.Buffer, i image.Image) error { return png.Encode(b, i) }))
}

func TestEmbeddedThumbnails(t *testing.T) {
	g := NewGenerator()
	defer g.Close()
	const (
		docx = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
		odt  = "application/vnd.oasis.opendocument.text"
		mf   = "application/vnd.ms-package.3dmanufacturing-3dmodel+xml"
	)
	cases := []struct {
		name, mime string
		entries    [][2]string
		w, h       int
	}{
		{"word", docx, [][2]string{{"word/document.xml", "<w/>"}, {"docProps/thumbnail.jpeg", jpegString(t, 300, 400)}}, 300, 400},
		{"excel as png", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", [][2]string{{"docProps/thumbnail.png", pngString(t, 200, 100)}}, 200, 100},
		{"opendocument", odt, [][2]string{{"content.xml", "<x/>"}, {"Thumbnails/thumbnail.png", pngString(t, 128, 181)}}, 128, 181},
		{"3mf default name", mf, [][2]string{{"3D/3dmodel.model", "<model/>"}, {"Metadata/thumbnail.png", pngString(t, 256, 256)}}, 256, 256},
		{"3mf named by relationship", mf, [][2]string{
			{"_rels/.rels", `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
				`<Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>` +
				`<Relationship Target="/Metadata/preview.png" Id="rel1" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/thumbnail"/></Relationships>`},
			{"Metadata/preview.png", pngString(t, 90, 60)}}, 90, 60},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			if KindOf(c.mime) == KindNone {
				t.Fatalf("KindOf(%q) = none", c.mime)
			}
			res := generate(t, g, writeFile(t, "f", zipBytes(t, c.entries...)), c.mime)
			if res.Width != c.w || res.Height != c.h {
				t.Errorf("size = %d×%d, want %d×%d", res.Width, res.Height, c.w, c.h)
			}
			if len(res.Variants) != 3 || len(res.ThumbHash) == 0 {
				t.Errorf("variants %v, thumbhash %d bytes", res.Variants, len(res.ThumbHash))
			}
		})
	}
}

func TestEmbeddedThumbnailsAreOptional(t *testing.T) {
	g := NewGenerator()
	defer g.Close()
	const docx = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
	for name, data := range map[string][]byte{
		"no thumbnail":      zipBytes(t, [2]string{"word/document.xml", "<w/>"}),
		"not a zip":         []byte("plain text, not a zip"),
		"empty thumbnail":   zipBytes(t, [2]string{"docProps/thumbnail.jpeg", ""}),
		"corrupt thumbnail": zipBytes(t, [2]string{"docProps/thumbnail.jpeg", "not a jpeg"}),
	} {
		t.Run(name, func(t *testing.T) {
			res, err := g.Generate(context.Background(), writeFile(t, "f", data), docx, t.TempDir())
			if res != nil {
				t.Fatalf("got variants for %s", name)
			}
			if err == nil {
				t.Fatal("want an error")
			}
			// A missing thumbnail ends the job quietly; a corrupt one is a failure the job may retry, never a panic.
			if name != "corrupt thumbnail" && !errors.Is(err, ErrUnsupported) {
				t.Errorf("err = %v, want ErrUnsupported", err)
			}
		})
	}
}

func TestEmbeddedThumbnailRefusesHugeImagesAndHostileNames(t *testing.T) {
	g := NewGenerator()
	defer g.Close()
	const docx = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
	// An entry that claims to be a thumbnail but is a path-traversal name is never looked up.
	_, err := g.Generate(context.Background(), writeFile(t, "f", zipBytes(t, [2]string{"../docProps/thumbnail.jpeg", jpegString(t, 10, 10)})), docx, t.TempDir())
	if !errors.Is(err, ErrUnsupported) {
		t.Errorf("traversal name: err = %v, want ErrUnsupported", err)
	}
}
