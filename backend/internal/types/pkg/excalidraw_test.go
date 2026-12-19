// @file excalidraw_test.go
// @description Tests the .excalidraw import: elements keep their order, embedded images become deduplicated asset references.
package pkg

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"strings"
	"testing"
)

// pngLike returns bytes that start like a PNG and differ by seed; the importer does not decode images.
func pngLike(seed byte) []byte {
	return append([]byte("\x89PNG\r\n\x1a\n"), bytes.Repeat([]byte{seed}, 40)...)
}

func dataURL(mime string, b []byte) string {
	return "data:" + mime + ";base64," + base64.StdEncoding.EncodeToString(b)
}

func sceneWithTwoImages() (scene string, a, b []byte) {
	a, b = pngLike(1), pngLike(2)
	scene = fmt.Sprintf(`{
	  "type": "excalidraw", "version": 2, "source": "https://excalidraw.com",
	  "elements": [
	    {"id": "z-first", "type": "rectangle", "x": 0, "y": 0},
	    {"id": "img-a", "type": "image", "fileId": "file-a", "x": 10, "y": 10},
	    {"id": "img-b", "type": "image", "fileId": "file-b", "x": 90, "y": 10},
	    {"id": "a-last", "type": "ellipse", "x": 5, "y": 5}
	  ],
	  "appState": {"viewBackgroundColor": "#ffffff", "gridSize": null},
	  "files": {
	    "file-a": {"mimeType": "image/png", "id": "file-a", "dataURL": %q, "created": 1700000000000},
	    "file-b": {"mimeType": "image/jpeg", "id": "file-b", "dataURL": %q, "created": 1700000000001}
	  }
	}`, dataURL("image/png", a), dataURL("image/jpeg", b))
	return scene, a, b
}

func TestImportExcalidrawWithTwoImages(t *testing.T) {
	scene, imgA, imgB := sceneWithTwoImages()
	pkg, err := ImportExcalidraw(strings.NewReader(scene))
	if err != nil {
		t.Fatal(err)
	}
	if pkg.Type != "whiteboard" {
		t.Fatalf("type %q", pkg.Type)
	}

	var doc struct {
		Elements map[string]json.RawMessage `json:"elements"`
		AppState map[string]any             `json:"appState"`
		Files    map[string]struct {
			MimeType string  `json:"mimeType"`
			Asset    string  `json:"asset"`
			Created  float64 `json:"created"`
		} `json:"files"`
	}
	if err := json.Unmarshal(pkg.Doc, &doc); err != nil {
		t.Fatal(err)
	}
	if len(doc.Elements) != 4 || doc.AppState["viewBackgroundColor"] != "#ffffff" {
		t.Errorf("elements=%d appState=%v", len(doc.Elements), doc.AppState)
	}
	wantRefs := map[string]string{"file-a": "asset:" + shaOf(imgA), "file-b": "asset:" + shaOf(imgB)}
	for id, want := range wantRefs {
		if got := doc.Files[id].Asset; got != want {
			t.Errorf("file %s refers to %q, want %q", id, got, want)
		}
	}
	if doc.Files["file-a"].MimeType != "image/png" || doc.Files["file-a"].Created != 1700000000000 {
		t.Errorf("file metadata lost: %+v", doc.Files["file-a"])
	}

	// Drawing (z-)order survives: elements stay in array order in the JSON text.
	text := string(pkg.Doc)
	order := []string{`"z-first"`, `"img-a"`, `"img-b"`, `"a-last"`}
	last := -1
	for _, id := range order {
		i := strings.Index(text, id)
		if i <= last {
			t.Fatalf("element %s is out of order in %s", id, text)
		}
		last = i
	}

	if len(pkg.Assets) != 2 {
		t.Fatalf("%d assets, want 2", len(pkg.Assets))
	}
	byHash := map[string]Asset{}
	for _, a := range pkg.Assets {
		byHash[a.SHA256] = a
		rc, err := a.Open()
		if err != nil {
			t.Fatal(err)
		}
		body, err := io.ReadAll(rc)
		if err != nil {
			t.Fatalf("asset %s: %v", a.SHA256, err)
		}
		if shaOf(body) != a.SHA256 || int64(len(body)) != a.Size {
			t.Errorf("asset %s content mismatch", a.SHA256)
		}
	}
	if byHash[shaOf(imgA)].Ext != "png" || byHash[shaOf(imgB)].Ext != "jpg" {
		t.Errorf("extensions: %v / %v", byHash[shaOf(imgA)].Ext, byHash[shaOf(imgB)].Ext)
	}

	// The result is a valid package: it writes, and reads back identically.
	d := Document{Type: pkg.Type, Meta: pkg.Meta, Doc: pkg.Doc}
	src := memSource{}
	for _, a := range pkg.Assets {
		d.Assets = append(d.Assets, AssetInfo{SHA256: a.SHA256, Ext: a.Ext, Size: a.Size})
		rc, _ := a.Open()
		src[a.SHA256], _ = io.ReadAll(rc)
	}
	back, err := read(build(t, sample{doc: d, source: src}))
	if err != nil || !bytes.Equal(back.Doc, pkg.Doc) || len(back.Assets) != 2 {
		t.Fatalf("round trip failed: %v", err)
	}
}

