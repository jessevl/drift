// @file odf.go
// @description The outline of OpenDocument files: slides of an odp (title, text, notes, pictures from content.xml) and an odt as a safe HTML subset (headings, paragraphs, lists, tables, bold and italic, http(s) and mailto links, pictures by entry path).
// Used by: outline.go.
package officeoutline

import (
	"bytes"
	"encoding/xml"
	"errors"
	"html"
	"io"
	"net/url"
	"strconv"
	"strings"
)

const contentXML = "content.xml"

func (p *pkg) parseODP() (*Outline, error) {
	data, err := p.read(contentXML)
	if err != nil {
		return nil, err
	}
	out := &Outline{Kind: KindSlides, Slides: []Slide{}}
	d := xml.NewDecoder(bytes.NewReader(data))

	var slide *Slide
	var para strings.Builder
	inPara, inNotes := false, false
	frameClass := ""
	frameDepth := 0

	for {
		tok, err := d.Token()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			return nil, err
		}
		switch t := tok.(type) {
		case xml.StartElement:
			switch t.Name.Local {
			case "page":
				if !strings.Contains(t.Name.Space, "drawing") {
					continue
				}
				out.Total++
				if out.Total > MaxSlides {
					out.Truncated = true
					slide = nil
				} else {
					s := newSlide()
					slide = &s
				}
			case "notes":
				inNotes = true
			case "frame":
				if frameDepth == 0 {
					frameClass = attr(t, "class")
				}
				frameDepth++
			case "p", "h":
				if slide != nil && strings.Contains(t.Name.Space, "text") {
					inPara = true
					para.Reset()
				}
			case "s":
				if inPara {
					n, _ := strconv.Atoi(attr(t, "c"))
					para.WriteString(strings.Repeat(" ", max(1, min(n, 100))))
				}
			case "tab", "line-break":
				if inPara {
					para.WriteByte(' ')
				}
			case "image":
				if slide != nil && !inNotes && len(slide.Images) < 50 {
					if name, ok := safeEntry(attr(t, "href")); ok && isImageName(name) {
						if _, exists := p.files[name]; exists {
							slide.Images = append(slide.Images, name)
						}
					}
				}
			}
		case xml.CharData:
			if inPara {
				para.Write(t)
			}
		case xml.EndElement:
			switch t.Name.Local {
			case "frame":
				if frameDepth > 0 {
					frameDepth--
				}
				if frameDepth == 0 {
					frameClass = ""
				}
			case "notes":
				inNotes = false
			case "p", "h":
				if !inPara || !strings.Contains(t.Name.Space, "text") {
					continue
				}
				inPara = false
				text := strings.Join(strings.Fields(para.String()), " ")
				if text == "" || slide == nil {
					continue
				}
				switch {
				case inNotes:
					if frameClass == "notes" {
						if slide.Notes != "" {
							slide.Notes += "\n"
						}
						slide.Notes += text
					}
				case frameClass == "title":
					if slide.Title == "" {
						slide.Title = text
					}
				case frameClass == "page-number" || frameClass == "footer" || frameClass == "date-time" || frameClass == "header":
				default:
					addParagraph(&slide.Text, text)
				}
			case "page":
				if slide != nil && strings.Contains(t.Name.Space, "drawing") {
					out.Slides = append(out.Slides, *slide)
					slide = nil
				}
			}
		}
	}
	if out.Total == 0 {
		return nil, errors.New("officeoutline: the presentation has no slides")
	}
	return out, nil
}

// styleFlags are the character styles an odt text uses.
type styleFlags struct{ bold, italic bool }

// htmlBuilder writes the HTML of a text document. Only the tags below are ever written, text is escaped, and the size is capped.
type htmlBuilder struct {
	buf       bytes.Buffer
	truncated bool
}

func (b *htmlBuilder) write(s string) {
	if b.truncated {
		return
	}
	if b.buf.Len()+len(s) > MaxHTMLBytes {
		b.truncated = true
		return
	}
	b.buf.WriteString(s)
}

// safeLink keeps http, https and mailto links; anything else (javascript:, data:, file:) is dropped.
func safeLink(href string) string {
	u, err := url.Parse(strings.TrimSpace(href))
	if err != nil {
		return ""
	}
	switch strings.ToLower(u.Scheme) {
	case "http", "https", "mailto":
		return u.String()
	}
	return ""
}

