// @file writer.go
// @description Streams a native item as an uncompressed zip, and computes the exact package size from metadata alone.
// Used by: downloads, WebDAV GET and PROPFIND.
package pkg

import (
	"archive/zip"
	"encoding/json"
	"fmt"
	"io"
	"regexp"
	"sort"
	"strings"

	"drift/internal/types"
)

var (
	shaPattern = regexp.MustCompile(`^[0-9a-f]{64}$`)
	extPattern = regexp.MustCompile(`^[a-z0-9]{1,10}$`)
)

// Fixed zip overhead, for packages without zip64 records (the 1 GB limit keeps every package below 4 GB).
// Entries carry no timestamps or extra fields, so the layout is deterministic.
const (
	localHeaderFixed = 30
	dataDescriptor   = 16 // signature, CRC-32, compressed size, uncompressed size
	centralFixed     = 46
	endOfCentralDir  = 22
)

// entry is one file of the package, in write order.
type entry struct {
	name  string
	data  []byte     // manifest.json and doc.json
	asset *AssetInfo // assets
}

func (e entry) size() int64 {
	if e.asset != nil {
		return e.asset.Size
	}
	return int64(len(e.data))
}

// plan validates the document and lists the package entries: manifest, doc, then assets sorted by hash.
func plan(d Document) ([]entry, error) {
	def, ok := types.ByType(d.Type)
	if !ok || def.Format == "" {
		return nil, fmt.Errorf("pkg: %q is not a native type", d.Type)
	}
	if len(d.Doc) == 0 {
		return nil, fmt.Errorf("%w: empty doc", ErrInvalidDoc)
	}

	mf, err := manifestBytes(def, d.Meta, manifest{ID: d.ID, Folder: d.Folder})
	if err != nil {
		return nil, err
	}

	assets := make([]AssetInfo, 0, len(d.Assets))
	seen := map[string]bool{}
	for _, a := range d.Assets {
		if !shaPattern.MatchString(a.SHA256) || !extPattern.MatchString(a.Ext) || a.Size < 0 {
			return nil, fmt.Errorf("pkg: invalid asset %+v", a)
		}
		if seen[a.SHA256] {
			continue
		}
		seen[a.SHA256] = true
		assets = append(assets, a)
	}
	if len(assets) > MaxAssets {
		return nil, ErrTooManyAssets
	}
	sort.Slice(assets, func(i, j int) bool { return assets[i].SHA256 < assets[j].SHA256 })

	entries := []entry{{name: manifestName, data: mf}, {name: docName, data: d.Doc}}
	if len(d.Pages) > 0 && d.Folder == "" {
		return nil, fmt.Errorf("pkg: subpages need a page folder package")
	}
	count := 0
	pageEntries, err := planPages(def, d.Pages, "", 1, &count)
	if err != nil {
		return nil, err
	}
	entries = append(entries, pageEntries...)
	for i := range assets {
		entries = append(entries, entry{name: assetsDir + assets[i].SHA256 + "." + assets[i].Ext, asset: &assets[i]})
	}
	return entries, nil
}

// manifestBytes encodes a manifest with the type's format and version. extra supplies the page folder fields.
func manifestBytes(def types.Def, meta json.RawMessage, extra manifest) ([]byte, error) {
	if len(meta) == 0 {
		meta = json.RawMessage(`{}`)
	}
	extra.Format, extra.Version, extra.Meta = def.Format, def.FormatVersion, meta
	mf, err := json.Marshal(extra)
	if err != nil {
		return nil, fmt.Errorf("pkg: encode manifest: %w", err)
	}
	return mf, nil
}

var slugStrip = regexp.MustCompile(`[^a-z0-9]+`)

// slugOf is the readable part of a subpage's folder name: ASCII letters and digits of the name, at most 40 characters.
func slugOf(name string) string {
	s := strings.Trim(slugStrip.ReplaceAllString(strings.ToLower(name), "-"), "-")
	if len(s) > 40 {
		s = strings.Trim(s[:40], "-")
	}
	if s == "" {
		return "page"
	}
	return s
}

// planPages lists the entries of the subpages below prefix, depth first, numbering each level from 1.
func planPages(def types.Def, pages []Page, prefix string, depth int, count *int) ([]entry, error) {
	if len(pages) == 0 {
		return nil, nil
	}
	if depth > MaxDepth {
		return nil, ErrTooDeep
	}
	var out []entry
	for i, p := range pages {
		if *count++; *count > MaxPages {
			return nil, ErrTooManyPages
		}
		if len(p.Doc) == 0 {
			return nil, fmt.Errorf("%w: empty doc of subpage %q", ErrInvalidDoc, p.Name)
		}
		dir := fmt.Sprintf("%s%s/%d-%s/", prefix, pagesDir, i+1, slugOf(p.Name))
		folder := p.Folder
		if len(p.Children) == 0 {
			folder = ""
		}
		mf, err := manifestBytes(def, p.Meta, manifest{ID: p.ID, Folder: folder, Name: p.Name})
		if err != nil {
			return nil, err
		}
		out = append(out, entry{name: dir + manifestName, data: mf}, entry{name: dir + docName, data: p.Doc})
		below, err := planPages(def, p.Children, dir, depth+1, count)
		if err != nil {
			return nil, err
		}
		out = append(out, below...)
	}
	return out, nil
}

// Size returns the exact number of bytes Write produces, computed from metadata without reading any asset.
func Size(d Document) (int64, error) {
	entries, err := plan(d)
	if err != nil {
		return 0, err
	}
	total := int64(endOfCentralDir)
	for _, e := range entries {
		n := int64(len(e.name))
		total += localHeaderFixed + n + e.size() + dataDescriptor + centralFixed + n
	}
	return total, nil
}

// Write streams the package to w. Assets are read from src one at a time and never buffered.
// The size reported by src for each asset must equal AssetInfo.Size, otherwise Size() would have been wrong.
func Write(w io.Writer, d Document, src AssetSource) error {
	entries, err := plan(d)
	if err != nil {
		return err
	}

	zw := zip.NewWriter(w)
	for _, e := range entries {
		fw, err := zw.CreateHeader(&zip.FileHeader{Name: e.name, Method: zip.Store})
		if err != nil {
			return fmt.Errorf("pkg: write %s: %w", e.name, err)
		}
		if e.asset == nil {
			if _, err := fw.Write(e.data); err != nil {
				return fmt.Errorf("pkg: write %s: %w", e.name, err)
			}
			continue
		}
		if err := copyAsset(fw, src, *e.asset); err != nil {
			return fmt.Errorf("pkg: asset %s: %w", e.asset.SHA256, err)
		}
	}
	return zw.Close()
}

func copyAsset(w io.Writer, src AssetSource, a AssetInfo) error {
	rc, size, _, err := src.Open(a.SHA256)
	if err != nil {
		return err
	}
	defer rc.Close()
	if size != a.Size {
		return fmt.Errorf("%w: source has %d bytes, package announced %d", ErrAssetSize, size, a.Size)
	}
	n, err := io.Copy(w, io.LimitReader(rc, a.Size+1))
	if err != nil {
		return err
	}
	if n != a.Size {
		return fmt.Errorf("%w: read %d bytes, expected %d", ErrAssetSize, n, a.Size)
	}
	return nil
}
