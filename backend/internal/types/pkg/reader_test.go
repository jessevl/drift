// @file reader_test.go
// @description Tests that the reader rejects malformed, hostile and oversized input with typed errors, and accepts plain JSON files.
package pkg

import (
	"archive/zip"
	"bytes"
	"errors"
	"fmt"
	"io"
	"testing"

	"drift/internal/types"
)

func TestReaderRejects(t *testing.T) {
	doc := []byte(tasksDoc)
	mf := goodManifest("drift/tasks")
	assetSHA := shaOf([]byte("x"))

	tests := []struct {
		name string
		data []byte
		want error
	}{
		{"unknown format", rawZip(t, zipEntry{name: "manifest.json", data: goodManifest("drift/folder")}, zipEntry{name: "doc.json", data: doc}), ErrUnsupportedFormat},
		{"legacy planneer format", rawZip(t, zipEntry{name: "manifest.json", data: goodManifest("planneer/page")}, zipEntry{name: "doc.json", data: doc}), ErrUnsupportedFormat},
		{"empty format", rawZip(t, zipEntry{name: "manifest.json", data: []byte(`{"version":1}`)}, zipEntry{name: "doc.json", data: doc}), ErrUnsupportedFormat},
		{"future version", rawZip(t, zipEntry{name: "manifest.json", data: []byte(`{"format":"drift/tasks","version":2}`)}, zipEntry{name: "doc.json", data: doc}), ErrUnsupportedVer},
		{"version zero", rawZip(t, zipEntry{name: "manifest.json", data: []byte(`{"format":"drift/tasks","version":0}`)}, zipEntry{name: "doc.json", data: doc}), ErrUnsupportedVer},
		{"manifest is not JSON", rawZip(t, zipEntry{name: "manifest.json", data: []byte(`nope`)}, zipEntry{name: "doc.json", data: doc}), ErrInvalidManifest},
		{"meta is not an object", rawZip(t, zipEntry{name: "manifest.json", data: []byte(`{"format":"drift/tasks","version":1,"meta":[1]}`)}, zipEntry{name: "doc.json", data: doc}), ErrInvalidManifest},

		{"duplicate manifest", rawZip(t, zipEntry{name: "manifest.json", data: mf}, zipEntry{name: "manifest.json", data: mf}, zipEntry{name: "doc.json", data: doc}), ErrDuplicateEntry},
		{"duplicate doc", rawZip(t, zipEntry{name: "manifest.json", data: mf}, zipEntry{name: "doc.json", data: doc}, zipEntry{name: "doc.json", data: doc}), ErrDuplicateEntry},
		{"duplicate asset", rawZip(t, zipEntry{name: "manifest.json", data: mf}, zipEntry{name: "doc.json", data: doc}, zipEntry{name: "assets/" + assetSHA + ".png", data: []byte("x")}, zipEntry{name: "assets/" + assetSHA + ".jpg", data: []byte("x")}), ErrDuplicateEntry},
		{"missing manifest", rawZip(t, zipEntry{name: "doc.json", data: doc}), ErrMissingEntry},
		{"missing doc", rawZip(t, zipEntry{name: "manifest.json", data: mf}), ErrMissingEntry},
		{"unexpected entry", rawZip(t, zipEntry{name: "manifest.json", data: mf}, zipEntry{name: "doc.json", data: doc}, zipEntry{name: "readme.txt", data: []byte("hi")}), ErrUnexpectedEntry},
		{"asset with a bad name", rawZip(t, zipEntry{name: "manifest.json", data: mf}, zipEntry{name: "doc.json", data: doc}, zipEntry{name: "assets/logo.png", data: []byte("x")}), ErrUnexpectedEntry},
		{"asset nested deeper", rawZip(t, zipEntry{name: "manifest.json", data: mf}, zipEntry{name: "doc.json", data: doc}, zipEntry{name: "assets/a/" + assetSHA + ".png", data: []byte("x")}), ErrUnexpectedEntry},

		{"traversal with ..", rawZip(t, zipEntry{name: "manifest.json", data: mf}, zipEntry{name: "doc.json", data: doc}, zipEntry{name: "../evil.txt", data: []byte("x")}), ErrPathTraversal},
		{"traversal inside assets", rawZip(t, zipEntry{name: "manifest.json", data: mf}, zipEntry{name: "doc.json", data: doc}, zipEntry{name: "assets/../../evil", data: []byte("x")}), ErrPathTraversal},
		{"absolute path", rawZip(t, zipEntry{name: "/etc/passwd", data: []byte("x")}, zipEntry{name: "manifest.json", data: mf}, zipEntry{name: "doc.json", data: doc}), ErrPathTraversal},
		{"backslash path", rawZip(t, zipEntry{name: `assets\..\evil`, data: []byte("x")}, zipEntry{name: "manifest.json", data: mf}, zipEntry{name: "doc.json", data: doc}), ErrPathTraversal},
		{"drive letter", rawZip(t, zipEntry{name: "C:/evil", data: []byte("x")}, zipEntry{name: "manifest.json", data: mf}, zipEntry{name: "doc.json", data: doc}), ErrPathTraversal},
		{"dot segment", rawZip(t, zipEntry{name: "./doc.json", data: doc}, zipEntry{name: "manifest.json", data: mf}), ErrPathTraversal},

		{"doc is not JSON", rawZip(t, zipEntry{name: "manifest.json", data: mf}, zipEntry{name: "doc.json", data: []byte("not json")}), ErrInvalidDoc},
		{"doc is an array", rawZip(t, zipEntry{name: "manifest.json", data: mf}, zipEntry{name: "doc.json", data: []byte("[]")}), ErrInvalidDoc},

		{"not an archive", []byte("PK\x03\x04 truncated"), ErrUnrecognized},
		{"random bytes", []byte("\x00\x01\x02\x03 garbage"), ErrUnrecognized},
		{"empty file", nil, ErrUnrecognized},
		{"JSON array", []byte(`[1,2]`), ErrUnrecognized},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			_, err := read(tc.data)
			if !errors.Is(err, tc.want) {
				t.Fatalf("error = %v, want %v", err, tc.want)
			}
		})
	}
}

