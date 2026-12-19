// @file testdata_test.go
// @description Shared fixtures for the package tests: sample documents per type, a fake asset source, and helpers that build well-formed and hostile archives.
package pkg

import (
	"archive/zip"
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"testing"

	"drift/internal/types"
)

const (
	pageDoc  = `{"b1":{"id":"b1","type":"Paragraph","value":[{"id":"e1","type":"paragraph","children":[{"text":"Hello"}]}],"meta":{"order":0,"depth":0}},"b2":{"id":"b2","type":"Image","value":[{"props":{"src":"asset:%s"}}],"meta":{"order":1,"depth":0}}}`
	tasksDoc = `{"sections":[{"id":"s1","name":"Today"}],"viewSettings":{"mode":"list"},"tasks":[{"id":"t1","title":"Buy milk","completed":false},{"id":"t2","title":"Call mom"}]}`
	boardDoc = `{"elements":{"r1":{"id":"r1","type":"rectangle","x":1,"y":2},"i1":{"id":"i1","type":"image","fileId":"f1"}},"appState":{"viewBackgroundColor":"#fff"},"files":{"f1":{"mimeType":"image/png","asset":"asset:%s"}}}`
)

// memSource is an AssetSource over in-memory blobs.
type memSource map[string][]byte

func (m memSource) Open(sha string) (io.ReadCloser, int64, string, error) {
	b, ok := m[sha]
	if !ok {
		return nil, 0, "", fmt.Errorf("no blob %s", sha)
	}
	return io.NopCloser(bytes.NewReader(b)), int64(len(b)), "application/octet-stream", nil
}

func shaOf(b []byte) string {
	sum := sha256.Sum256(b)
	return hex.EncodeToString(sum[:])
}

// blob returns some bytes (varying with seed) and their hash.
func blob(seed byte, n int) ([]byte, string) {
	b := bytes.Repeat([]byte{seed, seed + 1, 0, 255}, n/4+1)[:n]
	return b, shaOf(b)
}

type sample struct {
	doc    Document
	source memSource
}

// sampleFor builds a document of the type, with `assets` distinct blobs of various sizes (including empty).
func sampleFor(t testing.TB, itemType string, assets int) sample {
	t.Helper()
	src := memSource{}
	var infos []AssetInfo
	var firstSHA string
	for i := 0; i < assets; i++ {
		size := []int{0, 1, 5000, 123457}[i%4]
		b, sha := blob(byte(i*7+1), size)
		if _, dup := src[sha]; dup { // every empty blob hashes the same
			continue
		}
		src[sha] = b
		infos = append(infos, AssetInfo{SHA256: sha, Ext: []string{"png", "jpg", "pdf", "bin"}[i%4], Size: int64(size)})
		if i == 0 {
			firstSHA = sha
		}
	}
	if firstSHA == "" {
		firstSHA = shaOf([]byte("unused"))
	}

	var doc string
	switch itemType {
	case types.TypePage:
		doc = fmt.Sprintf(pageDoc, firstSHA)
	case types.TypeTasks:
		doc = tasksDoc
	case types.TypeWhiteboard:
		doc = fmt.Sprintf(boardDoc, firstSHA)
	}
	if assets == 0 { // no references without assets
		switch itemType {
		case types.TypePage:
			doc = `{"b1":{"type":"Paragraph","value":[],"meta":{"order":0}}}`
		case types.TypeWhiteboard:
			doc = `{"elements":{},"appState":{},"files":{}}`
		}
	}
	return sample{
		doc:    Document{Type: itemType, Meta: json.RawMessage(`{"icon":"📄","color":null,"cover":null,"tags":["a","b"]}`), Doc: json.RawMessage(doc), Assets: infos},
		source: src,
	}
}

// build writes s as a package.
func build(t testing.TB, s sample) []byte {
	t.Helper()
	var buf bytes.Buffer
	if err := Write(&buf, s.doc, s.source); err != nil {
		t.Fatalf("Write: %v", err)
	}
	return buf.Bytes()
}

// zipEntry is one raw entry for hostile archives.
type zipEntry struct {
	name   string
	data   []byte
	method uint16
}

// rawZip builds an archive from arbitrary entries, in order, with no validation.
func rawZip(t testing.TB, entries ...zipEntry) []byte {
	t.Helper()
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	for _, e := range entries {
		method := e.method
		if method == 0 {
			method = zip.Store
		}
		w, err := zw.CreateHeader(&zip.FileHeader{Name: e.name, Method: method})
		if err != nil {
			t.Fatal(err)
		}
		if _, err := w.Write(e.data); err != nil {
			t.Fatal(err)
		}
	}
	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func goodManifest(format string) []byte {
	return []byte(fmt.Sprintf(`{"format":%q,"version":1,"meta":{}}`, format))
}

func read(data []byte) (*Package, error) {
	return Read(bytes.NewReader(data), int64(len(data)))
}
