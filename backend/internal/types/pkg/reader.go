// @file reader.go
// @description Reads a native package (uncompressed or compressed zip) or a plain JSON file and validates it completely before returning.
// Used by: uploads, WebDAV PUT, importer.
package pkg

import (
	"archive/zip"
	"bytes"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime"
	"path"
	"regexp"
	"sort"
	"strings"

	"drift/internal/types"
)

var assetEntryPattern = regexp.MustCompile(`^assets/([0-9a-f]{64})\.([a-z0-9]{1,10})$`)

// Read decodes a package from r, which must hold size bytes. It accepts a zip or a plain JSON file
// {"format", "version", "meta", "doc"} and returns a typed error (test with errors.Is) when anything is wrong.
// Nothing is written anywhere; the caller ingests Package.Assets.
func Read(r io.ReaderAt, size int64) (*Package, error) {
	var head [4]byte
	n, _ := r.ReadAt(head[:], 0)
	switch {
	case n >= 2 && head[0] == 'P' && head[1] == 'K':
		return readZip(r, size, false)
	case n >= 1 && looksLikeJSON(r, size):
		return readJSON(r, size)
	}
	return nil, ErrUnrecognized
}

// looksLikeJSON skips leading whitespace and checks for an opening brace.
func looksLikeJSON(r io.ReaderAt, size int64) bool {
	buf := make([]byte, 64)
	n, _ := r.ReadAt(buf, 0)
	trimmed := bytes.TrimLeft(buf[:min(n, int(size))], " \t\r\n\xef\xbb\xbf")
	return len(trimmed) > 0 && trimmed[0] == '{'
}

func readJSON(r io.ReaderAt, size int64) (*Package, error) {
	if size > MaxDocBytes+MaxManifest {
		return nil, fmt.Errorf("%w: JSON file is %d bytes", ErrTooLarge, size)
	}
	data, err := io.ReadAll(io.NewSectionReader(r, 0, size))
	if err != nil {
		return nil, fmt.Errorf("pkg: read JSON: %w", err)
	}
	data = bytes.TrimPrefix(data, []byte("\xef\xbb\xbf")) // editors on Windows add a byte order mark
	var env struct {
		Format  string            `json:"format"`
		Version int               `json:"version"`
		Meta    json.RawMessage   `json:"meta"`
		Doc     json.RawMessage   `json:"doc"`
		Rows    []json.RawMessage `json:"rows"`
	}
	if err := json.Unmarshal(data, &env); err != nil {
		return nil, fmt.Errorf("%w: %v", ErrInvalidManifest, err)
	}
	def, meta, err := checkManifest(manifest{Format: env.Format, Version: env.Version, Meta: env.Meta})
	if err != nil {
		return nil, err
	}
	if len(env.Doc) == 0 {
		return nil, fmt.Errorf("%w: JSON file has no doc", ErrMissingEntry)
	}
	if len(env.Doc) > MaxDocBytes {
		return nil, fmt.Errorf("%w: doc is %d bytes", ErrTooLarge, len(env.Doc))
	}
	if err := ValidateDoc(def.Type, env.Doc); err != nil {
		return nil, err
	}
	p := &Package{Type: def.Type, Meta: meta, Doc: env.Doc}
	if len(env.Rows) > 0 {
		if def.Type != types.TypeBase {
			return nil, fmt.Errorf("%w: only a base has rows", ErrInvalidManifest)
		}
		var nd bytes.Buffer
		for _, row := range env.Rows {
			nd.Write(row)
			nd.WriteByte('\n')
		}
		p.Rows = func() (io.ReadCloser, error) { return io.NopCloser(bytes.NewReader(nd.Bytes())), nil }
	}
	return p, nil
}

// checkManifest validates format and version and normalises meta to an object.
func checkManifest(m manifest) (types.Def, json.RawMessage, error) {
	def, ok := types.ByFormat(m.Format)
	if !ok {
		return types.Def{}, nil, fmt.Errorf("%w: %q", ErrUnsupportedFormat, m.Format)
	}
	if m.Version != def.FormatVersion {
		return types.Def{}, nil, fmt.Errorf("%w: %s version %d (this server reads version %d)", ErrUnsupportedVer, m.Format, m.Version, def.FormatVersion)
	}
	meta := bytes.TrimSpace(m.Meta)
	if len(meta) == 0 || bytes.Equal(meta, []byte("null")) {
		return def, json.RawMessage(`{}`), nil
	}
	if meta[0] != '{' {
		return types.Def{}, nil, fmt.Errorf("%w: meta must be an object", ErrInvalidManifest)
	}
	return def, json.RawMessage(meta), nil
}

// ReadTree is Read for a page folder (".dpages") package: the index page's package plus a pages/ tree of subpages. It
// accepts a package without pages/ (a page folder that holds only its index) and returns Package.Tree. A plain JSON
// file is not a page folder package.
func ReadTree(r io.ReaderAt, size int64) (*Package, error) {
	var head [2]byte
	if n, _ := r.ReadAt(head[:], 0); n < 2 || head[0] != 'P' || head[1] != 'K' {
		return nil, ErrUnrecognized
	}
	return readZip(r, size, true)
}

