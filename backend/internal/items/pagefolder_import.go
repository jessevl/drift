// @file pagefolder_import.go
// @description Recreates a page folder from an uploaded .dpages package: folder, index page, subpages and nested page folders; or replaces the contents of an existing one.
// Used by: internal/uploads (tus completion, batch), WebDAV PUT through the upload service.
//
// Everything runs in the caller's transaction and goes through record saves, so the create hook picks names, checks
// the parent and keeps the counters, and the document hooks rebuild links and asset references (which is what keeps
// the shared blobs' reference counts right). Ids from the package are kept where they are free; otherwise new ones are
// made. The name rule applies: a page folder `X` takes X, and its index is X.dpage inside it.
package items

import (
	"fmt"
	"regexp"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/types"
	"drift/internal/types/pkg"
)

// idPattern is PocketBase's record id format.
var idPattern = regexp.MustCompile("^[a-z0-9]{15}$")

// NewPageFolder describes a page folder restored from a package.
type NewPageFolder struct {
	Workspace string
	Parent    string // a folder id or ""
	Name      string // the page folder's name without extension ("Budget" for Budget.dpages)
	Actor     string
	Tree      *pkg.Page // the index page and its subpages
}

// CreatePageFolder creates the page folder, its index and all subpages and returns the folder's id and final name
// (suffixed " (2)" when the name, or Name.dpage / Name.dpages, is taken).
func CreatePageFolder(tx core.App, in NewPageFolder) (id, name string, err error) {
	if in.Tree == nil {
		return "", "", errInvalid("The package has no pages")
	}
	base, err := types.NormalizeName(types.TypeFolder, in.Name)
	if err != nil {
		return "", "", errInvalid("Invalid name %q: %v", in.Name, err)
	}
	imp := &importer{tx: tx, workspace: in.Workspace, actor: in.Actor, used: map[string]bool{}}
	return imp.folder(in.Parent, base, in.Tree)
}

// ReplacePageFolder makes the page folder match the package: the index page and every page whose id is in the
// package get its document, pages that are new are created, and pages that are not in the package go to the trash.
// Names inside are left alone.
func ReplacePageFolder(tx core.App, folderID, actor string, tree *pkg.Page) error {
	f, err := loadRow(tx.DB(), folderID)
	if err != nil {
		return err
	}
	if !f.live() || !f.isPageFolder() {
		return errInvalid("This is not a page folder")
	}
	imp := &importer{tx: tx, workspace: f.Workspace, actor: actor, used: map[string]bool{}}
	return imp.sync(f, tree)
}

// FindOccupant returns the live item in the folder that stops a page folder called base from being created: an item
// of that name, or a Name.dpages / Name.dpage file. A page folder of that name comes first. It returns nil when the
// names are free.
func FindOccupant(app core.App, workspace, parent, base string) (*Found, error) {
	folderExt, pageExt := pageFolderNames()
	for _, name := range []string{base, base + folderExt, base + pageExt} {
		found, err := FindByName(app, workspace, parent, name)
		if err != nil || found != nil {
			return found, err
		}
	}
	return nil, nil
}

type importer struct {
	tx        core.App
	workspace string
	actor     string
	used      map[string]bool // ids handed out in this import
}

// freeID returns want when it is a valid, unused id, else a fresh one.
func (im *importer) freeID(want string) (string, error) {
	if idPattern.MatchString(want) && !im.used[want] {
		var taken int
		if err := im.tx.DB().NewQuery("SELECT COUNT(*) FROM items WHERE id = {:id}").Bind(dbx.Params{"id": want}).Row(&taken); err != nil {
			return "", err
		}
		if taken == 0 {
			im.used[want] = true
			return want, nil
		}
	}
	for {
		id := newID()
		if !im.used[id] {
			im.used[id] = true
			return id, nil
		}
	}
}

// folder creates a page folder named name (already normalised) in parent, with the tree's index page and subpages.
func (im *importer) folder(parent, name string, page *pkg.Page) (string, string, error) {
	name, err := newNamePicker(im.tx, im.workspace, parent).pick(types.TypeFolder, true, name, ConflictSuffix, "")
	if err != nil {
		return "", "", err
	}
	indexID, err := im.freeID(page.ID)
	if err != nil {
		return "", "", err
	}
	folderID, err := im.freeID(page.Folder)
	if err != nil {
		return "", "", err
	}
	// The index page is created beside where the folder will be, then promoted: the folder takes its place, which keeps
	// counters and names right, and a parent that is itself a page folder accepts both (a page, then its page folder).
	indexName, err := types.NormalizeName(types.TypePage, name)
	if err != nil {
		return "", "", errInvalid("Invalid page name: %v", err)
	}
	if err := im.page(parent, indexID, indexName, page); err != nil {
		return "", "", err
	}
	folder, _, err := PromoteAs(im.tx, im.actor, indexID, folderID, ConflictError)
	if err != nil {
		return "", "", err
	}
	folderID, name = folder.ID, folder.Name
	for i := range page.Children {
		if err := im.child(folderID, &page.Children[i]); err != nil {
			return "", "", err
		}
	}
	return folderID, name, nil
}

