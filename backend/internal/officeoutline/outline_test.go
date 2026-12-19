// @file outline_test.go
// @description Tests the Office outlines on archives built in the test: pptx order, titles, notes and pictures; odp slides; odt HTML including its escaping and link policy; and hostile archives (10,000 slides, a decompression bomb, path traversal, a script in a link).
// Used by: go test.
package officeoutline

import (
	"archive/zip"
	"bytes"
	"fmt"
	"strings"
	"testing"
)

// build writes a zip from name/content pairs and opens it.
func build(t testing.TB, entries map[string]string) *zip.Reader {
	t.Helper()
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	for name, content := range entries {
		w, err := zw.Create(name)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := w.Write([]byte(content)); err != nil {
			t.Fatal(err)
		}
	}
	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}
	zr, err := zip.NewReader(bytes.NewReader(buf.Bytes()), int64(buf.Len()))
	if err != nil {
		t.Fatal(err)
	}
	return zr
}

const (
	nsP = `xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"`
	rel = `http://schemas.openxmlformats.org/officeDocument/2006/relationships`
)

func slideXML(title, body string, extra string) string {
	return `<p:sld ` + nsP + `><p:cSld><p:spTree>
<p:sp><p:nvSpPr><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:txBody><a:p><a:r><a:t>` + title + `</a:t></a:r></a:p></p:txBody></p:sp>
<p:sp><p:nvSpPr><p:nvPr><p:ph idx="1"/></p:nvPr></p:nvSpPr><p:txBody><a:p><a:r><a:t>` + body + `</a:t></a:r><a:br/><a:r><a:t>second line</a:t></a:r></a:p></p:txBody></p:sp>
<p:sp><p:nvSpPr><p:nvPr><p:ph type="sldNum"/></p:nvPr></p:nvSpPr><p:txBody><a:p><a:fld><a:t>7</a:t></a:fld></a:p></p:txBody></p:sp>
` + extra + `</p:spTree></p:cSld></p:sld>`
}

func pptx(t testing.TB) *zip.Reader {
	return build(t, map[string]string{
		"ppt/presentation.xml": `<p:presentation ` + nsP + `><p:sldIdLst><p:sldId id="256" r:id="rId2"/><p:sldId id="257" r:id="rId1"/></p:sldIdLst></p:presentation>`,
		"ppt/_rels/presentation.xml.rels": `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
			`<Relationship Id="rId1" Type="` + rel + `/slide" Target="slides/slide1.xml"/><Relationship Id="rId2" Type="` + rel + `/slide" Target="slides/slide2.xml"/></Relationships>`,
		"ppt/slides/slide1.xml": slideXML("Second in order", "body of one", ""),
		"ppt/slides/slide2.xml": slideXML("First in order", "body of two", `<p:pic><p:blipFill><a:blip r:embed="rId5"/></p:blipFill></p:pic><p:pic><p:blipFill><a:blip r:embed="rId6"/></p:blipFill></p:pic>`+
			`<p:graphicFrame><a:graphic><a:graphicData><a:tbl><a:tr><a:tc><a:txBody><a:p><a:r><a:t>cell text</a:t></a:r></a:p></a:txBody></a:tc></a:tr></a:tbl></a:graphicData></a:graphic></p:graphicFrame>`),
		"ppt/slides/_rels/slide2.xml.rels": `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
			`<Relationship Id="rId5" Type="` + rel + `/image" Target="../media/image1.png"/>` +
			`<Relationship Id="rId6" Type="` + rel + `/image" Target="../../../../etc/passwd.png"/>` +
			`<Relationship Id="rId7" Type="` + rel + `/notesSlide" Target="../notesSlides/notesSlide1.xml"/></Relationships>`,
		"ppt/media/image1.png": "png",
		"ppt/notesSlides/notesSlide1.xml": `<p:notes ` + nsP + `><p:cSld><p:spTree>` +
			`<p:sp><p:nvSpPr><p:nvPr><p:ph type="sldImg"/></p:nvPr></p:nvSpPr><p:txBody><a:p><a:r><a:t>not notes</a:t></a:r></a:p></p:txBody></p:sp>` +
			`<p:sp><p:nvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:txBody><a:p><a:r><a:t>speaker says hello</a:t></a:r></a:p></p:txBody></p:sp>` +
			`</p:spTree></p:cSld></p:notes>`,
	})
}