func TestReaderRejectsMalformedDocumentsOfEachType(t *testing.T) {
	sha := shaOf([]byte("x"))
	cases := map[string][]string{
		types.TypePage: {
			`{"b1":"not an object"}`,
			`{"b1":{"value":[]}}`,                              // no type
			`{"b1":{"type":"Paragraph"}}`,                      // no value
			`{"b1":{"type":"Paragraph","value":{}}}`,           // value not an array
			`{"b1":{"type":"Paragraph","value":[],"meta":[]}}`, // meta not an object
			`{"b1":{"type":"Paragraph","value":[],"meta":{"order":"first"}}}`,
			`{"b1":{"type":"","value":[]}}`,
			`null`,
		},
		types.TypeTasks: {
			`{"viewSettings":{},"tasks":[]}`, // no sections
			`{"sections":[],"tasks":[]}`,     // no viewSettings
			`{"sections":[],"viewSettings":{}}`,
			`{"sections":{},"viewSettings":{},"tasks":[]}`,
			`{"sections":[],"viewSettings":{},"tasks":{}}`,
			`{"sections":[],"viewSettings":{},"tasks":["x"]}`,
			`{"sections":[],"viewSettings":{},"tasks":[{"id":"t"}]}`, // no title
			`{"sections":[],"viewSettings":{},"tasks":[{"title":""}]}`,
		},
		types.TypeWhiteboard: {
			`{"appState":{},"files":{}}`, // no elements
			`{"elements":[],"appState":{},"files":{}}`,
			`{"elements":{},"files":{}}`, // no appState
			`{"elements":{},"appState":{}}`,
			`{"elements":{"a":{"id":"b","type":"rectangle"}},"appState":{},"files":{}}`, // id mismatch
			`{"elements":{"a":{"type":""}},"appState":{},"files":{}}`,
			`{"elements":{"a":5},"appState":{},"files":{}}`,
			`{"elements":{},"appState":{},"files":{"f":{"asset":"https://evil/x.png"}}}`,
			`{"elements":{},"appState":{},"files":{"f":{"asset":"asset:ABC"}}}`,
			`{"elements":{},"appState":{},"files":{"f":{"mimeType":"image/png"}}}`,
			`{"elements":{},"appState":{},"files":{"f":"asset:` + sha + `"}}`,
		},
	}
	for typ, docs := range cases {
		def, _ := types.ByType(typ)
		for i, doc := range docs {
			t.Run(fmt.Sprintf("%s/%d", typ, i), func(t *testing.T) {
				data := rawZip(t, zipEntry{name: "manifest.json", data: goodManifest(def.Format)}, zipEntry{name: "doc.json", data: []byte(doc)})
				if _, err := read(data); !errors.Is(err, ErrInvalidDoc) {
					t.Errorf("zip: error = %v", err)
				}
				json := []byte(fmt.Sprintf(`{"format":%q,"version":1,"meta":{},"doc":%s}`, def.Format, doc))
				if _, err := read(json); !errors.Is(err, ErrInvalidDoc) {
					t.Errorf("json: error = %v", err)
				}
			})
		}
	}
}

