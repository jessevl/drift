// @file roundtrip_test.go
// @description Round-trip tests: write then read gives the same document, meta and assets, and Size() equals the bytes written.
package pkg

import (
	"archive/zip"
	"bytes"
	"encoding/json"
	"io"
	"sort"
	"testing"

	"drift/internal/types"
)

var nativeTypes = []string{types.TypePage, types.TypeTasks, types.TypeWhiteboard}

func TestRoundTrip(t *testing.T) {
	for _, typ := range nativeTypes {
		for _, assets := range []int{0, 1, 4, 9} {
			t.Run(typ+"/"+string(rune('0'+assets))+" assets", func(t *testing.T) {
				s := sampleFor(t, typ, assets)
				data := build(t, s)

				got, err := read(data)
				if err != nil {
					t.Fatalf("Read: %v", err)
				}
				if got.Type != typ {
					t.Errorf("type %q, want %q", got.Type, typ)
				}
				if !bytes.Equal(got.Doc, s.doc.Doc) {
					t.Errorf("doc changed:\n got %s\nwant %s", got.Doc, s.doc.Doc)
				}
				assertJSONEqual(t, got.Meta, s.doc.Meta)

				if len(got.Assets) != len(s.doc.Assets) || (assets > 0 && len(got.Assets) == 0) {
					t.Fatalf("%d assets, want %d", len(got.Assets), len(s.doc.Assets))
				}
				var wantSHAs, gotSHAs []string
				for _, a := range s.doc.Assets {
					wantSHAs = append(wantSHAs, a.SHA256)
				}
				for _, a := range got.Assets {
					gotSHAs = append(gotSHAs, a.SHA256)
					rc, err := a.Open()
					if err != nil {
						t.Fatal(err)
					}
					body, err := io.ReadAll(rc) // also verifies the hash and size
					rc.Close()
					if err != nil {
						t.Fatalf("asset %s: %v", a.SHA256, err)
					}
					if !bytes.Equal(body, s.source[a.SHA256]) || int64(len(body)) != a.Size {
						t.Errorf("asset %s bytes differ", a.SHA256)
					}
				}
				sort.Strings(wantSHAs)
				sort.Strings(gotSHAs)
				if !equalStrings(wantSHAs, gotSHAs) {
					t.Errorf("asset hashes %v, want %v", gotSHAs, wantSHAs)
				}

				size, err := Size(s.doc)
				if err != nil {
					t.Fatal(err)
				}
				if size != int64(len(data)) {
					t.Errorf("Size() = %d, Write produced %d bytes", size, len(data))
				}
			})
		}
	}
}

func TestPackageIsAnUncompressedZipWithTheDocumentedLayout(t *testing.T) {
	s := sampleFor(t, types.TypePage, 2)
	data := build(t, s)
	zr, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		t.Fatal(err)
	}
	names := []string{}
	for _, f := range zr.File {
		names = append(names, f.Name)
		if f.Method != zip.Store {
			t.Errorf("%s is compressed (method %d)", f.Name, f.Method)
		}
		if !f.Modified.IsZero() && f.Modified.Year() > 1980 {
			t.Errorf("%s carries a timestamp, packages must be reproducible", f.Name)
		}
	}
	if names[0] != "manifest.json" || names[1] != "doc.json" || len(names) != 4 {
		t.Fatalf("unexpected entries %v", names)
	}
	rc, _ := zr.File[0].Open()
	var mf map[string]any
	json.NewDecoder(rc).Decode(&mf)
	if mf["format"] != "drift/page" || mf["version"] != float64(1) {
		t.Errorf("manifest %v", mf)
	}
}

func TestWriteIsDeterministic(t *testing.T) {
	s := sampleFor(t, types.TypeWhiteboard, 5)
	// Asset order in the document must not matter.
	shuffled := s
	shuffled.doc.Assets = append([]AssetInfo(nil), s.doc.Assets...)
	for i, j := 0, len(shuffled.doc.Assets)-1; i < j; i, j = i+1, j-1 {
		shuffled.doc.Assets[i], shuffled.doc.Assets[j] = shuffled.doc.Assets[j], shuffled.doc.Assets[i]
	}
	if !bytes.Equal(build(t, s), build(t, shuffled)) {
		t.Fatal("same content produced different bytes")
	}
}