func TestPPTXOutline(t *testing.T) {
	out, err := Parse(pptx(t), ".pptx")
	if err != nil {
		t.Fatal(err)
	}
	if out.Kind != KindSlides || out.Total != 2 || len(out.Slides) != 2 || out.Truncated {
		t.Fatalf("outline = %+v", out)
	}
	first, second := out.Slides[0], out.Slides[1]
	if first.Title != "First in order" || second.Title != "Second in order" {
		t.Errorf("order or titles wrong: %q, %q", first.Title, second.Title)
	}
	if got := strings.Join(first.Text, "|"); got != "body of two second line|cell text" {
		t.Errorf("text = %q (slide number and notes placeholders must not appear)", got)
	}
	if first.Notes != "speaker says hello" {
		t.Errorf("notes = %q", first.Notes)
	}
	if len(first.Images) != 1 || first.Images[0] != "ppt/media/image1.png" {
		t.Errorf("images = %v (a traversing target must be dropped)", first.Images)
	}
	if second.Images == nil || second.Text == nil {
		t.Error("empty lists must encode as [], not null")
	}
}

func TestPPTXManySlidesAreCapped(t *testing.T) {
	entries := map[string]string{}
	for i := 1; i <= 10_000; i++ {
		entries[fmt.Sprintf("ppt/slides/slide%d.xml", i)] = slideXML(fmt.Sprintf("Slide %d", i), "x", "")
	}
	out, err := Parse(build(t, entries), ".pptx")
	if err != nil {
		t.Fatal(err)
	}
	if out.Total != 10_000 || len(out.Slides) != MaxSlides || !out.Truncated {
		t.Fatalf("total %d, kept %d, truncated %v", out.Total, len(out.Slides), out.Truncated)
	}
	// Without presentation.xml the file names are ordered by number, not alphabetically.
	if out.Slides[1].Title != "Slide 2" || out.Slides[9].Title != "Slide 10" {
		t.Errorf("fallback order: %q, %q", out.Slides[1].Title, out.Slides[9].Title)
	}
}

func TestPPTXDecompressionBombIsRefused(t *testing.T) {
	bomb := slideXML("Bomb", strings.Repeat("A", 30<<20), "")
	out, err := Parse(build(t, map[string]string{"ppt/slides/slide1.xml": bomb, "ppt/slides/slide2.xml": slideXML("Fine", "ok", "")}), ".pptx")
	if err != nil {
		t.Fatal(err)
	}
	// The oversized part is skipped; the other slide still shows.
	if len(out.Slides) != 2 || out.Slides[0].Title != "" || out.Slides[1].Title != "Fine" {
		t.Fatalf("slides = %+v", out.Slides)
	}
}

func TestPPTXMalformedAndEmpty(t *testing.T) {
	if _, err := Parse(build(t, map[string]string{"readme.txt": "x"}), ".pptx"); err == nil {
		t.Error("a package without slides must be an error")
	}
	out, err := Parse(build(t, map[string]string{"ppt/slides/slide1.xml": "<p:sld><unclosed"}), ".pptx")
	if err != nil || len(out.Slides) != 1 {
		t.Fatalf("a broken slide is kept empty: %v %+v", err, out)
	}
	if _, err := Parse(build(t, map[string]string{"a": "b"}), ".exe"); err == nil {
		t.Error("an unknown extension must be refused")
	}
}

const (
	nsODF = `xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" ` +
		`xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:presentation="urn:oasis:names:tc:opendocument:xmlns:presentation:1.0" ` +
		`xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" ` +
		`xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" xmlns:xlink="http://www.w3.org/1999/xlink"`
)

func TestODPOutline(t *testing.T) {
	content := `<office:document-content ` + nsODF + `><office:body><office:presentation>
<draw:page draw:name="one">
 <draw:frame presentation:class="title"><draw:text-box><text:p>Opening</text:p></draw:text-box></draw:frame>
 <draw:frame presentation:class="outline"><draw:text-box><text:list><text:list-item><text:p>point <text:span>one</text:span></text:p></text:list-item><text:list-item><text:p>point two</text:p></text:list-item></text:list></draw:text-box></draw:frame>
 <draw:frame><draw:image xlink:href="Pictures/a.png"/></draw:frame>
 <draw:frame><draw:image xlink:href="../../escape.png"/></draw:frame>
 <draw:frame presentation:class="page-number"><draw:text-box><text:p>1</text:p></draw:text-box></draw:frame>
 <presentation:notes><draw:frame presentation:class="notes"><draw:text-box><text:p>odp note</text:p></draw:text-box></draw:frame></presentation:notes>
</draw:page>
<draw:page draw:name="two"><draw:frame presentation:class="title"><draw:text-box><text:p>Closing</text:p></draw:text-box></draw:frame></draw:page>
</office:presentation></office:body></office:document-content>`
	out, err := Parse(build(t, map[string]string{"content.xml": content, "Pictures/a.png": "png"}), ".odp")
	if err != nil {
		t.Fatal(err)
	}
	if out.Total != 2 || len(out.Slides) != 2 {
		t.Fatalf("outline = %+v", out)
	}
	s := out.Slides[0]
	if s.Title != "Opening" || strings.Join(s.Text, "|") != "point one|point two" || s.Notes != "odp note" {
		t.Errorf("slide = %+v", s)
	}
	if len(s.Images) != 1 || s.Images[0] != "Pictures/a.png" {
		t.Errorf("images = %v", s.Images)
	}
	if out.Slides[1].Title != "Closing" {
		t.Errorf("second = %+v", out.Slides[1])
	}
}

