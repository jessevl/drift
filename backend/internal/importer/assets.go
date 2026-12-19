// @file assets.go
// @description The set of files an import will store as blobs: Planneer attachments read from disk and images that were embedded in whiteboard scenes, deduplicated by content hash.
// Used by: convert.go, run.go.
//
// Files are hashed while planning (streamed, so memory does not grow with their size) and stored later, once the
// target workspace exists. A dry run only needs the hashes.
package importer

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"image"
	_ "image/gif" // decoders for DecodeConfig
	_ "image/jpeg"
	_ "image/png"
	"io"
	"mime"
	"os"
	"path/filepath"
	"sort"
	"strings"

	_ "golang.org/x/image/webp"

	"drift/internal/thumbs"
)

// asset is one blob to store.
type asset struct {
	SHA    string
	Mime   string
	Size   int64
	Width  int
	Height int
	path   string // a file on disk, or
	data   []byte // bytes in memory
}

func (a *asset) open() (io.ReadCloser, error) {
	if a.path != "" {
		return os.Open(a.path)
	}
	return io.NopCloser(bytes.NewReader(a.data)), nil
}

// assetSet holds the assets of one import by hash.
type assetSet struct {
	bySHA  map[string]*asset
	byPath map[string]*asset // a file read twice (two pages pointing at one stored file) is hashed once
}

func newAssetSet() *assetSet {
	return &assetSet{bySHA: map[string]*asset{}, byPath: map[string]*asset{}}
}

// mimeOf guesses a type from the file name; ingestion sniffs the bytes when this is empty.
func mimeOf(name string) string {
	t := mime.TypeByExtension(strings.ToLower(filepath.Ext(name)))
	if i := strings.IndexByte(t, ';'); i >= 0 {
		t = t[:i]
	}
	return t
}

// addFile hashes a stored file and returns its asset.
func (s *assetSet) addFile(path string) (*asset, error) {
	if a, ok := s.byPath[path]; ok {
		return a, nil
	}
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	h := sha256.New()
	size, err := io.Copy(h, f)
	if err != nil {
		return nil, fmt.Errorf("read %s: %w", filepath.Base(path), err)
	}
	sha := hex.EncodeToString(h.Sum(nil))
	a, ok := s.bySHA[sha]
	if !ok {
		a = &asset{SHA: sha, Size: size, Mime: mimeOf(path), path: path}
		if _, err := f.Seek(0, io.SeekStart); err == nil {
			done := thumbs.HoldCodecs() // the AVIF and HEIC header readers start a WebAssembly runtime
			if cfg, _, derr := image.DecodeConfig(f); derr == nil {
				a.Width, a.Height = cfg.Width, cfg.Height
			}
			done()
		}
		s.bySHA[sha] = a
	}
	s.byPath[path] = a
	return a, nil
}

// addBytes registers bytes held in memory (an image from a whiteboard scene).
func (s *assetSet) addBytes(sha string, data []byte, mimeType string) *asset {
	if a, ok := s.bySHA[sha]; ok {
		return a
	}
	a := &asset{SHA: sha, Size: int64(len(data)), Mime: mimeType, data: data}
	s.bySHA[sha] = a
	return a
}

// sorted returns the assets in hash order, so storing them is deterministic.
func (s *assetSet) sorted() []*asset {
	out := make([]*asset, 0, len(s.bySHA))
	for _, a := range s.bySHA {
		out = append(out, a)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].SHA < out[j].SHA })
	return out
}
