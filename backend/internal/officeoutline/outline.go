// @file outline.go
// @description A faithful outline of Office files that no browser library shows well: the slides of a PowerPoint (pptx) or OpenDocument presentation (odp) as titles, text, notes and image entries, and an OpenDocument text (odt) as a small, safe HTML subset. Pure Go on `encoding/xml` and `archive/zip`; nothing is executed or extracted to disk.
// Used by: internal/filepreview (GET /api/items/{id}/outline).
//
// The outline is not a render: layout, fonts and effects are left out on purpose. A pptx can also be opened in the
// built-in document editor; ODF files have only this outline. Hostile files are bounded: at most MaxSlides slides, every XML part is read
// through a size limit whatever its header claims, entry names are only ever looked up (never joined to a path), and the
// HTML of a text document is built from escaped text and a fixed list of tags.
package officeoutline

import (
	"archive/zip"
	"errors"
	"fmt"
	"io"
	"path"
	"strings"
)

// Kinds of outline.
const (
	KindSlides   = "slides"
	KindDocument = "document"
)

// Limits.
const (
	// MaxSlides is how many slides an outline holds; Total says how many the file has.
	MaxSlides = 300
	// maxPartBytes bounds one XML part read into memory.
	maxPartBytes = 24 << 20
	// MaxHTMLBytes bounds the HTML of a text document.
	MaxHTMLBytes = 2 << 20
	// maxTextPerSlide bounds the paragraphs kept per slide.
	maxParagraphs = 200
)

// ErrUnsupported means the file is not a presentation or text document this package reads.
var ErrUnsupported = errors.New("officeoutline: not a supported Office file")

// Slide is one slide, as text.
type Slide struct {
	Title string   `json:"title"`
	Text  []string `json:"text"`
	Notes string   `json:"notes"`
	// Images are the archive entry paths of the pictures on the slide, to fetch with GET /api/items/{id}/entry.
	Images []string `json:"images"`
}

// Outline is the response of GET /api/items/{id}/outline.
type Outline struct {
	Kind string `json:"kind"`
	// Slides holds at most MaxSlides slides of a presentation.
	Slides []Slide `json:"slides,omitempty"`
	// Total is the number of slides in the file.
	Total int `json:"total,omitempty"`
	// HTML is a text document as a safe subset of HTML (headings, paragraphs, lists, tables, links, images with data-entry).
	HTML string `json:"html,omitempty"`
	// Truncated says the outline stops before the end of the file.
	Truncated bool `json:"truncated"`
}

// Parse reads the outline of a zip-based Office file. ext is the lower-case extension with its dot (".pptx", ".odp",
// ".odt"), which decides the format.
func Parse(zr *zip.Reader, ext string) (*Outline, error) {
	p := &pkg{files: make(map[string]*zip.File, len(zr.File))}
	for _, f := range zr.File {
		p.files[f.Name] = f
	}
	switch ext {
	case ".pptx":
		return p.parsePPTX()
	case ".odp":
		return p.parseODP()
	case ".odt":
		return p.parseODT()
	}
	return nil, ErrUnsupported
}

// pkg is the entries of a zip by name.
type pkg struct {
	files map[string]*zip.File
}

// read returns the content of an entry, at most maxPartBytes. A header that claims more, or a stream that delivers more
// than the limit, is an error.
func (p *pkg) read(name string) ([]byte, error) {
	f, ok := p.files[name]
	if !ok {
		return nil, fmt.Errorf("%w: %q is missing", ErrUnsupported, name)
	}
	if f.UncompressedSize64 > maxPartBytes {
		return nil, fmt.Errorf("%w: %q is too large", ErrUnsupported, name)
	}
	rc, err := f.Open()
	if err != nil {
		return nil, fmt.Errorf("open %q: %w", name, err)
	}
	defer rc.Close()
	data, err := io.ReadAll(io.LimitReader(rc, maxPartBytes+1))
	if err != nil {
		return nil, fmt.Errorf("read %q: %w", name, err)
	}
	if len(data) > maxPartBytes {
		return nil, fmt.Errorf("%w: %q is too large", ErrUnsupported, name)
	}
	return data, nil
}

// safeEntry cleans a relative or rooted path inside the package and reports whether it stays inside it.
func safeEntry(name string) (string, bool) {
	name = strings.ReplaceAll(name, "\\", "/")
	if strings.ContainsRune(name, 0) || strings.HasPrefix(name, "http:") || strings.HasPrefix(name, "https:") || strings.HasPrefix(name, "file:") {
		return "", false
	}
	clean := path.Clean(strings.TrimPrefix(name, "/"))
	if clean == "." || clean == ".." || strings.HasPrefix(clean, "../") {
		return "", false
	}
	return clean, true
}

// resolve turns a relationship target into an entry name. base is the entry that holds the relationship.
func resolve(base, target string) (string, bool) {
	if strings.HasPrefix(target, "/") {
		return safeEntry(target)
	}
	return safeEntry(path.Join(path.Dir(base), target))
}

// addParagraph keeps a paragraph (collapsed whitespace) unless it is empty or the slide already holds too many.
func addParagraph(list *[]string, text string) {
	text = strings.TrimSpace(strings.Join(strings.Fields(text), " "))
	if text == "" || len(*list) >= maxParagraphs {
		return
	}
	*list = append(*list, text)
}

// newSlide returns a slide whose lists are empty, not nil, so they encode as [].
func newSlide() Slide { return Slide{Text: []string{}, Images: []string{}} }
