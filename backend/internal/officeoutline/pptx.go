// @file pptx.go
// @description The outline of a PowerPoint (pptx) file: slide order from presentation.xml and its relationships, then per slide the title, text paragraphs, speaker notes and picture entries.
// Used by: outline.go.
package officeoutline

import (
	"bytes"
	"encoding/xml"
	"errors"
	"io"
	"path"
	"regexp"
	"sort"
	"strconv"
	"strings"
)

// attr returns an attribute by local name (namespaces are ignored: prefixes differ between writers).
func attr(se xml.StartElement, local string) string {
	for _, a := range se.Attr {
		if a.Name.Local == local {
			return a.Value
		}
	}
	return ""
}

// relAttr returns an attribute of the relationships namespace (`r:id`), which shares its local name with a plain `id`.
func relAttr(se xml.StartElement, local string) string {
	for _, a := range se.Attr {
		if a.Name.Local == local && strings.Contains(a.Name.Space, "relationships") {
			return a.Value
		}
	}
	return ""
}

type relationship struct {
	ID, Type, Target string
}

// relationships reads the .rels part of an entry (`ppt/slides/_rels/slide1.xml.rels` for `ppt/slides/slide1.xml`).
func (p *pkg) relationships(part string) map[string]relationship {
	out := map[string]relationship{}
	data, err := p.read(path.Join(path.Dir(part), "_rels", path.Base(part)+".rels"))
	if err != nil {
		return out
	}
	d := xml.NewDecoder(bytes.NewReader(data))
	for {
		tok, err := d.Token()
		if err != nil {
			return out
		}
		if se, ok := tok.(xml.StartElement); ok && se.Name.Local == "Relationship" && attr(se, "TargetMode") != "External" {
			out[attr(se, "Id")] = relationship{ID: attr(se, "Id"), Type: attr(se, "Type"), Target: attr(se, "Target")}
		}
	}
}

var slideName = regexp.MustCompile(`^ppt/slides/slide(\d+)\.xml$`)

// slideParts lists the slide parts in presentation order. A presentation without a usable order falls back to the file
// names sorted by number.
func (p *pkg) slideParts() []string {
	const presentation = "ppt/presentation.xml"
	var ordered []string
	if data, err := p.read(presentation); err == nil {
		rels := p.relationships(presentation)
		d := xml.NewDecoder(bytes.NewReader(data))
		for {
			tok, err := d.Token()
			if err != nil {
				break
			}
			se, ok := tok.(xml.StartElement)
			if !ok || se.Name.Local != "sldId" {
				continue
			}
			rel, found := rels[relAttr(se, "id")]
			if !found {
				continue
			}
			if name, ok := resolve(presentation, rel.Target); ok && slideName.MatchString(name) {
				if _, exists := p.files[name]; exists {
					ordered = append(ordered, name)
				}
			}
		}
	}
	if len(ordered) > 0 {
		return ordered
	}
	for name := range p.files {
		if slideName.MatchString(name) {
			ordered = append(ordered, name)
		}
	}
	number := func(name string) int {
		n, _ := strconv.Atoi(slideName.FindStringSubmatch(name)[1])
		return n
	}
	sort.Slice(ordered, func(i, j int) bool { return number(ordered[i]) < number(ordered[j]) })
	return ordered
}

func (p *pkg) parsePPTX() (*Outline, error) {
	parts := p.slideParts()
	if len(parts) == 0 {
		return nil, errors.New("officeoutline: the presentation has no slides")
	}
	out := &Outline{Kind: KindSlides, Total: len(parts), Slides: make([]Slide, 0, min(len(parts), MaxSlides))}
	for i, part := range parts {
		if i == MaxSlides {
			out.Truncated = true
			break
		}
		slide, err := p.parseSlide(part)
		if err != nil {
			// One broken slide must not hide the others.
			slide = newSlide()
		}
		out.Slides = append(out.Slides, slide)
	}
	return out, nil
}

// shape is the text of one shape while its XML is read.
type shape struct {
	placeholder string
	paragraphs  []string
}

