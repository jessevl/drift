// @file pages_test.go
// @description Tests the page folder (.dpages) package: round trip of a two-level tree, exact size, shared assets, ids and names, and hostile or broken trees.
package pkg

import (
	"archive/zip"
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"testing"

	"drift/internal/types"
)

const (
	idIndex  = "aaaaaaaaaaaaaaa"
	idFolder = "bbbbbbbbbbbbbbb"
	idQ1     = "ccccccccccccccc"
	idQ2     = "ddddddddddddddd"
	idQ2F    = "eeeeeeeeeeeeeee"
	idWeek   = "fffffffffffffff"
)

func treeDoc(text string) json.RawMessage {
	return json.RawMessage(`{"b":{"type":"Paragraph","value":[{"text":"` + text + `"}],"meta":{"order":0}}}`)
}

// folderDoc is a two-level page folder: Q1 (a leaf) and Q2 (with Week 1 below it).
func folderDoc() Document {
	return Document{
		Type: types.TypePage, Doc: treeDoc("index"), ID: idIndex, Folder: idFolder,
		Pages: []Page{
			{ID: idQ1, Name: "Q1", Doc: treeDoc("q1")},
			{ID: idQ2, Folder: idQ2F, Name: "Q2: plan/2026", Doc: treeDoc("q2"), Children: []Page{
				{ID: idWeek, Name: "Week 1", Doc: treeDoc("week")},
			}},
		},
	}
}

func writeDoc(t *testing.T, d Document, src AssetSource) []byte {
	t.Helper()
	var buf bytes.Buffer
	if err := Write(&buf, d, src); err != nil {
		t.Fatalf("write: %v", err)
	}
	return buf.Bytes()
}

func entryNames(t *testing.T, data []byte) []string {
	t.Helper()
	zr, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		t.Fatal(err)
	}
	var names []string
	for _, f := range zr.File {
		if f.Method != zip.Store {
			t.Errorf("%s is not stored", f.Name)
		}
		names = append(names, f.Name)
	}
	return names
}

func TestPageFolderPackageRoundTripsAndSizeIsExact(t *testing.T) {
	d := folderDoc()
	data := writeDoc(t, d, nil)
	size, err := Size(d)
	if err != nil || size != int64(len(data)) {
		t.Fatalf("Size = %d, %v; the package has %d bytes", size, err, len(data))
	}

	want := []string{
		"manifest.json", "doc.json",
		"pages/1-q1/manifest.json", "pages/1-q1/doc.json",
		"pages/2-q2-plan-2026/manifest.json", "pages/2-q2-plan-2026/doc.json",
		"pages/2-q2-plan-2026/pages/1-week-1/manifest.json", "pages/2-q2-plan-2026/pages/1-week-1/doc.json",
	}
	if got := entryNames(t, data); strings.Join(got, ",") != strings.Join(want, ",") {
		t.Errorf("entries = %v\nwant      %v", got, want)
	}

	p, err := ReadTree(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		t.Fatal(err)
	}
	tree := p.Tree
	if tree == nil || tree.ID != idIndex || tree.Folder != idFolder || string(tree.Doc) != string(treeDoc("index")) {
		t.Fatalf("root = %+v", tree)
	}
	if len(tree.Children) != 2 || tree.Children[0].Name != "Q1" || tree.Children[1].Name != "Q2: plan/2026" {
		t.Fatalf("children = %+v", tree.Children)
	}
	q2 := tree.Children[1]
	if q2.ID != idQ2 || q2.Folder != idQ2F || len(q2.Children) != 1 || q2.Children[0].ID != idWeek || q2.Children[0].Folder != "" {
		t.Errorf("Q2 = %+v", q2)
	}
	if string(q2.Children[0].Doc) != string(treeDoc("week")) {
		t.Errorf("Week 1 doc = %s", q2.Children[0].Doc)
	}
}

