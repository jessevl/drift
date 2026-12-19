// @file thumbs.go
// @description Thumbnail pipeline: WebP variants (256, 768, 1600 px) and a ThumbHash for images and PDFs, in Go.
// Used by: the `thumbnail` job (job.go).
//
// Office documents, 3MF models and the other container formats get the image they embed (embedded.go), not a render.
//
// No external tools and no CGO: images decode with the standard library, golang.org/x/image and WebAssembly decoders
// for HEIC and AVIF; PDFs render with PDFium compiled to WebAssembly (pdf.go); WebP is encoded by libwebp in
// WebAssembly. All of them run on wazero. Videos get no thumbnail: they are never transcoded, the browser plays them
// itself (or offers a download when it cannot), so the server keeps no decoder for them.
package thumbs

import (
	"context"
	"errors"
	"fmt"
	"image"
	"os"
	"path/filepath"
	"runtime"
	"runtime/debug"
	"strings"
	"sync"

	"github.com/gen2brain/webp"
)

// Sizes maps a variant name to the longest side in pixels, largest first: each variant is scaled from the previous one.
var Sizes = []struct {
	Name string
	Max  int
}{{"l", 1600}, {"m", 768}, {"s", 256}}

// MaxPixels bounds the images the pipeline decodes (width × height); a decoded image takes 4 bytes per pixel.
const MaxPixels = 120_000_000

// PipelineVersion is recorded with the thumbnails (`meta.tv`). Raising it makes media-reprocess redo the thumbnails
// of the files the change affects (RedoForVersion). 2: the HEIF decoder, colour management and HDR tone mapping.
// 3: the ICC profiles of PNG, WebP and TIFF.
const PipelineVersion = 3

// webpQuality is the lossy WebP quality of every variant.
const webpQuality = 80

// ErrUnsupported means the file gets no thumbnail (its type, or a file the pipeline will not decode); the job
// completes without output.
var ErrUnsupported = errors.New("thumbs: no thumbnails for this file")

// Kind is the way a type is turned into an image.
type Kind int

const (
	KindNone Kind = iota
	KindImage
	KindPDF
	// KindOfficeThumb is the preview image inside an Office or OpenDocument file; KindThreeMFThumb the thumbnail of a 3MF model.
	KindOfficeThumb
	KindThreeMFThumb
	// KindRaw is a camera raw: the JPEG preview inside it is the picture.
	KindRaw
	// KindEpubCover is the cover of an EPUB; KindAudioCover the picture in an audio file's tags.
	KindEpubCover
	KindAudioCover
)

// imageTypes are the image MIME types a decoder is registered for (decode.go).
var imageTypes = map[string]bool{
	"image/jpeg": true, "image/png": true, "image/gif": true, "image/webp": true, "image/bmp": true, "image/tiff": true,
	"image/heic": true, "image/heif": true, "image/avif": true,
}

// officeTypes are the OpenDocument types (the OOXML ones share the `openxmlformats-officedocument` prefix).
var officeTypes = map[string]bool{
	"application/vnd.oasis.opendocument.text": true, "application/vnd.oasis.opendocument.spreadsheet": true, "application/vnd.oasis.opendocument.presentation": true,
}

// rawTypes are the camera raw formats whose embedded preview is used (see raw.go).
var rawTypes = map[string]bool{
	"image/x-canon-cr2": true, "image/x-canon-cr3": true, "image/x-nikon-nef": true, "image/x-sony-arw": true, "image/x-adobe-dng": true,
	"image/x-olympus-orf": true, "image/x-panasonic-rw2": true, "image/x-fuji-raf": true, "image/x-pentax-pef": true, "image/x-samsung-srw": true,
}

// KindOf classifies a MIME type. SVG is excluded (browsers show it directly), and so is video (see the file comment).
func KindOf(mime string) Kind {
	mime = strings.ToLower(strings.TrimSpace(strings.SplitN(mime, ";", 2)[0]))
	switch {
	case imageTypes[mime]:
		return KindImage
	case mime == "application/pdf":
		return KindPDF
	case officeTypes[mime] || strings.Contains(mime, "openxmlformats-officedocument"):
		return KindOfficeThumb
	case mime == "application/vnd.ms-package.3dmanufacturing-3dmodel+xml":
		return KindThreeMFThumb
	case rawTypes[mime]:
		return KindRaw
	case mime == "application/epub+zip":
		return KindEpubCover
	case strings.HasPrefix(mime, "audio/"):
		return KindAudioCover
	}
	return KindNone
}

// Result holds the files a generation produced.
type Result struct {
	Variants  map[string]string // variant name -> WebP file path
	ThumbHash []byte
	// Width and Height are the pixel size of the upright image (a PDF: of its first page at the largest variant).
	Width, Height int
	WorkingDir    string // contains the files; the caller removes it
}

// Generator produces variants. It holds the PDF renderer, which starts on the first PDF; Close releases it.
type Generator struct {
	pdf pdfRenderer
}