// readShapes walks a slide or notes part and calls fn for every shape (and for loose paragraphs, such as table cells, with
// an empty placeholder) and for every picture relationship id.
func readShapes(data []byte, onShape func(shape), onPicture func(rid string)) error {
	d := xml.NewDecoder(bytes.NewReader(data))
	var current *shape
	var para strings.Builder
	inPara, inText := false, false
	for {
		tok, err := d.Token()
		if errors.Is(err, io.EOF) {
			return nil
		}
		if err != nil {
			return err
		}
		switch t := tok.(type) {
		case xml.StartElement:
			switch t.Name.Local {
			case "sp":
				current = &shape{}
			case "ph":
				if current != nil {
					current.placeholder = attr(t, "type")
					if current.placeholder == "" {
						current.placeholder = "body" // an untyped placeholder is the body
					}
				}
			case "p":
				if t.Name.Space == "" || strings.Contains(t.Name.Space, "drawingml") {
					inPara = true
					para.Reset()
				}
			case "t":
				inText = inPara
			case "br", "tab":
				if inPara {
					para.WriteByte(' ')
				}
			case "blip":
				if rid := attr(t, "embed"); rid != "" {
					onPicture(rid)
				}
			}
		case xml.CharData:
			if inText {
				para.Write(t)
			}
		case xml.EndElement:
			switch t.Name.Local {
			case "t":
				inText = false
			case "p":
				if !inPara {
					continue
				}
				inPara = false
				text := strings.TrimSpace(para.String())
				if text == "" {
					continue
				}
				if current != nil {
					current.paragraphs = append(current.paragraphs, text)
				} else {
					onShape(shape{paragraphs: []string{text}})
				}
			case "sp":
				if current != nil {
					onShape(*current)
					current = nil
				}
			}
		}
	}
}

// skippedPlaceholders hold slide numbers, dates and footers, which say nothing about the slide.
var skippedPlaceholders = map[string]bool{"sldNum": true, "dt": true, "ftr": true, "hdr": true}

func (p *pkg) parseSlide(part string) (Slide, error) {
	data, err := p.read(part)
	if err != nil {
		return newSlide(), err
	}
	rels := p.relationships(part)
	slide := newSlide()
	err = readShapes(data,
		func(s shape) {
			switch {
			case skippedPlaceholders[s.placeholder]:
			case s.placeholder == "title" || s.placeholder == "ctrTitle":
				if slide.Title == "" {
					slide.Title = strings.Join(strings.Fields(strings.Join(s.paragraphs, " ")), " ")
				}
			default:
				for _, text := range s.paragraphs {
					addParagraph(&slide.Text, text)
				}
			}
		},
		func(rid string) {
			rel, ok := rels[rid]
			if !ok || len(slide.Images) >= 50 {
				return
			}
			if name, ok := resolve(part, rel.Target); ok {
				if _, exists := p.files[name]; exists && isImageName(name) {
					slide.Images = append(slide.Images, name)
				}
			}
		})
	if err != nil {
		return newSlide(), err
	}
	for _, rel := range rels {
		if !strings.HasSuffix(rel.Type, "/notesSlide") {
			continue
		}
		if name, ok := resolve(part, rel.Target); ok {
			slide.Notes = p.notesText(name)
		}
	}
	return slide, nil
}

// notesText is the body text of a notes slide (not the slide thumbnail, number or header).
func (p *pkg) notesText(part string) string {
	data, err := p.read(part)
	if err != nil {
		return ""
	}
	var lines []string
	_ = readShapes(data, func(s shape) {
		if s.placeholder == "body" {
			for _, text := range s.paragraphs {
				addParagraph(&lines, text)
			}
		}
	}, func(string) {})
	return strings.Join(lines, "\n")
}

// isImageName reports pictures a browser shows in an <img>.
func isImageName(name string) bool {
	switch strings.ToLower(path.Ext(name)) {
	case ".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".svg":
		return true
	}
	return false
}
