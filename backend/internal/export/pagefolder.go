// @file pagefolder.go
// @description Builds the package of a page folder (a page with subpages): the index page, the subpages in order, and one shared set of assets. Also its ETag stamp and file name.
// Used by: download.go, zip.go, workspace.go, WebDAV (GET, HEAD, PUT conflicts).
//
// A page folder is one `.dpages` file everywhere (docs/architecture.md, "Native files and packages"). The package is built from the
// records like any other: nothing is stored. Subpages are ordered by name (then id), which is also the order the
// importer recreates them in.
package export

import (
	"database/sql"
	"errors"
	"fmt"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/types"
	"drift/internal/types/pkg"
)

// pageFolderKind names the zip batches of page folders, next to the item types.
const pageFolderKind = "pagefolder"

// pageFolderRow is a page folder as the export sees it.
type pageFolderRow struct {
	ID        string `db:"id"`
	Workspace string `db:"workspace"`
	Parent    string `db:"parent"`
	Name      string `db:"name"`
	Index     string `db:"index"`
	Path      string `db:"path"`
	Updated   string `db:"updated"`
	Deleted   string `db:"deleted"`
}

// FileName is the name of the package: the folder's name with the page folder extension ("Budget.dpages").
func (f *pageFolderRow) FileName() string { return f.Name + types.PageFolderExtension() }

// loadPageFolder returns the folder with the id if it is a page folder, else sql.ErrNoRows.
func loadPageFolder(db dbx.Builder, id string) (*pageFolderRow, error) {
	var f pageFolderRow
	err := db.NewQuery("SELECT id, workspace, parent, name, `index`, path, updated, deleted FROM items WHERE id = {:id} AND type = 'folder' AND `index` != ''").
		Bind(dbx.Params{"id": id}).One(&f)
	if err != nil {
		return nil, err
	}
	return &f, nil
}

// PageFolderDocumentOf builds the package document of the page folder with the id, for callers that stream or measure
// the package themselves (WebDAV). It returns sql.ErrNoRows when there is no such page folder.
func PageFolderDocumentOf(db dbx.Builder, blobs Blobs, id string) (pkg.Document, error) {
	f, err := loadPageFolder(db, id)
	if err != nil {
		return pkg.Document{}, err
	}
	return buildPageFolder(db, blobs, f)
}

// PageFolderStamp changes whenever a page of the folder changes, is added, or is removed: the newest `updated` in the
// folder's subtree and the number of live items in it. It is the ETag of the package (with the folder's id).
func PageFolderStamp(db dbx.Builder, id string) (string, error) {
	f, err := loadPageFolder(db, id)
	if err != nil {
		return "", err
	}
	return stampOf(db, f)
}

func stampOf(db dbx.Builder, f *pageFolderRow) (string, error) {
	prefix := f.Path + f.ID + "/"
	var s struct {
		Newest string `db:"newest"`
		N      int    `db:"n"`
	}
	err := db.NewQuery(`SELECT COALESCE(MAX(updated), '') AS newest, COUNT(*) AS n FROM items
		WHERE workspace = {:ws} AND deleted = '' AND path >= {:prefix} AND path < {:end}`).
		Bind(dbx.Params{"ws": f.Workspace, "prefix": prefix, "end": prefix + "\U0010FFFF"}).One(&s)
	if err != nil {
		return "", fmt.Errorf("stamp of page folder %s: %w", f.ID, err)
	}
	newest := f.Updated
	if s.Newest > newest {
		newest = s.Newest
	}
	return fmt.Sprintf("%s.%d", newest, s.N), nil
}

// PageFolderETag is the entity tag of the package of a page folder.
func PageFolderETag(db dbx.Builder, id string) (string, error) {
	stamp, err := PageFolderStamp(db, id)
	if err != nil {
		return "", err
	}
	return `"` + id + "-" + stamp + `"`, nil
}

// buildPageFolder assembles the package document: the index page's, the subpages in order, every asset once.
func buildPageFolder(db dbx.Builder, blobs Blobs, f *pageFolderRow) (pkg.Document, error) {
	index, err := loadNative(db, f.Index)
	if err != nil || index.Deleted != "" {
		if err == nil || errors.Is(err, sql.ErrNoRows) {
			err = fmt.Errorf("page folder %s: its index page is missing", f.ID)
		}
		return pkg.Document{}, err
	}
	doc, err := BuildDocument(db, blobs, index)
	if err != nil {
		return pkg.Document{}, err
	}
	b := &treeBuilder{db: db, blobs: blobs, assets: map[string]pkg.AssetInfo{}}
	b.addAssets(doc.Assets)
	doc.ID, doc.Folder = index.ID, f.ID
	if doc.Pages, err = b.children(f.ID, 1); err != nil {
		return pkg.Document{}, err
	}
	doc.Assets = b.assetList()
	return doc, nil
}

type treeBuilder struct {
	db     dbx.Builder
	blobs  Blobs
	assets map[string]pkg.AssetInfo
	count  int
}

func (b *treeBuilder) addAssets(list []pkg.AssetInfo) {
	for _, a := range list {
		b.assets[a.SHA256] = a
	}
}

func (b *treeBuilder) assetList() []pkg.AssetInfo {
	out := make([]pkg.AssetInfo, 0, len(b.assets))
	for _, a := range b.assets {
		out = append(out, a)
	}
	return out
}

// children lists the subpages of a page folder: its live pages and nested page folders except the index.
func (b *treeBuilder) children(folder string, depth int) ([]pkg.Page, error) {
	if depth > pkg.MaxDepth {
		return nil, pkg.ErrTooDeep
	}
	var rows []struct {
		ID    string `db:"id"`
		Type  string `db:"type"`
		Index string `db:"index"`
	}
	err := b.db.NewQuery("SELECT id, type, `index` FROM items WHERE parent = {:parent} AND deleted = '' AND hidden = 0 AND id != (SELECT `index` FROM items WHERE id = {:parent}) ORDER BY name COLLATE NOCASE, id").
		Bind(dbx.Params{"parent": folder}).All(&rows)
	if err != nil {
		return nil, fmt.Errorf("list subpages of %s: %w", folder, err)
	}
	var out []pkg.Page
	for _, r := range rows {
		if b.count++; b.count > pkg.MaxPages {
			return nil, pkg.ErrTooManyPages
		}
		pageID, folderID := r.ID, ""
		switch {
		case r.Type == types.TypeFolder && r.Index != "":
			pageID, folderID = r.Index, r.ID
		case r.Type != types.TypePage:
			continue // a page folder holds only pages; anything else is not part of the package
		}
		it, err := loadNative(b.db, pageID)
		if err != nil {
			return nil, fmt.Errorf("load subpage %s: %w", pageID, err)
		}
		doc, err := BuildDocument(b.db, b.blobs, it)
		if err != nil {
			return nil, err
		}
		b.addAssets(doc.Assets)
		page := pkg.Page{ID: it.ID, Folder: folderID, Name: types.DisplayName(it.Name), Meta: doc.Meta, Doc: doc.Doc}
		if folderID != "" {
			if page.Children, err = b.children(folderID, depth+1); err != nil {
				return nil, err
			}
		}
		out = append(out, page)
	}
	return out, nil
}
