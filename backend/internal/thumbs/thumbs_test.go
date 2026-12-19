// @file thumbs_test.go
// @description Tests the Go thumbnail pipeline on real files: every decoded format, EXIF orientation, the variant sizes and ThumbHash, PDFs through PDFium, size limits, unsupported types and cleanup.
package thumbs

import (
	"bytes"
	"context"
	"encoding/binary"
	"errors"
	"hash/crc32"
	"image"
	"image/color"
	"image/gif"
	"image/jpeg"
	"image/png"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"testing"

	"github.com/gen2brain/avif"
	"github.com/gen2brain/webp"
	"golang.org/x/image/bmp"
)

func gradientImage(w, h int) *image.NRGBA {
	img := image.NewNRGBA(image.Rect(0, 0, w, h))
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			img.SetNRGBA(x, y, color.NRGBA{R: uint8(x * 255 / w), G: uint8(y * 255 / h), B: 120, A: 255})
		}
	}
	return img
}

func writeFile(t *testing.T, name string, data []byte) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), name)
	if err := os.WriteFile(path, data, 0o644); err != nil {
		t.Fatal(err)
	}
	return path
}

func encoded(t *testing.T, img image.Image, enc func(*bytes.Buffer, image.Image) error) []byte {
	t.Helper()
	var buf bytes.Buffer
	if err := enc(&buf, img); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

// variantSize decodes a produced WebP and returns its size.
func variantSize(t *testing.T, path string) image.Point {
	t.Helper()
	f, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	img, err := webp.Decode(f)
	if err != nil {
		t.Fatalf("variant %s is not a WebP: %v", filepath.Base(path), err)
	}
	return img.Bounds().Size()
}

func generate(t *testing.T, g *Generator, src, mime string) *Result {
	t.Helper()
	res, err := g.Generate(context.Background(), src, mime, t.TempDir())
	if err != nil {
		t.Fatalf("generate %s: %v", mime, err)
	}
	t.Cleanup(func() { os.RemoveAll(res.WorkingDir) })
	return res
}

func TestKindOf(t *testing.T) {
	for mime, want := range map[string]Kind{
		"image/jpeg": KindImage, "IMAGE/PNG; charset=binary": KindImage, "image/heic": KindImage, "image/avif": KindImage,
		"image/webp": KindImage, "image/gif": KindImage, "image/bmp": KindImage, "image/tiff": KindImage,
		"application/pdf": KindPDF,
		"image/svg+xml":   KindNone, "image/x-icon": KindNone, "video/mp4": KindNone, "video/quicktime": KindNone, "text/plain": KindNone, "": KindNone,
	} {
		if got := KindOf(mime); got != want {
			t.Errorf("KindOf(%q) = %d, want %d", mime, got, want)
		}
	}
}

func TestVariantsAreWebPAtEachSizeWithAThumbHash(t *testing.T) {
	g := NewGenerator()
	src := writeFile(t, "wide.png", encoded(t, gradientImage(3000, 1000), func(b *bytes.Buffer, i image.Image) error { return png.Encode(b, i) }))
	res := generate(t, g, src, "image/png")

	want := map[string]image.Point{"l": {1600, 533}, "m": {768, 256}, "s": {256, 85}}
	for name, size := range want {
		if got := variantSize(t, res.Variants[name]); got != size {
			t.Errorf("variant %s is %v, want %v", name, got, size)
		}
	}
	if len(res.ThumbHash) < 5 {
		t.Errorf("thumbhash = %x", res.ThumbHash)
	}
}

func TestSmallImagesAreNotEnlarged(t *testing.T) {
	g := NewGenerator()
	src := writeFile(t, "tiny.png", encoded(t, gradientImage(40, 30), func(b *bytes.Buffer, i image.Image) error { return png.Encode(b, i) }))
	res := generate(t, g, src, "image/png")
	for _, name := range []string{"l", "m", "s"} {
		if got := variantSize(t, res.Variants[name]); got != (image.Point{40, 30}) {
			t.Errorf("variant %s is %v", name, got)
		}
	}
}

func TestEveryImageFormatDecodes(t *testing.T) {
	g := NewGenerator()
	img := gradientImage(120, 80)
	files := map[string][]byte{
		"image/jpeg": encoded(t, img, func(b *bytes.Buffer, i image.Image) error { return jpeg.Encode(b, i, nil) }),
		"image/png":  encoded(t, img, func(b *bytes.Buffer, i image.Image) error { return png.Encode(b, i) }),
		"image/gif":  encoded(t, img, func(b *bytes.Buffer, i image.Image) error { return gif.Encode(b, i, nil) }),
		"image/bmp":  encoded(t, img, func(b *bytes.Buffer, i image.Image) error { return bmp.Encode(b, i) }),
		"image/webp": encoded(t, img, func(b *bytes.Buffer, i image.Image) error { return webp.Encode(b, i) }),
		"image/avif": encoded(t, img, func(b *bytes.Buffer, i image.Image) error { return avif.Encode(b, i) }),
	}
	for mime, data := range files {
		t.Run(mime, func(t *testing.T) {
			res := generate(t, g, writeFile(t, "img", data), mime)
			if got := variantSize(t, res.Variants["s"]); got != (image.Point{120, 80}) {
				t.Errorf("variant s is %v", got)
			}
		})
	}
}

// TestHEICDecodes uses the sample shipped with the decoder module, so no third-party image is copied into the repo.
func TestHEICDecodes(t *testing.T) {
	out, err := exec.Command("go", "list", "-m", "-f", "{{.Dir}}", "github.com/gen2brain/heic").Output()
	if err != nil {
		t.Skipf("cannot locate the heic module: %v", err)
	}
	src := filepath.Join(strings.TrimSpace(string(out)), "testdata", "test.heic")
	if _, err := os.Stat(src); err != nil {
		t.Skipf("no sample: %v", err)
	}
	res := generate(t, NewGenerator(), src, "image/heic")
	if size := variantSize(t, res.Variants["s"]); size.X == 0 || size.Y == 0 || (size.X != 256 && size.Y != 256) {
		t.Errorf("variant s is %v", size)
	}
}

// jpegWithOrientation inserts an EXIF APP1 segment carrying the orientation right after the JPEG's SOI marker.
func jpegWithOrientation(t *testing.T, img image.Image, orientation uint16) []byte {
	t.Helper()
	plain := encoded(t, img, func(b *bytes.Buffer, i image.Image) error { return jpeg.Encode(b, i, &jpeg.Options{Quality: 95}) })
	var tiff bytes.Buffer
	tiff.WriteString("MM\x00\x2a")
	_ = binary.Write(&tiff, binary.BigEndian, uint32(8))
	_ = binary.Write(&tiff, binary.BigEndian, uint16(1))                // one IFD entry
	_ = binary.Write(&tiff, binary.BigEndian, []uint16{0x0112, 3})      // Orientation, SHORT
	_ = binary.Write(&tiff, binary.BigEndian, uint32(1))                // count
	_ = binary.Write(&tiff, binary.BigEndian, []uint16{orientation, 0}) // value, padded
	_ = binary.Write(&tiff, binary.BigEndian, uint32(0))                // no next IFD
	payload := append([]byte("Exif\x00\x00"), tiff.Bytes()...)
	segment := []byte{0xFF, 0xE1, 0, 0}
	binary.BigEndian.PutUint16(segment[2:], uint16(len(payload)+2))
	out := append([]byte{}, plain[:2]...)
	out = append(out, segment...)
	out = append(out, payload...)
	return append(out, plain[2:]...)
}

func TestJPEGOrientationIsApplied(t *testing.T) {
	g := NewGenerator()
	// A landscape picture with a red left edge, stored as "rotate 90° clockwise to view".
	img := gradientImage(80, 40)
	for y := 0; y < 40; y++ {
		for x := 0; x < 10; x++ {
			img.SetNRGBA(x, y, color.NRGBA{R: 255, A: 255})
		}
	}
	for orientation, want := range map[uint16]image.Point{1: {80, 40}, 3: {80, 40}, 6: {40, 80}, 8: {40, 80}} {
		t.Run(strconv.Itoa(int(orientation)), func(t *testing.T) {
			res := generate(t, g, writeFile(t, "p.jpg", jpegWithOrientation(t, img, orientation)), "image/jpeg")
			if got := variantSize(t, res.Variants["l"]); got != want {
				t.Errorf("upright size %v, want %v", got, want)
			}
			// meta.width/height come from the result: the justified Photos layout needs them after orientation
			// (a portrait phone photo is taller than wide).
			if res.Width != want.X || res.Height != want.Y {
				t.Errorf("recorded size %dx%d, want %dx%d", res.Width, res.Height, want.X, want.Y)
			}
		})
	}
	// Orientation 6: the red left edge ends up at the top.
	f, _ := os.Open(generate(t, g, writeFile(t, "six.jpg", jpegWithOrientation(t, img, 6)), "image/jpeg").Variants["l"])
	defer f.Close()
	upright, err := webp.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	if r, gg, _, _ := upright.At(20, 2).RGBA(); r>>8 < 200 || gg>>8 > 80 {
		t.Errorf("top of the upright image is not red: r=%d g=%d", r>>8, gg>>8)
	}
}

func TestOrient(t *testing.T) {
	src := image.NewNRGBA(image.Rect(0, 0, 3, 2)) // pixel (x,y) has R = 10*x + y
	for y := 0; y < 2; y++ {
		for x := 0; x < 3; x++ {
			src.SetNRGBA(x, y, color.NRGBA{R: uint8(10*x + y), A: 255})
		}
	}
	at := func(img image.Image, x, y int) uint8 { return img.(*image.NRGBA).NRGBAAt(x, y).R }
	// Where the original top-left (R=0) and top-right (R=20) pixels go.
	for o, want := range map[int][4]int{
		2: {2, 0, 0, 0}, 3: {2, 1, 0, 1}, 4: {0, 1, 2, 1}, 5: {0, 0, 0, 2},
		6: {1, 0, 1, 2}, 7: {1, 2, 1, 0}, 8: {0, 2, 0, 0},
	} {
		out := orient(src, o)
		if at(out, want[0], want[1]) != 0 || at(out, want[2], want[3]) != 20 {
			t.Errorf("orientation %d misplaces the corners", o)
		}
	}
}

func TestHugeImagesAreSkippedFromTheirHeader(t *testing.T) {
	// A PNG header that claims 20000 × 20000 pixels, with no image data behind it: only the header is read.
	var buf bytes.Buffer
	buf.WriteString("\x89PNG\r\n\x1a\n")
	ihdr := make([]byte, 13)
	binary.BigEndian.PutUint32(ihdr[0:], 20000)
	binary.BigEndian.PutUint32(ihdr[4:], 20000)
	ihdr[8], ihdr[9] = 8, 6
	_ = binary.Write(&buf, binary.BigEndian, uint32(13))
	chunk := append([]byte("IHDR"), ihdr...)
	buf.Write(chunk)
	_ = binary.Write(&buf, binary.BigEndian, crc32.ChecksumIEEE(chunk))
	_, err := NewGenerator().Generate(context.Background(), writeFile(t, "bomb.png", buf.Bytes()), "image/png", t.TempDir())
	if !errors.Is(err, ErrUnsupported) {
		t.Fatalf("err = %v, want ErrUnsupported", err)
	}
}

// onePagePDF is a valid PDF of a 200 × 100 pt page whose left half is red.
func onePagePDF() []byte {
	content := "1 0 0 rg 0 0 100 100 re f"
	objects := []string{
		"<</Type/Catalog/Pages 2 0 R>>",
		"<</Type/Pages/Kids[3 0 R]/Count 1>>",
		"<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 100]/Contents 4 0 R>>",
		"<</Length " + strconv.Itoa(len(content)) + ">>stream\n" + content + "\nendstream",
	}
	var b strings.Builder
	b.WriteString("%PDF-1.4\n")
	offsets := make([]int, len(objects))
	for i, obj := range objects {
		offsets[i] = b.Len()
		b.WriteString(strconv.Itoa(i+1) + " 0 obj\n" + obj + "\nendobj\n")
	}
	xref := b.Len()
	b.WriteString("xref\n0 " + strconv.Itoa(len(objects)+1) + "\n0000000000 65535 f \n")
	for _, off := range offsets {
		b.WriteString(padOffset(off) + " 00000 n \n")
	}
	b.WriteString("trailer<</Size " + strconv.Itoa(len(objects)+1) + "/Root 1 0 R>>\nstartxref\n" + strconv.Itoa(xref) + "\n%%EOF\n")
	return []byte(b.String())
}

func padOffset(n int) string {
	s := strconv.Itoa(n)
	return strings.Repeat("0", 10-len(s)) + s
}

func TestPDFsRenderTheirFirstPage(t *testing.T) {
	g := NewGenerator()
	defer g.Close()
	res := generate(t, g, writeFile(t, "doc.pdf", onePagePDF()), "application/pdf")
	if got := variantSize(t, res.Variants["l"]); got != (image.Point{1600, 800}) {
		t.Fatalf("variant l is %v, want 1600×800", got)
	}
	f, _ := os.Open(res.Variants["m"])
	defer f.Close()
	page, err := webp.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	left, right := page.At(100, 200), page.At(700, 200)
	if r, g, _, _ := left.RGBA(); r>>8 < 200 || g>>8 > 80 {
		t.Errorf("left half is not red: %v", left)
	}
	// The WebP decoder hands back video-range YCbCr (white is Y=235), which Go reads as full range: allow for it.
	if r, g, b, _ := right.RGBA(); r>>8 < 225 || g>>8 < 225 || b>>8 < 225 {
		t.Errorf("right half is not white: %v", right)
	}

	// The renderer is kept for the next PDF.
	generate(t, g, writeFile(t, "again.pdf", onePagePDF()), "application/pdf")
}

func TestBrokenPDFsGetNoThumbnail(t *testing.T) {
	g := NewGenerator()
	defer g.Close()
	_, err := g.Generate(context.Background(), writeFile(t, "bad.pdf", []byte("%PDF-1.4 nonsense")), "application/pdf", t.TempDir())
	if !errors.Is(err, ErrUnsupported) {
		t.Fatalf("err = %v, want ErrUnsupported", err)
	}
	// A good PDF still renders afterwards.
	generate(t, g, writeFile(t, "doc.pdf", onePagePDF()), "application/pdf")
}

func TestUnsupportedAndBrokenFiles(t *testing.T) {
	g := NewGenerator()
	for _, mime := range []string{"video/mp4", "image/svg+xml", "text/plain"} {
		if _, err := g.Generate(context.Background(), writeFile(t, "x", []byte("data")), mime, t.TempDir()); !errors.Is(err, ErrUnsupported) {
			t.Errorf("%s: err = %v, want ErrUnsupported", mime, err)
		}
	}

	tmp := t.TempDir()
	_, err := g.Generate(context.Background(), writeFile(t, "bad.png", []byte("not a png at all")), "image/png", tmp)
	if err == nil || errors.Is(err, ErrUnsupported) {
		t.Fatalf("a corrupt image should fail (and be retried by the job): %v", err)
	}
	if entries, _ := os.ReadDir(tmp); len(entries) != 0 {
		t.Errorf("working files left behind: %v", entries)
	}
}