func TestPlainReadRefusesSubpagesAndAPlainPageStaysPlain(t *testing.T) {
	data := writeDoc(t, folderDoc(), nil)
	if _, err := Read(bytes.NewReader(data), int64(len(data))); !errors.Is(err, ErrUnexpectedEntry) {
		t.Errorf("Read of a page folder package = %v, want ErrUnexpectedEntry (.dpage packages hold one page)", err)
	}

	plain := Document{Type: types.TypePage, Doc: treeDoc("x")}
	data = writeDoc(t, plain, nil)
	if names := entryNames(t, data); strings.Join(names, ",") != "manifest.json,doc.json" {
		t.Errorf("a plain page package has %v", names)
	}
	// A plain page package is also a page folder with only its index.
	p, err := ReadTree(bytes.NewReader(data), int64(len(data)))
	if err != nil || p.Tree == nil || len(p.Tree.Children) != 0 || p.Tree.ID != "" {
		t.Errorf("ReadTree of a plain package = %+v, %v", p, err)
	}
	if _, err := ReadTree(strings.NewReader(`{"format":"drift/page","version":1,"doc":{}}`), 47); !errors.Is(err, ErrUnrecognized) {
		t.Errorf("ReadTree of JSON = %v, want ErrUnrecognized", err)
	}
}

func TestPageFolderSharesOneAssetsDirectory(t *testing.T) {
	a, b := []byte("first image"), []byte("second image")
	shaA, shaB := shaOf(a), shaOf(b)
	d := folderDoc()
	d.Assets = []AssetInfo{{SHA256: shaA, Ext: "png", Size: int64(len(a))}, {SHA256: shaB, Ext: "png", Size: int64(len(b))}, {SHA256: shaA, Ext: "png", Size: int64(len(a))}}
	data := writeDoc(t, d, memSource{shaA: a, shaB: b})
	if size, _ := Size(d); size != int64(len(data)) {
		t.Errorf("Size = %d, package = %d", size, len(data))
	}
	n := 0
	for _, name := range entryNames(t, data) {
		if strings.HasPrefix(name, "assets/") {
			n++
		} else if strings.Contains(name, "assets") {
			t.Errorf("assets inside a page: %s", name)
		}
	}
	if n != 2 {
		t.Errorf("%d asset entries, want 2 (shared, deduplicated)", n)
	}
	p, err := ReadTree(bytes.NewReader(data), int64(len(data)))
	if err != nil || len(p.Assets) != 2 {
		t.Fatalf("assets = %d, %v", len(p.Assets), err)
	}
}

func TestPageFolderLimits(t *testing.T) {
	deep := Page{ID: idQ1, Name: "leaf", Doc: treeDoc("x")}
	for i := 0; i < MaxDepth; i++ {
		deep = Page{Name: fmt.Sprint("level", i), Doc: treeDoc("x"), Children: []Page{deep}}
	}
	d := Document{Type: types.TypePage, Doc: treeDoc("x"), Folder: idFolder, Pages: []Page{deep}}
	if _, err := Size(d); !errors.Is(err, ErrTooDeep) {
		t.Errorf("a tree %d levels deep: %v, want ErrTooDeep", MaxDepth+1, err)
	}

	many := Document{Type: types.TypePage, Doc: treeDoc("x"), Folder: idFolder}
	for i := 0; i <= MaxPages; i++ {
		many.Pages = append(many.Pages, Page{Name: "p", Doc: treeDoc("x")})
	}
	if _, err := Size(many); !errors.Is(err, ErrTooManyPages) {
		t.Errorf("too many pages: %v, want ErrTooManyPages", err)
	}

	if _, err := Size(Document{Type: types.TypePage, Doc: treeDoc("x"), Pages: []Page{{Name: "p", Doc: treeDoc("x")}}}); err == nil {
		t.Error("subpages without a folder id should be refused")
	}
}

// zipOf builds a package from raw entries, for hostile layouts the writer cannot make.
func treeZip(t *testing.T, entries ...[2]string) []byte {
	t.Helper()
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	for _, e := range entries {
		w, err := zw.CreateHeader(&zip.FileHeader{Name: e[0], Method: zip.Store})
		if err != nil {
			t.Fatal(err)
		}
		w.Write([]byte(e[1]))
	}
	zw.Close()
	return buf.Bytes()
}

