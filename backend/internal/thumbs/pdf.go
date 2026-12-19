// @file pdf.go
// @description Renders the first page of a PDF with PDFium compiled to WebAssembly (go-pdfium on wazero), no CGO and no external tools.
// Used by: thumbs.go.
//
// One PDFium instance is started on the first PDF and kept for the next ones (starting one compiles the module, which
// takes a moment); the thumbnail job runs one at a time, and a mutex keeps it that way here too. An instance that
// failed is dropped, so a hostile file cannot leave a broken renderer behind. The text extraction job (internal/extract)
// reads PDF text through the same instance (`text`), so the module is compiled once.
package thumbs

import (
	"context"
	"fmt"
	"image"
	"image/color"
	"image/draw"
	"os"
	"strings"
	"sync"
	"time"

	"github.com/klippa-app/go-pdfium"
	"github.com/klippa-app/go-pdfium/requests"
	"github.com/klippa-app/go-pdfium/webassembly"
)

// pdfStartTimeout bounds the wait for a PDFium instance.
const pdfStartTimeout = 30 * time.Second

type pdfRenderer struct {
	mu   sync.Mutex
	pool pdfium.Pool
	inst pdfium.Pdfium
}

// firstPage renders page 1 to fit size × size, on white (pages may be transparent).
func (r *pdfRenderer) firstPage(ctx context.Context, path string, size int) (image.Image, error) {
	r.mu.Lock()
	defer r.mu.Unlock()

	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil {
		return nil, err
	}

	inst, err := r.instance(ctx)
	if err != nil {
		return nil, err
	}
	doc, err := inst.OpenDocument(&requests.OpenDocument{FileReader: f, FileReaderSize: info.Size()})
	if err != nil {
		// Encrypted or not a PDF: nothing to retry.
		return nil, fmt.Errorf("%w: open PDF: %v", ErrUnsupported, err)
	}
	defer func() { _, _ = inst.FPDF_CloseDocument(&requests.FPDF_CloseDocument{Document: doc.Document}) }()

	rendered, err := inst.RenderPageInPixels(&requests.RenderPageInPixels{
		Page:   requests.Page{ByIndex: &requests.PageByIndex{Document: doc.Document, Index: 0}},
		Width:  size,
		Height: size,
	})
	if err != nil {
		r.reset()
		return nil, fmt.Errorf("render PDF page 1: %w", err)
	}
	defer rendered.Cleanup()

	// The rendered pixels live in WebAssembly memory until Cleanup: copy them out, onto white.
	src := rendered.Result.RenderedImage
	b := src.Bounds()
	page := image.NewNRGBA(image.Rect(0, 0, b.Dx(), b.Dy()))
	draw.Draw(page, page.Bounds(), image.NewUniform(color.White), image.Point{}, draw.Src)
	draw.Draw(page, page.Bounds(), src, b.Min, draw.Over)
	return page, nil
}

// text returns the text of the first maxPages pages of the PDF at path, pages separated by a blank line, and the
// document's page count. A file PDFium cannot open (encrypted, damaged) is ErrUnsupported.
func (r *pdfRenderer) text(ctx context.Context, path string, maxPages int) (string, int, error) {
	r.mu.Lock()
	defer r.mu.Unlock()

	f, err := os.Open(path)
	if err != nil {
		return "", 0, err
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil {
		return "", 0, err
	}
	inst, err := r.instance(ctx)
	if err != nil {
		return "", 0, err
	}
	doc, err := inst.OpenDocument(&requests.OpenDocument{FileReader: f, FileReaderSize: info.Size()})
	if err != nil {
		return "", 0, fmt.Errorf("%w: open PDF: %v", ErrUnsupported, err)
	}
	defer func() { _, _ = inst.FPDF_CloseDocument(&requests.FPDF_CloseDocument{Document: doc.Document}) }()

	count, err := inst.FPDF_GetPageCount(&requests.FPDF_GetPageCount{Document: doc.Document})
	if err != nil {
		r.reset()
		return "", 0, fmt.Errorf("count PDF pages: %w", err)
	}
	var out strings.Builder
	for i := 0; i < min(count.PageCount, maxPages); i++ {
		if err := ctx.Err(); err != nil {
			return "", 0, err
		}
		page, err := inst.GetPageText(&requests.GetPageText{Page: requests.Page{ByIndex: &requests.PageByIndex{Document: doc.Document, Index: i}}})
		if err != nil {
			r.reset()
			return "", 0, fmt.Errorf("read PDF page %d: %w", i+1, err)
		}
		if out.Len() > 0 {
			out.WriteString("\n\n")
		}
		out.WriteString(strings.TrimSpace(page.Text))
	}
	return out.String(), count.PageCount, nil
}

func (r *pdfRenderer) instance(ctx context.Context) (pdfium.Pdfium, error) {
	if r.inst != nil {
		return r.inst, nil
	}
	if r.pool == nil {
		pool, err := webassembly.Init(webassembly.Config{MinIdle: 0, MaxIdle: 1, MaxTotal: 1})
		if err != nil {
			return nil, fmt.Errorf("start PDFium: %w", err)
		}
		r.pool = pool
	}
	ctx, cancel := context.WithTimeout(ctx, pdfStartTimeout)
	defer cancel()
	inst, err := r.pool.GetInstanceWithContext(ctx)
	if err != nil {
		return nil, fmt.Errorf("get a PDFium instance: %w", err)
	}
	r.inst = inst
	return inst, nil
}

// reset drops the current instance; the next PDF gets a fresh one.
func (r *pdfRenderer) reset() {
	if r.inst != nil {
		_ = r.inst.Kill()
		r.inst = nil
	}
}

func (r *pdfRenderer) close() error {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.reset()
	if r.pool == nil {
		return nil
	}
	err := r.pool.Close()
	r.pool = nil
	return err
}