func readZip(r io.ReaderAt, size int64, tree bool) (*Package, error) {
	zr, err := zip.NewReader(r, size)
	if err != nil && !errors.Is(err, zip.ErrInsecurePath) {
		return nil, fmt.Errorf("%w: %v", ErrUnrecognized, err)
	}

	var manifestFile, docFile, rowsFile *zip.File
	assetFiles := map[string]*zip.File{} // by sha
	pageFiles := map[string]*pageFile{}  // by directory ("pages/1-a/pages/1-b"), page folder packages only
	var total uint64

	for _, f := range zr.File {
		if err := checkEntryPath(f.Name); err != nil {
			return nil, err
		}
		if f.Name == assetsDir || (tree && f.FileInfo().IsDir()) { // the directory entries some zip tools add
			continue
		}
		if total += f.UncompressedSize64; total > MaxUncompressed || total < f.UncompressedSize64 {
			return nil, fmt.Errorf("%w: more than %d bytes uncompressed", ErrTooLarge, MaxUncompressed)
		}

		switch {
		case f.Name == manifestName:
			if manifestFile != nil {
				return nil, fmt.Errorf("%w: %s", ErrDuplicateEntry, f.Name)
			}
			manifestFile = f
		case f.Name == docName:
			if docFile != nil {
				return nil, fmt.Errorf("%w: %s", ErrDuplicateEntry, f.Name)
			}
			docFile = f
		case f.Name == rowsName:
			if rowsFile != nil {
				return nil, fmt.Errorf("%w: %s", ErrDuplicateEntry, f.Name)
			}
			rowsFile = f
		case tree && strings.HasPrefix(f.Name, pagesDir+"/"):
			if err := addPageFile(pageFiles, f); err != nil {
				return nil, err
			}
		default:
			m := assetEntryPattern.FindStringSubmatch(f.Name)
			if m == nil {
				return nil, fmt.Errorf("%w: %q", ErrUnexpectedEntry, f.Name)
			}
			if _, dup := assetFiles[m[1]]; dup {
				return nil, fmt.Errorf("%w: asset %s", ErrDuplicateEntry, m[1])
			}
			if len(assetFiles) >= MaxAssets {
				return nil, fmt.Errorf("%w: more than %d", ErrTooManyAssets, MaxAssets)
			}
			assetFiles[m[1]] = f
		}
	}
	if manifestFile == nil {
		return nil, fmt.Errorf("%w: %s", ErrMissingEntry, manifestName)
	}
	if docFile == nil {
		return nil, fmt.Errorf("%w: %s", ErrMissingEntry, docName)
	}

	mfBytes, err := readLimited(manifestFile, MaxManifest)
	if err != nil {
		return nil, err
	}
	var mf manifest
	if err := json.Unmarshal(mfBytes, &mf); err != nil {
		return nil, fmt.Errorf("%w: %v", ErrInvalidManifest, err)
	}
	def, meta, err := checkManifest(mf)
	if err != nil {
		return nil, err
	}

	doc, err := readLimited(docFile, MaxDocBytes)
	if err != nil {
		return nil, err
	}
	if err := ValidateDoc(def.Type, doc); err != nil {
		return nil, err
	}

	pkg := &Package{Type: def.Type, Meta: meta, Doc: doc}
	if rowsFile != nil {
		if def.Type != types.TypeBase {
			return nil, fmt.Errorf("%w: %q", ErrUnexpectedEntry, rowsName)
		}
		pkg.Rows = rowsFile.Open
	}
	if tree {
		if def.Type != types.TypePage {
			return nil, fmt.Errorf("%w: a page folder package holds pages, not %s", ErrUnsupportedFormat, def.Type)
		}
		root, err := buildTree(mf, meta, doc, pageFiles)
		if err != nil {
			return nil, err
		}
		pkg.Tree = root
	}
	for sha, f := range assetFiles {
		ext := strings.TrimPrefix(path.Ext(f.Name), ".")
		file := f
		pkg.Assets = append(pkg.Assets, Asset{
			SHA256: sha, Ext: ext, Mime: guessMime(ext), Size: int64(f.UncompressedSize64),
			open: file.Open,
		})
	}
	sortAssets(pkg.Assets)
	return pkg, nil
}

// checkEntryPath rejects names that could escape a directory when extracted naively.
func checkEntryPath(name string) error {
	bad := name == "" || strings.HasPrefix(name, "/") || strings.ContainsAny(name, "\\\x00") || (len(name) >= 2 && name[1] == ':')
	if !bad {
		for _, seg := range strings.Split(name, "/") {
			if seg == ".." || seg == "." {
				bad = true
			}
		}
	}
	if bad {
		return fmt.Errorf("%w: %q", ErrPathTraversal, name)
	}
	return nil
}

// readLimited reads a zip entry, failing instead of buffering more than limit bytes.
func readLimited(f *zip.File, limit int64) ([]byte, error) {
	if f.UncompressedSize64 > uint64(limit) {
		return nil, fmt.Errorf("%w: %s is %d bytes", ErrTooLarge, f.Name, f.UncompressedSize64)
	}
	rc, err := f.Open()
	if err != nil {
		return nil, fmt.Errorf("pkg: open %s: %w", f.Name, err)
	}
	defer rc.Close()
	data, err := io.ReadAll(io.LimitReader(rc, limit+1))
	if err != nil {
		return nil, fmt.Errorf("pkg: read %s: %w", f.Name, err)
	}
	if int64(len(data)) > limit {
		return nil, fmt.Errorf("%w: %s exceeds %d bytes", ErrTooLarge, f.Name, limit)
	}
	return data, nil
}

func guessMime(ext string) string {
	if m := mime.TypeByExtension("." + ext); m != "" {
		return m
	}
	return "application/octet-stream"
}

func sortAssets(a []Asset) {
	sort.Slice(a, func(i, j int) bool { return a[i].SHA256 < a[j].SHA256 })
}

// hashHex is the lower-case SHA-256 of data.
func hashHex(data []byte) string {
	sum := sha256.Sum256(data)
	return fmt.Sprintf("%x", sum)
}
