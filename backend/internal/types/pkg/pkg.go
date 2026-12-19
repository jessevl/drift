// @file pkg.go
// @description The native package format: shared types, limits and typed errors for the writer, reader and Excalidraw import.
//
// A native item (page, task list, whiteboard) is downloaded as an uncompressed zip:
//
//	manifest.json                    {"format": "drift/page", "version": 1, "meta": {...}}
//	doc.json                         the type-specific document, with asset:<sha256> references
//	assets/<sha256>.<ext>            one entry per distinct asset
//
// A base (".dbase") package adds rows.ndjson, one row per line, streamed on both sides.
//
// A plain JSON file {"format", "version", "meta", "doc"} is accepted on upload and carries no assets (a base's JSON
// file may also carry "rows": [...]).
//
// A page folder (a page with subpages) is a ".dpages" package: the index page's package plus the subpages, with ONE
// shared assets/ at the root. A package with no pages/ directory is a plain page package.
//
//	manifest.json, doc.json          the index page; the manifest also carries "id" (page) and "folder" (folder id)
//	pages/<n>-<slug>/manifest.json   a subpage; the manifest keeps its "id" and "name" ("folder" when it has subpages)
//	pages/<n>-<slug>/doc.json
//	pages/<n>-<slug>/pages/...       deeper levels, same layout
//	assets/<sha256>.<ext>            shared by every page
//
// Used by: downloads and uploads, WebDAV.
package pkg

import (
	"encoding/json"
	"errors"
	"io"
)

// Limits protect the server from hostile or accidental archives.
const (
	MaxAssets       = 2000
	MaxUncompressed = 1 << 30 // 1 GB across all entries
	MaxDocBytes     = 10_000_000
	MaxManifest     = 1 << 20
	// MaxPages and MaxDepth bound the subpages of a page folder package (the index is not counted).
	MaxPages = 2000
	MaxDepth = 16
)

// Entry names.
const (
	manifestName = "manifest.json"
	docName      = "doc.json"
	rowsName     = "rows.ndjson" // a base package only: one JSON object per line
	assetsDir    = "assets/"
	pagesDir     = "pages"
)

// Errors returned by the reader and importers. Test with errors.Is.
var (
	ErrUnrecognized      = errors.New("pkg: not a Drift package or JSON file")
	ErrUnsupportedFormat = errors.New("pkg: unsupported format")
	ErrUnsupportedVer    = errors.New("pkg: unsupported version")
	ErrPathTraversal     = errors.New("pkg: entry path escapes the archive")
	ErrUnexpectedEntry   = errors.New("pkg: unexpected entry")
	ErrDuplicateEntry    = errors.New("pkg: duplicate entry")
	ErrMissingEntry      = errors.New("pkg: missing entry")
	ErrTooManyAssets     = errors.New("pkg: too many assets")
	ErrTooManyPages      = errors.New("pkg: too many subpages")
	ErrTooDeep           = errors.New("pkg: subpages nested too deeply")
	ErrTooLarge          = errors.New("pkg: package too large")
	ErrInvalidDoc        = errors.New("pkg: invalid document")
	ErrInvalidManifest   = errors.New("pkg: invalid manifest")
	ErrAssetHash         = errors.New("pkg: asset content does not match its hash")
	ErrAssetSize         = errors.New("pkg: asset size does not match")
)

// AssetInfo is what the writer and Size need to know about an asset without reading it.
type AssetInfo struct {
	SHA256 string // lower-case hex
	Ext    string // file extension without the dot, lower-case alphanumeric ("png")
	Size   int64
}

// Document is a native item ready to be written as a package.
type Document struct {
	Type   string          // item type, one of the native types
	Meta   json.RawMessage // manifest meta object; nil means {}
	Doc    json.RawMessage // doc.json content, written as is
	Assets []AssetInfo     // distinct assets the doc references (of every page, for a page folder)

	// Page folder (".dpages"): a non-empty Folder makes the package one. ID is the index page's id, Folder the folder's;
	// Pages are the subpages in order.
	ID     string
	Folder string
	Pages  []Page
}

// Page is a subpage of a page folder package. A page with subpages of its own carries Folder (its folder's id) and Children.
type Page struct {
	ID       string // the page's id
	Folder   string // the folder's id when the page has subpages
	Name     string // the name without extension
	Meta     json.RawMessage
	Doc      json.RawMessage
	Children []Page
}

// AssetSource opens asset bytes by hash. The blob store implements it; tests fake it.
type AssetSource interface {
	Open(sha string) (rc io.ReadCloser, size int64, mime string, err error)
}

// Package is a decoded upload: the document and the assets to ingest.
type Package struct {
	Type   string
	Meta   json.RawMessage // always a JSON object
	Doc    json.RawMessage
	Assets []Asset

	// Rows opens the rows of a base package as NDJSON ({"id","order","parentRow","data",...} per line), or is nil.
	// Rows are streamed, never held in memory as a whole.
	Rows func() (io.ReadCloser, error)

	// Tree is set by ReadTree: the index page (ID, Folder, Meta, Doc) and its subpages.
	Tree *Page
}

// Asset is one blob inside a package, to be ingested by the blob store.
type Asset struct {
	SHA256 string
	Ext    string
	Mime   string // guessed from the extension; ingestion sniffs the real type
	Size   int64
	open   func() (io.ReadCloser, error)
}

// Open returns the asset bytes. The reader reports ErrAssetHash or ErrAssetSize when it reaches the end
// if the content does not match the hash and size the package declared, so ingestion must check the error of its final Read.
func (a Asset) Open() (io.ReadCloser, error) {
	rc, err := a.open()
	if err != nil {
		return nil, err
	}
	return newVerifyReader(rc, a.SHA256, a.Size), nil
}

type manifest struct {
	Format  string          `json:"format"`
	Version int             `json:"version"`
	Meta    json.RawMessage `json:"meta"`
	// Page folder packages only (all omitted from plain packages).
	ID     string `json:"id,omitempty"`
	Folder string `json:"folder,omitempty"`
	Name   string `json:"name,omitempty"`
}
