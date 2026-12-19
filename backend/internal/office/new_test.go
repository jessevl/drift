// @file new_test.go
// @description Tests POST /api/items/office/new: each kind is a valid, small OOXML package with the right name and type, names get " (2)" suffixes, a given name keeps its extension, bad kinds and outsiders are refused.
package office_test

import (
	"archive/zip"
	"bytes"
	"encoding/xml"
	"io"
	"net/http"
	"strings"
	"testing"

	"drift/internal/office"
	"drift/internal/testutil"
)

func TestNewDocumentCreatesValidOOXML(t *testing.T) {
	h := newHarness(t)
	user := testutil.Token(t, h.member)
	for kind, mainPart := range map[string]string{"docx": "word/document.xml", "xlsx": "xl/workbook.xml", "pptx": "ppt/presentation.xml"} {
		out := h.api("POST", "/api/items/office/new", user, `{"workspace":"`+h.ws.Id+`","kind":"`+kind+`"}`)
		item, err := h.s.App.FindRecordById("items", out["id"].(string))
		if err != nil {
			t.Fatal(err)
		}
		if !strings.HasSuffix(item.GetString("name"), "."+kind) || item.GetString("mime") != office.MimeFor("x."+kind, "") {
			t.Errorf("%s: name %q mime %q", kind, item.GetString("name"), item.GetString("mime"))
		}
		assertOOXML(t, []byte(h.currentBytes(item)), mainPart)
	}
	// A second one gets the " (2)" suffix; an explicit name keeps its extension.
	if out := h.api("POST", "/api/items/office/new", user, `{"workspace":"`+h.ws.Id+`","kind":"docx"}`); !strings.HasSuffix(out["name"].(string), "(2).docx") {
		t.Errorf("second document: %v", out["name"])
	}
	if out := h.api("POST", "/api/items/office/new", user, `{"workspace":"`+h.ws.Id+`","kind":"xlsx","name":"Budget"}`); out["name"] != "Budget.xlsx" {
		t.Errorf("explicit name: %v", out["name"])
	}
	for _, kind := range []string{"exe", "odt"} {
		if rec := h.call("POST", "/api/items/office/new", user, `{"workspace":"`+h.ws.Id+`","kind":"`+kind+`"}`); rec.Code != http.StatusBadRequest {
			t.Errorf("kind %s: %d", kind, rec.Code)
		}
	}
	outsider := testutil.Token(t, testutil.CreateUser(t, h.s.App, "x@example.com"))
	if rec := h.call("POST", "/api/items/office/new", outsider, `{"workspace":"`+h.ws.Id+`","kind":"docx"}`); rec.Code != http.StatusForbidden {
		t.Errorf("outsider: %d", rec.Code)
	}
}

// assertOOXML checks the package is a zip with a content-types part, a root relationship and well-formed XML parts.
func assertOOXML(t *testing.T, data []byte, mainPart string) {
	t.Helper()
	zr, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		t.Fatalf("not a zip: %v", err)
	}
	found := map[string]bool{}
	for _, f := range zr.File {
		found[f.Name] = true
		rc, _ := f.Open()
		raw, _ := io.ReadAll(rc)
		rc.Close()
		dec := xml.NewDecoder(bytes.NewReader(raw))
		for {
			if _, err := dec.Token(); err != nil {
				if err != io.EOF {
					t.Errorf("%s is not well-formed XML: %v", f.Name, err)
				}
				break
			}
		}
	}
	for _, need := range []string{"[Content_Types].xml", "_rels/.rels", mainPart} {
		if !found[need] {
			t.Errorf("missing %s", need)
		}
	}
	if len(data) > 15<<10 {
		t.Errorf("template is %d bytes, limit is 15 KB", len(data))
	}
}