func TestImportExcalidrawDeduplicatesIdenticalImages(t *testing.T) {
	img := pngLike(9)
	scene := fmt.Sprintf(`{"type":"excalidraw","elements":[{"id":"a","type":"image"}],"files":{"f1":{"mimeType":"image/png","dataURL":%q},"f2":{"mimeType":"image/png","dataURL":%q}}}`,
		dataURL("image/png", img), dataURL("image/png", img))
	pkg, err := ImportExcalidraw(strings.NewReader(scene))
	if err != nil {
		t.Fatal(err)
	}
	if len(pkg.Assets) != 1 || strings.Count(string(pkg.Doc), "asset:"+shaOf(img)) != 2 {
		t.Fatalf("assets=%d doc=%s", len(pkg.Assets), pkg.Doc)
	}
}

func TestImportExcalidrawMinimalScene(t *testing.T) {
	pkg, err := ImportExcalidraw(strings.NewReader(`{"elements":[]}`))
	if err != nil {
		t.Fatal(err)
	}
	if string(pkg.Doc) != `{"elements":{},"appState":{},"files":{}}` || len(pkg.Assets) != 0 {
		t.Fatalf("doc=%s", pkg.Doc)
	}
}

func TestImportExcalidrawRejects(t *testing.T) {
	tests := []struct {
		name, scene string
		want        error
	}{
		{"not JSON", `nope`, ErrInvalidDoc},
		{"no elements", `{"type":"excalidraw"}`, ErrInvalidDoc},
		{"other scene type", `{"type":"excalidraw/clipboard","elements":[]}`, ErrUnsupportedFormat},
		{"element without id", `{"elements":[{"type":"rectangle"}]}`, ErrInvalidDoc},
		{"duplicate element id", `{"elements":[{"id":"a","type":"rectangle"},{"id":"a","type":"ellipse"}]}`, ErrInvalidDoc},
		{"element without type", `{"elements":[{"id":"a"}]}`, ErrInvalidDoc},
		{"file is not a data URL", `{"elements":[],"files":{"f":{"dataURL":"https://example.com/x.png"}}}`, ErrInvalidDoc},
		{"data URL without base64", `{"elements":[],"files":{"f":{"dataURL":"data:image/png,abc"}}}`, ErrInvalidDoc},
		{"broken base64", `{"elements":[],"files":{"f":{"dataURL":"data:image/png;base64,@@@"}}}`, ErrInvalidDoc},
		{"empty image", `{"elements":[],"files":{"f":{"dataURL":"data:image/png;base64,"}}}`, ErrInvalidDoc},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			if _, err := ImportExcalidraw(strings.NewReader(tc.scene)); !errors.Is(err, tc.want) {
				t.Fatalf("error = %v, want %v", err, tc.want)
			}
		})
	}

	t.Run("too many images", func(t *testing.T) {
		var files []string
		for i := 0; i <= MaxAssets; i++ {
			files = append(files, fmt.Sprintf(`"f%d":{"dataURL":%q}`, i, dataURL("image/png", []byte(fmt.Sprintf("image %d", i)))))
		}
		scene := `{"elements":[],"files":{` + strings.Join(files, ",") + `}}`
		if _, err := ImportExcalidraw(strings.NewReader(scene)); !errors.Is(err, ErrTooManyAssets) {
			t.Fatalf("error = %v", err)
		}
	})
}