func (p *pkg) parseODT() (*Outline, error) {
	data, err := p.read(contentXML)
	if err != nil {
		return nil, err
	}
	var b htmlBuilder
	d := xml.NewDecoder(bytes.NewReader(data))

	styles := map[string]styleFlags{}
	currentStyle := ""
	inBody := false
	skip := 0            // inside notes and tracked changes
	textDepth := 0       // inside a paragraph or heading
	var closers []string // what each open span or link closes with
	var tags []string    // block elements being written, to close them

	for {
		tok, err := d.Token()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			return nil, err
		}
		switch t := tok.(type) {
		case xml.StartElement:
			name := t.Name.Local
			if !inBody {
				switch name {
				case "style":
					currentStyle = attr(t, "name")
				case "text-properties":
					if currentStyle != "" {
						styles[currentStyle] = styleFlags{bold: strings.HasPrefix(attr(t, "font-weight"), "bold"), italic: attr(t, "font-style") == "italic"}
					}
				case "text":
					if strings.Contains(t.Name.Space, "office") {
						inBody = true
					}
				}
				continue
			}
			if skip > 0 {
				skip++
				continue
			}
			switch name {
			case "note-body", "tracked-changes", "note-citation":
				skip = 1
			case "h":
				level := min(6, max(1, atoiDefault(attr(t, "outline-level"), 1)))
				tag := "h" + strconv.Itoa(level)
				tags = append(tags, tag)
				textDepth++
				b.write("<" + tag + ">")
			case "p":
				if textDepth == 0 {
					tags = append(tags, "p")
					b.write("<p>")
				}
				textDepth++
			case "span":
				flags := styles[attr(t, "style-name")]
				closing := ""
				if flags.bold {
					b.write("<strong>")
					closing += "</strong>"
				}
				if flags.italic {
					b.write("<em>")
					closing = "</em>" + closing
				}
				closers = append(closers, closing)
			case "a":
				if href := safeLink(attr(t, "href")); href != "" {
					b.write(`<a href="` + html.EscapeString(href) + `" rel="noopener noreferrer" target="_blank">`)
					closers = append(closers, "</a>")
				} else {
					closers = append(closers, "")
				}
			case "list":
				b.write("<ul>")
			case "list-item":
				b.write("<li>")
			case "table":
				if strings.Contains(t.Name.Space, "table") {
					b.write("<table><tbody>")
				}
			case "table-row":
				b.write("<tr>")
			case "table-cell":
				span := atoiDefault(attr(t, "number-columns-spanned"), 1)
				if span > 1 && span <= 50 {
					b.write(`<td colspan="` + strconv.Itoa(span) + `">`)
				} else {
					b.write("<td>")
				}
			case "s":
				if textDepth > 0 {
					b.write(strings.Repeat("&nbsp;", max(1, min(atoiDefault(attr(t, "c"), 1), 100))))
				}
			case "tab":
				if textDepth > 0 {
					b.write("&emsp;")
				}
			case "line-break":
				if textDepth > 0 {
					b.write("<br>")
				}
			case "image":
				if name, ok := safeEntry(attr(t, "href")); ok && isImageName(name) {
					if _, exists := p.files[name]; exists {
						b.write(`<img data-entry="` + html.EscapeString(name) + `" alt="">`)
					}
				}
			}
		case xml.CharData:
			if inBody && skip == 0 && textDepth > 0 {
				b.write(html.EscapeString(string(t)))
			}
		case xml.EndElement:
			name := t.Name.Local
			if !inBody {
				if name == "style" {
					currentStyle = ""
				}
				continue
			}
			if skip > 0 {
				skip--
				continue
			}
			switch name {
			case "h":
				textDepth--
				if len(tags) > 0 {
					b.write("</" + tags[len(tags)-1] + ">")
					tags = tags[:len(tags)-1]
				}
			case "p":
				textDepth--
				if textDepth == 0 && len(tags) > 0 && tags[len(tags)-1] == "p" {
					b.write("</p>")
					tags = tags[:len(tags)-1]
				}
			case "span", "a":
				if len(closers) > 0 {
					b.write(closers[len(closers)-1])
					closers = closers[:len(closers)-1]
				}
			case "list":
				b.write("</ul>")
			case "list-item":
				b.write("</li>")
			case "table":
				if strings.Contains(t.Name.Space, "table") {
					b.write("</tbody></table>")
				}
			case "table-row":
				b.write("</tr>")
			case "table-cell":
				b.write("</td>")
			case "text":
				if strings.Contains(t.Name.Space, "office") {
					inBody = false
				}
			}
		}
		if b.truncated {
			break
		}
	}
	return &Outline{Kind: KindDocument, HTML: b.buf.String(), Truncated: b.truncated}, nil
}

func atoiDefault(s string, fallback int) int {
	n, err := strconv.Atoi(s)
	if err != nil {
		return fallback
	}
	return n
}