// child creates a subpage in a page folder: a page, or a page folder when it has subpages of its own.
func (im *importer) child(parent string, c *pkg.Page) error {
	base, err := types.NormalizeName(types.TypeFolder, c.Name)
	if err != nil {
		return errInvalid("Invalid subpage name %q: %v", c.Name, err)
	}
	if len(c.Children) > 0 {
		_, _, err := im.folder(parent, base, c)
		return err
	}
	pageName, err := types.NormalizeName(types.TypePage, base)
	if err != nil {
		return errInvalid("Invalid subpage name %q: %v", c.Name, err)
	}
	id, err := im.freeID(c.ID)
	if err != nil {
		return err
	}
	return im.page(parent, id, pageName, c)
}

// page saves one page record.
func (im *importer) page(parent, id, name string, p *pkg.Page) error {
	col, err := im.tx.FindCachedCollectionByNameOrId("items")
	if err != nil {
		return err
	}
	rec := core.NewRecord(col)
	rec.Set("id", id)
	rec.Set("workspace", im.workspace)
	rec.Set("type", types.TypePage)
	rec.Set("parent", parent)
	rec.Set("name", name)
	rec.Set("doc", string(p.Doc))
	rec.Set("createdBy", im.actor)
	rec.Set("updatedBy", im.actor)
	applyMeta(rec, p.Meta)
	if err := im.tx.Save(rec); err != nil {
		return fmt.Errorf("create page %q: %w", name, err)
	}
	return nil
}

// current is a page of the folder being replaced: its page id and, for a page folder, the folder's id.
type current struct {
	id, folder, name string
	matched          bool
}

// sync makes the page folder f match the tree. A package page is matched to an existing page by id, then by name
// (a package made elsewhere has other ids); unmatched package pages are created, unmatched existing pages are trashed.
func (im *importer) sync(f *row, tree *pkg.Page) error {
	if err := ReplaceNative(im.tx, f.Index, im.actor, tree.Doc, tree.Meta, nil); err != nil {
		return err
	}
	var rows []struct {
		ID    string `db:"id"`
		Type  string `db:"type"`
		Name  string `db:"name"`
		Index string `db:"index"`
	}
	err := im.tx.DB().NewQuery("SELECT id, type, name, `index` FROM items WHERE workspace = {:ws} AND parent = {:parent} AND deleted = '' AND id != {:index}").
		Bind(dbx.Params{"ws": im.workspace, "parent": f.ID, "index": f.Index}).All(&rows)
	if err != nil {
		return fmt.Errorf("list the pages of %s: %w", f.ID, err)
	}
	var existing []*current
	for _, r := range rows {
		im.used[r.ID] = true
		switch {
		case r.Type == types.TypePage:
			existing = append(existing, &current{id: r.ID, name: nameKey(types.DisplayName(r.Name))})
		case r.Type == types.TypeFolder && r.Index != "":
			existing = append(existing, &current{id: r.Index, folder: r.ID, name: nameKey(r.Name)})
		}
	}

	match := make([]*current, len(tree.Children))
	take := func(i int, ok func(*current) bool) {
		for _, e := range existing {
			if !e.matched && ok(e) {
				e.matched, match[i] = true, e
				return
			}
		}
	}
	for i := range tree.Children {
		if id := tree.Children[i].ID; id != "" {
			take(i, func(e *current) bool { return e.id == id })
		}
	}
	for i := range tree.Children {
		if match[i] == nil {
			key := nameKey(tree.Children[i].Name)
			take(i, func(e *current) bool { return e.name == key })
		}
	}

	// Pages the package lacks go first, so their names are free for the pages that replace them.
	for _, e := range existing {
		if e.matched {
			continue
		}
		trash := e.id
		if e.folder != "" {
			trash = e.folder
		}
		if _, err := SoftDelete(im.tx, trash); err != nil {
			return err
		}
	}

	for i := range tree.Children {
		c, cur := &tree.Children[i], match[i]
		if cur == nil {
			if err := im.child(f.ID, c); err != nil {
				return err
			}
			continue
		}
		if cur.folder == "" && len(c.Children) > 0 { // a page that gained subpages becomes a page folder
			wantID, err := im.freeID(c.Folder)
			if err != nil {
				return err
			}
			folder, _, err := PromoteAs(im.tx, im.actor, cur.id, wantID, ConflictSuffix)
			if err != nil {
				return err
			}
			cur.folder = folder.ID
		}
		if cur.folder == "" {
			if err := ReplaceNative(im.tx, cur.id, im.actor, c.Doc, c.Meta, nil); err != nil {
				return err
			}
			continue
		}
		sub, err := loadRow(im.tx.DB(), cur.folder)
		if err != nil {
			return err
		}
		if err := im.sync(sub, c); err != nil {
			return err
		}
	}
	return nil
}