func odt(t testing.TB, body string, extra map[string]string) *zip.Reader {
	entries := map[string]string{"content.xml": `<office:document-content ` + nsODF + `><office:automatic-styles>` +
		`<style:style style:name="T1"><style:text-properties fo:font-weight="bold"/></style:style>` +
		`<style:style style:name="T2"><style:text-properties fo:font-style="italic" fo:font-weight="bold"/></style:style>` +
		`</office:automatic-styles><office:body><office:text>` + body + `</office:text></office:body></office:document-content>`}
	for k, v := range extra {
		entries[k] = v
	}
	return build(t, entries)
}

func TestODTHTML(t *testing.T) {
	body := `<text:h text:outline-level="2">Heading <text:span text:style-name="T1">bold</text:span></text:h>` +
		`<text:p>Plain &lt;b&gt;text&lt;/b&gt; &amp; <text:span text:style-name="T2">both</text:span><text:s text:c="2"/>end<text:line-break/>next</text:p>` +
		`<text:list><text:list-item><text:p>item one</text:p></text:list-item></text:list>` +
		`<table:table><table:table-row><table:table-cell table:number-columns-spanned="2"><text:p>cell</text:p></table:table-cell></table:table-row></table:table>` +
		`<text:p><text:a xlink:href="https://example.com/?a=1&amp;b=2">good link</text:a> <text:a xlink:href="javascript:alert(1)">bad link</text:a> <text:a xlink:href="data:text/html,x">data link</text:a></text:p>` +
		`<text:p>note<text:note><text:note-citation>1</text:note-citation><text:note-body><text:p>hidden note body</text:p></text:note-body></text:note> after</text:p>` +
		`<text:p><draw:frame><draw:image xlink:href="Pictures/p.png"/></draw:frame><draw:frame><draw:image xlink:href="../outside.png"/></draw:frame></text:p>`
	out, err := Parse(odt(t, body, map[string]string{"Pictures/p.png": "png"}), ".odt")
	if err != nil {
		t.Fatal(err)
	}
	if out.Kind != KindDocument {
		t.Fatalf("kind = %q", out.Kind)
	}
	h := out.HTML
	for _, want := range []string{
		`<h2>Heading <strong>bold</strong></h2>`,
		`&lt;b&gt;text&lt;/b&gt; &amp; <strong><em>both</em></strong>&nbsp;&nbsp;end<br>next`,
		`<ul><li><p>item one</p></li></ul>`,
		`<td colspan="2"><p>cell</p></td>`,
		`<a href="https://example.com/?a=1&amp;b=2" rel="noopener noreferrer" target="_blank">good link</a>`,
		`<img data-entry="Pictures/p.png" alt="">`,
	} {
		if !strings.Contains(h, want) {
			t.Errorf("html lacks %q\n%s", want, h)
		}
	}
	for _, bad := range []string{"javascript:", "data:text", "hidden note body", "../outside", "<script"} {
		if strings.Contains(h, bad) {
			t.Errorf("html must not contain %q\n%s", bad, h)
		}
	}
	if !strings.Contains(h, "bad link") || !strings.Contains(h, "data link") {
		t.Errorf("the text of dropped links must stay\n%s", h)
	}
}

func TestODTHTMLIsCapped(t *testing.T) {
	var body strings.Builder
	for i := 0; i < 60_000; i++ {
		body.WriteString(`<text:p>` + strings.Repeat("x", 60) + `</text:p>`)
	}
	out, err := Parse(odt(t, body.String(), nil), ".odt")
	if err != nil {
		t.Fatal(err)
	}
	if !out.Truncated || len(out.HTML) > MaxHTMLBytes {
		t.Fatalf("truncated %v, %d bytes", out.Truncated, len(out.HTML))
	}
}
