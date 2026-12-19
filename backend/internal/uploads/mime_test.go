// @file mime_test.go
// @description Tests that the extension names the content type of formats the sniffer cannot tell apart (zip containers, camera raws, 3D models, audio).
// Used by: go test.
package uploads

import "testing"

func TestMimeForExtensions(t *testing.T) {
	zipHead := "application/zip"
	octet := "application/octet-stream"
	cases := []struct{ name, sniffed, want string }{
		{"clip.MOV", octet, "video/quicktime"},
		{"part.3mf", zipHead, "application/vnd.ms-package.3dmanufacturing-3dmodel+xml"},
		{"part.stl", "text/plain; charset=utf-8", "model/stl"},
		{"part.stl", octet, "model/stl"},
		{"book.epub", zipHead, "application/epub+zip"},
		{"slides.odp", zipHead, "application/vnd.oasis.opendocument.presentation"},
		{"letter.odt", zipHead, "application/vnd.oasis.opendocument.text"},
		{"sheet.ods", zipHead, "application/vnd.oasis.opendocument.spreadsheet"},
		{"deck.pptx", zipHead, "application/vnd.openxmlformats-officedocument.presentationml.presentation"},
		{"IMG_1.CR2", octet, "image/x-canon-cr2"},
		{"IMG_1.CR3", octet, "image/x-canon-cr3"},
		{"a.nef", octet, "image/x-nikon-nef"},
		{"a.arw", octet, "image/x-sony-arw"},
		{"a.dng", octet, "image/x-adobe-dng"},
		{"a.orf", octet, "image/x-olympus-orf"},
		{"a.rw2", octet, "image/x-panasonic-rw2"},
		{"a.raf", octet, "image/x-fuji-raf"},
		{"a.pef", octet, "image/x-pentax-pef"},
		{"a.srw", octet, "image/x-samsung-srw"},
		{"song.flac", octet, "audio/flac"},
		{"song.opus", octet, "audio/opus"},
		{"photo.jpg", "image/jpeg", "image/jpeg"},
	}
	for _, c := range cases {
		if got := mimeFor(c.sniffed, c.name); got != c.want {
			t.Errorf("mimeFor(%q, %q) = %q, want %q", c.sniffed, c.name, got, c.want)
		}
	}
}
