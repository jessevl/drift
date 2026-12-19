// @file covers_test.go
// @description Tests covers taken from inside books and music: an EPUB cover named three ways (cover-image property, cover meta, an image called cover), a hostile cover path, and the picture in the ID3 tags of an MP3.
package thumbs

import (
	"bytes"
	"encoding/binary"
	"testing"
)

const epubMime = "application/epub+zip"

func epubWith(t *testing.T, manifest, meta string, extra ...[2]string) []byte {
	entries := [][2]string{
		{"mimetype", "application/epub+zip"},
		{"META-INF/container.xml", `<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf"/></rootfiles></container>`},
		{"OEBPS/content.opf", `<package xmlns="http://www.idpf.org/2007/opf"><metadata>` + meta + `</metadata><manifest>` + manifest + `</manifest></package>`},
	}
	return zipBytes(t, append(entries, extra...)...)
}

func TestEpubCover(t *testing.T) {
	g := NewGenerator()
	defer g.Close()
	cover := pngString(t, 300, 450)
	cases := map[string][2]string{
		"cover-image property": {`<item id="c" href="img/front.png" media-type="image/png" properties="cover-image"/><item id="x" href="img/other.png" media-type="image/png"/>`, ""},
		"cover meta":           {`<item id="front" href="img/front.png" media-type="image/png"/><item id="x" href="img/other.png" media-type="image/png"/>`, `<meta name="cover" content="front"/>`},
		"image named cover":    {`<item id="x" href="img/other.png" media-type="image/png"/><item id="i" href="img/front.png" media-type="image/png"/>`, ""},
	}
	for name, c := range cases {
		manifest := c[0]
		if name == "image named cover" {
			manifest = `<item id="x" href="img/other.png" media-type="image/png"/><item id="cover1" href="img/front.png" media-type="image/png"/>`
		}
		data := epubWith(t, manifest, c[1], [2]string{"OEBPS/img/front.png", cover}, [2]string{"OEBPS/img/other.png", pngString(t, 50, 50)})
		res := generate(t, g, writeFile(t, "b.epub", data), epubMime)
		if res.Width != 300 || res.Height != 450 {
			t.Errorf("%s: %d×%d, want 300×450", name, res.Width, res.Height)
		}
	}
	// No cover, a missing file and a path that leaves the package all end quietly.
	for name, data := range map[string][]byte{
		"none":      epubWith(t, `<item id="x" href="a.xhtml" media-type="application/xhtml+xml"/>`, ""),
		"missing":   epubWith(t, `<item id="c" href="gone.png" media-type="image/png" properties="cover-image"/>`, ""),
		"traversal": epubWith(t, `<item id="c" href="../../x.png" media-type="image/png" properties="cover-image"/>`, "", [2]string{"x.png", cover}),
	} {
		if _, err := g.Generate(t.Context(), writeFile(t, "b.epub", data), epubMime, t.TempDir()); err != ErrUnsupported {
			t.Errorf("%s: err = %v, want ErrUnsupported", name, err)
		}
	}
}

// id3 builds an MP3 head with ID3v2.3 tags: a title and, when cover is not empty, an attached picture.
func id3(title, cover string) []byte {
	frame := func(id string, body []byte) []byte {
		out := append([]byte(id), 0, 0, 0, 0, 0, 0)
		binary.BigEndian.PutUint32(out[4:], uint32(len(body)))
		return append(out, body...)
	}
	frames := frame("TIT2", append([]byte{0}, title...))
	frames = append(frames, frame("TPE1", append([]byte{0}, "Some Artist"...))...)
	if cover != "" {
		body := append([]byte{0}, "image/png\x00"...)
		body = append(body, 3, 0)
		frames = append(frames, frame("APIC", append(body, cover...))...)
	}
	size := len(frames)
	head := []byte{'I', 'D', '3', 3, 0, 0, byte(size >> 21 & 0x7f), byte(size >> 14 & 0x7f), byte(size >> 7 & 0x7f), byte(size & 0x7f)}
	return append(append(head, frames...), bytes.Repeat([]byte{0xFF, 0xFB, 0x90, 0x00}, 64)...)
}

func TestAudioCover(t *testing.T) {
	g := NewGenerator()
	defer g.Close()
	res := generate(t, g, writeFile(t, "a.mp3", id3("Song", pngString(t, 400, 400))), "audio/mpeg")
	if res.Width != 400 || res.Height != 400 {
		t.Errorf("cover = %d×%d", res.Width, res.Height)
	}
	if _, err := g.Generate(t.Context(), writeFile(t, "b.mp3", id3("No cover", "")), "audio/mpeg", t.TempDir()); err != ErrUnsupported {
		t.Errorf("no picture: err = %v, want ErrUnsupported", err)
	}
	if _, err := g.Generate(t.Context(), writeFile(t, "c.mp3", []byte("not audio at all")), "audio/mpeg", t.TempDir()); err != ErrUnsupported {
		t.Errorf("not audio: err = %v, want ErrUnsupported", err)
	}
}