func TestPageDocumentsMayCarryTheEditorRowLayout(t *testing.T) {
	doc := `{"b1":{"type":"Paragraph","value":[],"meta":{"order":0}},"__rowLayout":{"rows":[["b1"]]}}`
	if err := ValidateDoc(types.TypePage, []byte(doc)); err != nil {
		t.Fatal(err)
	}
	if err := ValidateDoc(types.TypePage, []byte(`{"__rowLayout":[]}`)); !errors.Is(err, ErrInvalidDoc) {
		t.Fatalf("a row layout that is not an object must be rejected: %v", err)
	}
}

func TestReaderLimits(t *testing.T) {
	mf := goodManifest("drift/tasks")

	t.Run("too many assets", func(t *testing.T) {
		entries := []zipEntry{{name: "manifest.json", data: mf}, {name: "doc.json", data: []byte(tasksDoc)}}
		for i := 0; i <= MaxAssets; i++ {
			entries = append(entries, zipEntry{name: fmt.Sprintf("assets/%s.bin", shaOf([]byte(fmt.Sprint(i))))})
		}
		if _, err := read(rawZip(t, entries...)); !errors.Is(err, ErrTooManyAssets) {
			t.Fatalf("error = %v", err)
		}
	})
	t.Run("exactly the maximum number of assets is fine", func(t *testing.T) {
		entries := []zipEntry{{name: "manifest.json", data: mf}, {name: "doc.json", data: []byte(tasksDoc)}}
		for i := 0; i < MaxAssets; i++ {
			entries = append(entries, zipEntry{name: fmt.Sprintf("assets/%s.bin", shaOf([]byte(fmt.Sprint(i))))})
		}
		got, err := read(rawZip(t, entries...))
		if err != nil || len(got.Assets) != MaxAssets {
			t.Fatalf("err=%v", err)
		}
	})
	t.Run("declared size beyond the uncompressed limit", func(t *testing.T) {
		// Headers announce 2 x 600 MB; the reader must refuse before reading anything.
		var buf bytes.Buffer
		zw := zip.NewWriter(&buf)
		for _, name := range []string{"manifest.json", "doc.json"} {
			w, err := zw.CreateRaw(&zip.FileHeader{Name: name, Method: zip.Store, CompressedSize64: 0, UncompressedSize64: 600 << 20})
			if err != nil {
				t.Fatal(err)
			}
			_ = w
		}
		zw.Close()
		if _, err := read(buf.Bytes()); !errors.Is(err, ErrTooLarge) {
			t.Fatalf("error = %v", err)
		}
	})
	t.Run("oversized doc", func(t *testing.T) {
		big := []byte(`{"sections":[],"viewSettings":{},"tasks":[{"title":"` + string(bytes.Repeat([]byte("a"), MaxDocBytes)) + `"}]}`)
		data := rawZip(t, zipEntry{name: "manifest.json", data: mf}, zipEntry{name: "doc.json", data: big, method: zip.Deflate})
		if _, err := read(data); !errors.Is(err, ErrTooLarge) {
			t.Fatalf("error = %v", err)
		}
	})
	t.Run("oversized JSON file", func(t *testing.T) {
		big := append([]byte(`{"format":"drift/tasks","version":1,"doc":`), bytes.Repeat([]byte(" "), MaxDocBytes+MaxManifest)...)
		if _, err := read(big); !errors.Is(err, ErrTooLarge) {
			t.Fatalf("error = %v", err)
		}
	})
}