func TestPageFolderRejectsBrokenTrees(t *testing.T) {
	mf := `{"format":"drift/page","version":1,"meta":{}}`
	sub := `{"format":"drift/page","version":1,"meta":{},"name":"Sub"}`
	tasks := `{"format":"drift/tasks","version":1,"meta":{},"name":"Sub"}`
	root := [][2]string{{"manifest.json", mf}, {"doc.json", "{}"}}
	cases := map[string]struct {
		extra [][2]string
		want  error
	}{
		"missing sub doc":      {[][2]string{{"pages/1-a/manifest.json", sub}}, ErrMissingEntry},
		"missing sub manifest": {[][2]string{{"pages/1-a/doc.json", "{}"}}, ErrMissingEntry},
		"orphan nested page":   {[][2]string{{"pages/1-a/pages/1-b/manifest.json", sub}, {"pages/1-a/pages/1-b/doc.json", "{}"}}, ErrMissingEntry},
		"bad directory name":   {[][2]string{{"pages/a/manifest.json", sub}, {"pages/a/doc.json", "{}"}}, ErrUnexpectedEntry},
		"extra file":           {[][2]string{{"pages/1-a/notes.txt", "x"}}, ErrUnexpectedEntry},
		"traversal":            {[][2]string{{"pages/../x/manifest.json", sub}}, ErrPathTraversal},
		"duplicate":            {[][2]string{{"pages/1-a/manifest.json", sub}, {"pages/1-a/manifest.json", sub}, {"pages/1-a/doc.json", "{}"}}, ErrDuplicateEntry},
		"assets in a page":     {[][2]string{{"pages/1-a/assets/x.png", "x"}}, ErrUnexpectedEntry},
		"a subpage needs name": {[][2]string{{"pages/1-a/manifest.json", mf}, {"pages/1-a/doc.json", "{}"}}, ErrInvalidManifest},
		"subpage not a page":   {[][2]string{{"pages/1-a/manifest.json", tasks}, {"pages/1-a/doc.json", "{}"}}, ErrUnsupportedFormat},
		"bad subpage doc":      {[][2]string{{"pages/1-a/manifest.json", sub}, {"pages/1-a/doc.json", "[]"}}, ErrInvalidDoc},
	}
	for name, c := range cases {
		t.Run(name, func(t *testing.T) {
			data := treeZip(t, append(append([][2]string{}, root...), c.extra...)...)
			if _, err := ReadTree(bytes.NewReader(data), int64(len(data))); !errors.Is(err, c.want) {
				t.Errorf("err = %v, want %v", err, c.want)
			}
		})
	}
}

func TestPageFolderKeepsOnlyValidAndUniqueIds(t *testing.T) {
	root := `{"format":"drift/page","version":1,"meta":{},"id":"` + idIndex + `","folder":"` + idFolder + `"}`
	subA := `{"format":"drift/page","version":1,"meta":{},"name":"A","id":"` + idIndex + `"}` // duplicates the root's id
	subB := `{"format":"drift/page","version":1,"meta":{},"name":"B","id":"NOT AN ID"}`       // not an id
	subC := `{"format":"drift/page","version":1,"meta":{},"name":"C","id":"` + idQ1 + `"}`    // fine
	data := treeZip(t, [2]string{"manifest.json", root}, [2]string{"doc.json", "{}"},
		[2]string{"pages/10-c/manifest.json", subC}, [2]string{"pages/10-c/doc.json", "{}"},
		[2]string{"pages/2-b/manifest.json", subB}, [2]string{"pages/2-b/doc.json", "{}"},
		[2]string{"pages/1-a/manifest.json", subA}, [2]string{"pages/1-a/doc.json", "{}"})
	p, err := ReadTree(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		t.Fatal(err)
	}
	var got []string
	for _, c := range p.Tree.Children {
		got = append(got, c.Name+":"+c.ID)
	}
	// Ordered by the number in the directory name (10 after 2), not by the text.
	if want := "A: B: C:" + idQ1; strings.Join(got, " ") != want {
		t.Errorf("children = %q, want %q", strings.Join(got, " "), want)
	}
}
