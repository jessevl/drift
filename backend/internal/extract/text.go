// @file text.go
// @description Text readers: plain text files (cut at the `docText` limit, binary refused) and the body of a DOCX file.
// Used by: extract.go.
package extract

import (
	"archive/zip"
	"bytes"
	"encoding/xml"
	"io"
	"strings"
	"unicode/utf8"
)

// maxDOCXPart bounds the uncompressed `word/document.xml` that is read (a zip bomb stops here).
const maxDOCXPart = 64 << 20

// readText reads at most MaxTextBytes of a text file. A file that is mostly control characters is not text (a wrongly
// typed binary), so it yields nothing rather than noise in the search index.
func readText(r io.Reader) (string, error) {
	raw, err := io.ReadAll(io.LimitReader(r, MaxTextBytes))
	if err != nil {
		return "", err
	}
	raw = bytes.TrimPrefix(raw, []byte{0xEF, 0xBB, 0xBF})
	if looksBinary(raw) {
		return "", nil
	}
	return cleanText(string(raw)), nil
}

// looksBinary reports whether the first bytes hold NULs or many control characters.
func looksBinary(raw []byte) bool {
	head := raw[:min(len(raw), 8192)]
	control := 0
	for _, b := range head {
		if b == 0 {
			return true
		}
		if b < 0x20 && b != '\n' && b != '\r' && b != '\t' && b != '\f' {
			control++
		}
	}
	return len(head) > 0 && control*20 > len(head)
}

// cleanText makes the text valid UTF-8 without NULs, never longer than MaxTextBytes.
func cleanText(s string) string {
	s = strings.ToValidUTF8(s, "�")
	s = strings.ReplaceAll(s, "\x00", "")
	if len(s) > MaxTextBytes {
		s = s[:MaxTextBytes]
		for !utf8.ValidString(s) {
			s = s[:len(s)-1]
		}
	}
	return s
}

// readDOCX returns the text of the body of a DOCX file: paragraphs on their own lines, tabs and breaks kept.
func readDOCX(path string) (string, error) {
	zr, err := zip.OpenReader(path)
	if err != nil {
		return "", ErrUnsupported // not a zip: nothing to read
	}
	defer zr.Close()
	for _, f := range zr.File {
		if f.Name != "word/document.xml" {
			continue
		}
		rc, err := f.Open()
		if err != nil {
			return "", ErrUnsupported
		}
		defer rc.Close()
		return docxText(io.LimitReader(rc, maxDOCXPart))
	}
	return "", ErrUnsupported
}

// docxText walks WordprocessingML: `w:t` holds text, `w:p` ends a paragraph, `w:tab` and `w:br` are whitespace.
func docxText(r io.Reader) (string, error) {
	dec := xml.NewDecoder(r)
	dec.Strict = false
	var out strings.Builder
	inText := false
	for {
		tok, err := dec.Token()
		if err == io.EOF {
			break
		}
		if err != nil {
			if out.Len() > 0 {
				break // a truncated document still has its beginning
			}
			return "", ErrUnsupported
		}
		switch t := tok.(type) {
		case xml.StartElement:
			switch t.Name.Local {
			case "t":
				inText = true
			case "tab":
				out.WriteByte('\t')
			case "br", "cr":
				out.WriteByte('\n')
			}
		case xml.EndElement:
			switch t.Name.Local {
			case "t":
				inText = false
			case "p":
				out.WriteByte('\n')
			}
		case xml.CharData:
			if inText {
				out.Write(t)
			}
		}
		if out.Len() > MaxTextBytes {
			break
		}
	}
	return cleanText(strings.TrimSpace(out.String())), nil
}