func TestDuplicateAssetsAreWrittenOnce(t *testing.T) {
	s := sampleFor(t, types.TypePage, 1)
	s.doc.Assets = append(s.doc.Assets, s.doc.Assets[0])
	got, err := read(build(t, s))
	if err != nil || len(got.Assets) != 1 {
		t.Fatalf("assets=%v err=%v", got, err)
	}
	if size, _ := Size(s.doc); size != int64(len(build(t, s))) {
		t.Fatal("Size() disagrees when assets repeat")
	}
}

func TestReadsCompressedZipsMadeByOtherTools(t *testing.T) {
	s := sampleFor(t, types.TypeTasks, 0)
	data := rawZip(t,
		zipEntry{name: "manifest.json", data: goodManifest("drift/tasks"), method: zip.Deflate},
		zipEntry{name: "doc.json", data: []byte(s.doc.Doc), method: zip.Deflate},
		zipEntry{name: "assets/"}, // directory entry
	)
	if _, err := read(data); err != nil {
		t.Fatal(err)
	}
}

func TestWriteErrors(t *testing.T) {
	s := sampleFor(t, types.TypePage, 1)

	t.Run("not a native type", func(t *testing.T) {
		bad := s
		bad.doc.Type = types.TypeFile
		if err := Write(io.Discard, bad.doc, bad.source); err == nil {
			t.Fatal("expected an error")
		}
		if _, err := Size(bad.doc); err == nil {
			t.Fatal("Size should reject it too")
		}
	})
	t.Run("source size differs from announced size", func(t *testing.T) {
		bad := s
		bad.doc.Assets = []AssetInfo{{SHA256: s.doc.Assets[0].SHA256, Ext: "png", Size: s.doc.Assets[0].Size + 1}}
		if err := Write(io.Discard, bad.doc, bad.source); err == nil {
			t.Fatal("a wrong size would make Content-Length lie")
		}
	})
	t.Run("missing blob", func(t *testing.T) {
		if err := Write(io.Discard, s.doc, memSource{}); err == nil {
			t.Fatal("expected an error")
		}
	})
	t.Run("invalid asset descriptors", func(t *testing.T) {
		for _, a := range []AssetInfo{{SHA256: "zz", Ext: "png"}, {SHA256: s.doc.Assets[0].SHA256, Ext: "../x"}, {SHA256: s.doc.Assets[0].SHA256, Ext: "png", Size: -1}} {
			bad := s.doc
			bad.Assets = []AssetInfo{a}
			if _, err := Size(bad); err == nil {
				t.Errorf("accepted %+v", a)
			}
		}
	})
	t.Run("too many assets", func(t *testing.T) {
		bad := s.doc
		for i := 0; i <= MaxAssets; i++ {
			bad.Assets = append(bad.Assets, AssetInfo{SHA256: shaOf([]byte{byte(i), byte(i >> 8)}), Ext: "bin"})
		}
		if _, err := Size(bad); err == nil {
			t.Fatal("expected ErrTooManyAssets")
		}
	})
}

func assertJSONEqual(t *testing.T, got, want json.RawMessage) {
	t.Helper()
	var g, w any
	if err := json.Unmarshal(got, &g); err != nil {
		t.Fatalf("got %s: %v", got, err)
	}
	if err := json.Unmarshal(want, &w); err != nil {
		t.Fatal(err)
	}
	gb, _ := json.Marshal(g)
	wb, _ := json.Marshal(w)
	if !bytes.Equal(gb, wb) {
		t.Errorf("JSON differs:\n got %s\nwant %s", got, want)
	}
}

func equalStrings(a, b []string) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if a[i] != b[i] {
			return false
		}
	}
	return true
}