// NewGenerator returns a generator.
func NewGenerator() *Generator { return &Generator{} }

// PDFText returns the text of the first maxPages pages of a PDF file and its page count, using the renderer's PDFium
// instance. Files PDFium cannot open give ErrUnsupported.
func (g *Generator) PDFText(ctx context.Context, path string, maxPages int) (string, int, error) {
	return g.pdf.text(ctx, path, maxPages)
}

// Close releases the PDF renderer, if one was started.
func (g *Generator) Close() error { return g.pdf.close() }

// Generate renders thumbnails of the file at src into a new directory under tmpDir.
func (g *Generator) Generate(ctx context.Context, src, mime, tmpDir string) (*Result, error) {
	var (
		img image.Image
		err error
	)
	switch KindOf(mime) {
	case KindImage:
		img, err = decodeImage(src, mime)
	case KindPDF:
		img, err = g.pdf.firstPage(ctx, src, Sizes[0].Max)
	case KindOfficeThumb:
		img, err = decodeEmbedded(KindOfficeThumb, src, tmpDir)
	case KindThreeMFThumb:
		img, err = decodeEmbedded(KindThreeMFThumb, src, tmpDir)
	case KindRaw, KindEpubCover, KindAudioCover:
		img, err = decodeEmbedded(KindOf(mime), src, tmpDir)
	default:
		return nil, ErrUnsupported
	}
	if err != nil {
		return nil, err
	}

	img, full := unwrapReduced(img)
	dir, err := os.MkdirTemp(tmpDir, "thumbs-*")
	if err != nil {
		return nil, err
	}
	res := &Result{Variants: map[string]string{}, WorkingDir: dir, Width: full.X, Height: full.Y}
	fail := func(err error) (*Result, error) {
		os.RemoveAll(dir)
		return nil, err
	}

	// Each variant is scaled from the previous one (cheap), then the WebP encodes run side by side: they are independent
	// WebAssembly instances, and together they were the bulk of the time for a large photo.
	scaled := make([]image.Image, len(Sizes))
	for i, size := range Sizes {
		if err := ctx.Err(); err != nil {
			return fail(err)
		}
		img = fit(img, size.Max)
		scaled[i] = img
	}
	errs := make([]error, len(Sizes))
	var wg sync.WaitGroup
	// Each WebAssembly encoder instance holds its own linear memory, sized to the image it encodes: the number running at
	// once bounds the peak (memory-first: one at a time on a one-core box, two where there are cores to use).
	slots := make(chan struct{}, encodeSlots())
	for i, size := range Sizes {
		out := filepath.Join(dir, size.Name+".webp")
		res.Variants[size.Name] = out
		wg.Add(1)
		go func() {
			defer wg.Done()
			slots <- struct{}{}
			defer func() { <-slots }()
			if err := writeWebP(out, scaled[i]); err != nil {
				errs[i] = fmt.Errorf("variant %s: %w", size.Name, err)
			}
		}()
	}
	wg.Wait()
	if err := errors.Join(errs...); err != nil {
		return fail(err)
	}
	if res.ThumbHash, err = EncodeThumbHash(fit(img, maxThumbHashDim)); err != nil {
		return fail(err)
	}
	return res, nil
}

// encodeSlots is how many WebP encodes of one photo may run side by side. Under the soft memory limit's default (and any
// limit below 1 GiB) they run one at a time: measured, that costs no visible time (an encode is a small part of the work)
// and takes about 30 MB off the peak of a 12 MP HEIC.
func encodeSlots() int {
	if debug.SetMemoryLimit(-1) < 1<<30 {
		return 1
	}
	return max(1, min(2, runtime.GOMAXPROCS(0)/2))
}

// fit scales img down to fit limit × limit, keeping its aspect ratio; it never enlarges. A large JPEG is box-reduced
// first, and the Catmull-Rom pass (resize.go) streams, so no full-size intermediate picture is made.
func fit(img image.Image, limit int) image.Image {
	b := img.Bounds()
	w, h := b.Dx(), b.Dy()
	if w <= limit && h <= limit {
		return img
	}
	// Rounded, not truncated: each variant scales from the previous one, so truncation would compound.
	tw, th := limit, (h*limit+w/2)/w
	if h > w {
		tw, th = (w*limit+h/2)/h, limit
	}
	tw, th = max(tw, 1), max(th, 1)
	// A large JPEG is reduced over its YCbCr planes first (reduce.go): converting every pixel to RGB is the slow part.
	if ycc, ok := img.(*image.YCbCr); ok {
		if k := min(w/tw, h/th); k >= 2 {
			img = boxReduceYCbCr(ycc, k)
			w, h = img.Bounds().Dx(), img.Bounds().Dy()
		}
	}
	return resize(img, tw, th)
}

func writeWebP(path string, img image.Image) error {
	f, err := os.Create(path)
	if err != nil {
		return err
	}
	if err := webp.Encode(f, img, webp.Options{Quality: webpQuality}); err != nil {
		f.Close()
		return err
	}
	return f.Close()
}