func TestAssetOpenDetectsTampering(t *testing.T) {
	content := []byte("the real bytes")
	sha := shaOf(content)
	mf := goodManifest("drift/page")
	doc := []byte(`{}`)

	open := func(name string, body []byte) error {
		got, err := read(rawZip(t, zipEntry{name: "manifest.json", data: mf}, zipEntry{name: "doc.json", data: doc}, zipEntry{name: name, data: body}))
		if err != nil {
			t.Fatal(err)
		}
		rc, err := got.Assets[0].Open()
		if err != nil {
			t.Fatal(err)
		}
		defer rc.Close()
		_, err = io.Copy(io.Discard, rc)
		return err
	}

	if err := open("assets/"+sha+".bin", content); err != nil {
		t.Fatalf("intact asset: %v", err)
	}
	if err := open("assets/"+sha+".bin", []byte("other bytes!!!")); !errors.Is(err, ErrAssetHash) {
		t.Fatalf("content under the wrong hash: %v", err)
	}
}

func TestReadJSON(t *testing.T) {
	sha := shaOf([]byte("x"))
	docs := map[string]string{
		"page":       `{"b1":{"type":"Paragraph","value":[],"meta":{"order":0}}}`,
		"tasks":      tasksDoc,
		"whiteboard": fmt.Sprintf(boardDoc, sha),
	}
	for typ, doc := range docs {
		t.Run(typ, func(t *testing.T) {
			in := fmt.Sprintf("\xef\xbb\xbf  \n{\"format\":\"drift/%s\",\"version\":1,\"meta\":{\"icon\":\"x\"},\"doc\":%s}", typ, doc)
			got, err := read([]byte(in))
			if err != nil {
				t.Fatal(err)
			}
			if got.Type != typ || len(got.Assets) != 0 {
				t.Errorf("type=%q assets=%d", got.Type, len(got.Assets))
			}
			assertJSONEqual(t, got.Doc, []byte(doc))
			assertJSONEqual(t, got.Meta, []byte(`{"icon":"x"}`))
		})
	}

	t.Run("meta is optional", func(t *testing.T) {
		got, err := read([]byte(`{"format":"drift/tasks","version":1,"doc":` + tasksDoc + `}`))
		if err != nil || string(got.Meta) != `{}` {
			t.Fatalf("meta=%s err=%v", got.Meta, err)
		}
	})
	t.Run("missing doc", func(t *testing.T) {
		if _, err := read([]byte(`{"format":"drift/tasks","version":1}`)); !errors.Is(err, ErrMissingEntry) {
			t.Fatalf("error = %v", err)
		}
	})
	t.Run("wrong format and version", func(t *testing.T) {
		if _, err := read([]byte(`{"format":"x/y","version":1,"doc":{}}`)); !errors.Is(err, ErrUnsupportedFormat) {
			t.Fatalf("error = %v", err)
		}
		if _, err := read([]byte(`{"format":"drift/tasks","version":9,"doc":` + tasksDoc + `}`)); !errors.Is(err, ErrUnsupportedVer) {
			t.Fatalf("error = %v", err)
		}
	})
	t.Run("broken JSON", func(t *testing.T) {
		if _, err := read([]byte(`{"format": `)); !errors.Is(err, ErrInvalidManifest) {
			t.Fatalf("error = %v", err)
		}
	})
}
