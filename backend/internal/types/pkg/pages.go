// @file pages.go
// @description Reads the pages/ tree of a page folder (".dpages") package: subpage directories, their manifests and documents, nested to MaxDepth.
// Used by: reader.go (ReadTree).
//
// Directory names are "<n>-<slug>"; only n decides the order, the slug is for people unzipping the package. A
// subpage's manifest keeps its "id" and "name"; ids that are not in PocketBase's format are dropped (the importer then
// picks new ones), and so are duplicates.
package pkg

import (
	"archive/zip"
	"encoding/json"
	"fmt"
	"regexp"
	"sort"
	"strconv"
	"strings"

	"drift/internal/types"
)

var (
	pageDirPattern = regexp.MustCompile(`^([0-9]{1,6})-[A-Za-z0-9_-]{0,64}$`)
	idPattern      = regexp.MustCompile(`^[a-z0-9]{15}$`)
)

// maxPageName bounds a subpage name (the importer normalises it further).
const maxPageName = 255

// pageFile is the manifest and document of one subpage directory.
type pageFile struct {
	manifest, doc *zip.File
}

// addPageFile files a "pages/..." entry under its directory.
func addPageFile(pages map[string]*pageFile, f *zip.File) error {
	segments := strings.Split(f.Name, "/")
	last := segments[len(segments)-1]
	dirs := segments[:len(segments)-1]
	// pages/<dir>[/pages/<dir>]*  : an even number of segments, alternating "pages" and a directory name.
	if len(dirs) == 0 || len(dirs)%2 != 0 || (last != manifestName && last != docName) {
		return fmt.Errorf("%w: %q", ErrUnexpectedEntry, f.Name)
	}
	for i, seg := range dirs {
		if i%2 == 0 && seg != pagesDir || i%2 == 1 && !pageDirPattern.MatchString(seg) {
			return fmt.Errorf("%w: %q", ErrUnexpectedEntry, f.Name)
		}
	}
	if len(dirs)/2 > MaxDepth {
		return fmt.Errorf("%w: %q", ErrTooDeep, f.Name)
	}
	key := strings.Join(dirs, "/")
	pf := pages[key]
	if pf == nil {
		if len(pages) >= MaxPages {
			return fmt.Errorf("%w: more than %d", ErrTooManyPages, MaxPages)
		}
		pf = &pageFile{}
		pages[key] = pf
	}
	slot := &pf.manifest
	if last == docName {
		slot = &pf.doc
	}
	if *slot != nil {
		return fmt.Errorf("%w: %s", ErrDuplicateEntry, f.Name)
	}
	*slot = f
	return nil
}

// buildTree turns the index page and the collected directories into a Page tree.
func buildTree(root manifest, meta, doc json.RawMessage, pages map[string]*pageFile) (*Page, error) {
	used := map[string]bool{}
	claim := func(id string) string {
		if !idPattern.MatchString(id) || used[id] {
			return ""
		}
		used[id] = true
		return id
	}
	tree := &Page{ID: claim(root.ID), Folder: claim(root.Folder), Meta: meta, Doc: doc}

	children := map[string][]string{} // parent key ("" for the index) -> child keys
	for key, pf := range pages {
		if pf.manifest == nil || pf.doc == nil {
			return nil, fmt.Errorf("%w: %s needs %s and %s", ErrMissingEntry, key, manifestName, docName)
		}
		segments := strings.Split(key, "/")
		parent := strings.Join(segments[:len(segments)-2], "/")
		if parent != "" && pages[parent] == nil {
			return nil, fmt.Errorf("%w: %s has no parent page", ErrMissingEntry, key)
		}
		children[parent] = append(children[parent], key)
	}
	for _, keys := range children {
		sort.Slice(keys, func(i, j int) bool { return lessPageKey(keys[i], keys[j]) })
	}

	var build func(parent string) ([]Page, error)
	build = func(parent string) ([]Page, error) {
		var out []Page
		for _, key := range children[parent] {
			pf := pages[key]
			page, err := readPage(pf, claim)
			if err != nil {
				return nil, fmt.Errorf("%s: %w", key, err)
			}
			if page.Children, err = build(key); err != nil {
				return nil, err
			}
			if len(page.Children) == 0 {
				page.Folder = ""
			}
			out = append(out, page)
		}
		return out, nil
	}
	var err error
	tree.Children, err = build("")
	return tree, err
}

// lessPageKey orders sibling directories by their number, then by name.
func lessPageKey(a, b string) bool {
	na, nb := pageNumber(a), pageNumber(b)
	if na != nb {
		return na < nb
	}
	return a < b
}

// pageNumber is the n of the last "<n>-<slug>" segment of a key.
func pageNumber(key string) int {
	seg := key[strings.LastIndexByte(key, '/')+1:]
	n, _ := strconv.Atoi(seg[:strings.IndexByte(seg, '-')])
	return n
}

// readPage reads and validates one subpage.
func readPage(pf *pageFile, claim func(string) string) (Page, error) {
	mfBytes, err := readLimited(pf.manifest, MaxManifest)
	if err != nil {
		return Page{}, err
	}
	var mf manifest
	if err := json.Unmarshal(mfBytes, &mf); err != nil {
		return Page{}, fmt.Errorf("%w: %v", ErrInvalidManifest, err)
	}
	def, meta, err := checkManifest(mf)
	if err != nil {
		return Page{}, err
	}
	if def.Type != types.TypePage {
		return Page{}, fmt.Errorf("%w: a subpage must be a page, not %s", ErrUnsupportedFormat, def.Type)
	}
	if mf.Name == "" || len(mf.Name) > maxPageName {
		return Page{}, fmt.Errorf("%w: a subpage needs a name of at most %d bytes", ErrInvalidManifest, maxPageName)
	}
	doc, err := readLimited(pf.doc, MaxDocBytes)
	if err != nil {
		return Page{}, err
	}
	if err := ValidateDoc(def.Type, doc); err != nil {
		return Page{}, err
	}
	return Page{ID: claim(mf.ID), Folder: claim(mf.Folder), Name: mf.Name, Meta: meta, Doc: doc}, nil
}
