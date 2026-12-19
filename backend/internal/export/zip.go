// @file zip.go
// @description POST /api/download/zip: streams a zip of a selection. Folders are walked through `path`, native items are included as packages, media is stored and everything else deflated.
// Used by: download.go (RegisterRoutes).
//
// Nothing is written to a temporary file: the response is the archive as it is produced, so the browser's download UI
// shows progress and the first byte leaves as soon as the selection has been resolved. Archives over 4 GB use zip64
// (the standard library switches by itself). A file whose bytes are missing is listed in EXPORT-NOTES.txt instead of
// failing the download.
//
// Browsers cannot send an Authorization header with a form post, so the endpoint also accepts a form-encoded body
// with `ids` (repeated or comma-separated) and `token` (the user's auth token); see auth.go.
package export

import (
	"archive/zip"
	"fmt"
	"io"
	"log"
	"net/http"
	"sort"
	"strings"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"

	"drift/internal/types"
	"drift/internal/workspaces"
)

// maxZipRoots bounds how many items one zip request may name.
const maxZipRoots = 5000

// zipRoot is a selected item.
type zipRoot struct {
	ID        string `db:"id"`
	Workspace string `db:"workspace"`
	Parent    string `db:"parent"`
	Type      string `db:"type"`
	Name      string `db:"name"`
	Path      string `db:"path"`
	Index     string `db:"index"`
}

// leaf is a non-folder item to put in the archive.
type leaf struct {
	ID   string
	Type string
}

func zipDownload(e *core.RequestEvent, blobs Blobs) error {
	ids, err := zipIDs(e)
	if err != nil {
		return err
	}
	roots, err := loadZipRoots(e.App.DB(), ids)
	if err != nil {
		return err
	}
	workspace := roots[0].Workspace
	if _, err := workspaces.RequireMember(e, workspace, workspaces.RoleMember); err != nil {
		return err
	}
	return streamZip(e, blobs, roots)
}

// ZipShared streams a zip of items a public link covers; the caller has already proved each id is inside the share.
func ZipShared(e *core.RequestEvent, blobs Blobs, ids []string) error {
	roots, err := loadZipRoots(e.App.DB(), ids)
	if err != nil {
		return err
	}
	return streamZip(e, blobs, roots)
}

func streamZip(e *core.RequestEvent, blobs Blobs, roots []zipRoot) error {
	roots = withoutNested(roots)
	return streamZipNamed(e, blobs, roots, zipName(roots))
}

// streamZipNamed writes the archive of roots (already without nested items) under the given file name.
func streamZipNamed(e *core.RequestEvent, blobs Blobs, roots []zipRoot, name string) error {
	workspace := roots[0].Workspace

	plan, err := planZip(e.App.DB(), roots)
	if err != nil {
		return err
	}

	h := e.Response.Header()
	h.Set("Content-Type", "application/zip")
	h.Set("Cache-Control", "private, no-store")
	h.Set("Content-Disposition", ContentDisposition("attachment", name))
	e.Response.WriteHeader(http.StatusOK)
	flush := http.NewResponseController(e.Response).Flush
	_ = flush() // headers out now: the download starts before the first byte of any file is read

	if err := plan.write(e.Response, e.App.DB(), blobs, flush); err != nil {
		// The status line is gone; the client sees a truncated archive.
		log.Printf("[export] zip of %d items in %s: %v", len(roots), workspace, err)
	}
	return nil
}

// zipIDs reads the selected ids from a JSON body or from a form post.
func zipIDs(e *core.RequestEvent) ([]string, error) {
	var ids []string
	if isForm(e.Request) {
		if err := e.Request.ParseForm(); err != nil {
			return nil, router.NewBadRequestError("Invalid form body", nil)
		}
		for _, v := range e.Request.PostForm["ids"] {
			for _, id := range strings.Split(v, ",") {
				if id = strings.TrimSpace(id); id != "" {
					ids = append(ids, id)
				}
			}
		}
	} else {
		var body struct {
			IDs []string `json:"ids"`
		}
		if err := e.BindBody(&body); err != nil {
			return nil, router.NewBadRequestError("Invalid request body", nil)
		}
		ids = body.IDs
	}
	if len(ids) == 0 {
		return nil, router.NewBadRequestError("ids must not be empty", nil)
	}
	if len(ids) > maxZipRoots {
		return nil, router.NewBadRequestError(fmt.Sprintf("At most %d items per download", maxZipRoots), nil)
	}
	return ids, nil
}

// loadZipRoots loads the live selected items, which must be in one workspace. Order follows ids.
func loadZipRoots(db dbx.Builder, ids []string) ([]zipRoot, error) {
	params := dbx.Params{}
	marks := make([]string, len(ids))
	for i, id := range ids {
		marks[i] = fmt.Sprintf("{:id%d}", i)
		params[fmt.Sprintf("id%d", i)] = id
	}
	var rows []zipRoot
	if err := db.NewQuery("SELECT id, workspace, parent, type, name, path, `index` FROM items WHERE deleted = '' AND id IN (" + strings.Join(marks, ",") + ")").
		Bind(params).All(&rows); err != nil {
		return nil, fmt.Errorf("load the selection: %w", err)
	}
	byID := make(map[string]zipRoot, len(rows))
	for _, r := range rows {
		byID[r.ID] = r
	}
	out := make([]zipRoot, 0, len(ids))
	seen := map[string]bool{}
	for _, id := range ids {
		r, ok := byID[id]
		if !ok {
			return nil, router.NewNotFoundError("Item "+id+" not found", nil)
		}
		if r.Workspace != byID[ids[0]].Workspace {
			return nil, router.NewBadRequestError("The items belong to different workspaces", nil)
		}
		if !seen[id] {
			seen[id] = true
			out = append(out, r)
		}
	}
	return out, nil
}

// withoutNested drops items that lie inside another selected folder: they come with it.
func withoutNested(roots []zipRoot) []zipRoot {
	out := make([]zipRoot, 0, len(roots))
	for _, r := range roots {
		nested := false
		for _, other := range roots {
			if other.Type == types.TypeFolder && other.ID != r.ID && strings.HasPrefix(r.Path, other.Path+other.ID+"/") {
				nested = true
				break
			}
		}
		if !nested {
			out = append(out, r)
		}
	}
	return out
}

// zipName names the archive after a single selected item, else after the day.
func zipName(roots []zipRoot) string {
	if len(roots) == 1 {
		return SanitizeFilename(types.DisplayName(roots[0].Name)) + ".zip"
	}
	return "Drift-download-" + time.Now().UTC().Format("2006-01-02") + ".zip"
}

// zipPlan is everything the archive holds, resolved before the first byte is written.
type zipPlan struct {
	tree    *treePaths
	folders []string // folder ids, parents before children
	leaves  map[string][]leaf
	rename  map[string]string // top-level leaves whose names clash
	taken   map[string]bool
	// progress, when set, is told after each batch how many items are written of how many.
	progress func(done, total int)
}

func planZip(db dbx.Builder, roots []zipRoot) (*zipPlan, error) {
	plan := &zipPlan{
		tree:   &treePaths{folders: map[string]folderRow{}, memo: map[string]string{}},
		leaves: map[string][]leaf{}, rename: map[string]string{}, taken: map[string]bool{},
	}
	for _, root := range roots {
		if root.Type == types.TypeFolder && root.Index != "" { // a page folder is one .dpages file, not a directory
			name := uniqueName(plan.taken, root.Name+types.PageFolderExtension())
			plan.taken[strings.ToLower(name)] = true
			plan.rename[root.ID] = name
			plan.leaves[pageFolderKind] = append(plan.leaves[pageFolderKind], leaf{ID: root.ID, Type: pageFolderKind})
			continue
		}
		name := uniqueName(plan.taken, root.Name)
		plan.taken[strings.ToLower(name)] = true
		if root.Type != types.TypeFolder {
			if name != root.Name {
				plan.rename[root.ID] = name
			}
			plan.leaves[root.Type] = append(plan.leaves[root.Type], leaf{ID: root.ID, Type: root.Type})
			continue
		}
		plan.tree.folders[root.ID] = folderRow{ID: root.ID, Name: name} // Parent "" puts it at the top
		plan.folders = append(plan.folders, root.ID)

		var below []struct {
			ID     string `db:"id"`
			Parent string `db:"parent"`
			Type   string `db:"type"`
			Name   string `db:"name"`
			Index  string `db:"index"`
			Path   string `db:"path"`
		}
		prefix := root.Path + root.ID + "/"
		err := db.NewQuery("SELECT id, parent, type, name, `index`, path FROM items" + `
			WHERE workspace = {:ws} AND deleted = '' AND hidden = 0 AND path >= {:prefix} AND path < {:end} ORDER BY path, name`).
			Bind(dbx.Params{"ws": root.Workspace, "prefix": prefix, "end": prefix + "\U0010FFFF"}).All(&below)
		if err != nil {
			return nil, fmt.Errorf("walk folder %s: %w", root.ID, err)
		}
		var insidePageFolder []string // path prefixes of the page folders met: their subpages are part of the package
		for _, d := range below {
			if hasAnyPrefix(d.Path, insidePageFolder) {
				continue
			}
			if d.Type == types.TypeFolder && d.Index != "" {
				insidePageFolder = append(insidePageFolder, d.Path+d.ID+"/")
				plan.leaves[pageFolderKind] = append(plan.leaves[pageFolderKind], leaf{ID: d.ID, Type: pageFolderKind})
				continue
			}
			if d.Type == types.TypeFolder {
				plan.tree.folders[d.ID] = folderRow{ID: d.ID, Parent: d.Parent, Name: d.Name}
				plan.folders = append(plan.folders, d.ID)
				continue
			}
			plan.leaves[d.Type] = append(plan.leaves[d.Type], leaf{ID: d.ID, Type: d.Type})
		}
	}
	return plan, nil
}

// hasAnyPrefix reports whether s starts with one of the prefixes.
func hasAnyPrefix(s string, prefixes []string) bool {
	for _, p := range prefixes {
		if strings.HasPrefix(s, p) {
			return true
		}
	}
	return false
}

// uniqueName returns name, or "name (2)" style variants until it is free among the top-level names.
func uniqueName(taken map[string]bool, name string) string {
	if !taken[strings.ToLower(name)] {
		return name
	}
	stem, ext := name, ""
	if dot := strings.LastIndex(name, "."); dot > 0 {
		stem, ext = name[:dot], name[dot:]
	}
	for n := 2; ; n++ {
		candidate := fmt.Sprintf("%s (%d)%s", stem, n, ext)
		if !taken[strings.ToLower(candidate)] {
			return candidate
		}
	}
}

// write streams the archive: folders first (so empty ones survive), then the items of each type in batches.
func (p *zipPlan) write(w io.Writer, db dbx.Builder, blobs Blobs, flush func() error) error {
	zw := zip.NewWriter(w)
	for _, id := range p.folders {
		if _, err := zw.CreateHeader(&zip.FileHeader{Name: p.tree.folder(id) + "/", Method: zip.Store}); err != nil {
			return err
		}
	}
	_ = zw.Flush()
	_ = flush()

	total, done := len(p.folders), len(p.folders)
	for _, ls := range p.leaves {
		total += len(ls)
	}
	if p.progress != nil {
		p.progress(done, total)
	}
	var notes []string
	itemTypes := make([]string, 0, len(p.leaves))
	for t := range p.leaves {
		itemTypes = append(itemTypes, t)
	}
	sort.Strings(itemTypes)
	for _, itemType := range itemTypes {
		ids := make([]string, len(p.leaves[itemType]))
		for i, l := range p.leaves[itemType] {
			ids[i] = l.ID
		}
		for start := 0; start < len(ids); start += batchSize {
			end := min(start+batchSize, len(ids))
			if err := writeBatch(zw, db, blobs, p.tree, itemType, ids[start:end], p.taken, p.rename, &notes); err != nil {
				return err
			}
			done += end - start
			if p.progress != nil {
				p.progress(done, total)
			}
		}
	}
	if len(notes) > 0 {
		nw, err := zw.CreateHeader(&zip.FileHeader{Name: uniqueName(p.taken, notesName), Method: zip.Deflate})
		if err != nil {
			return err
		}
		if _, err := io.WriteString(nw, "These items could not be downloaded:\n"+strings.Join(notes, "\n")+"\n"); err != nil {
			return err
		}
	}
	return zw.Close()
}

// storedMime reports whether files of the type are already compressed, so deflating them only costs time: media and
// common archives.
func storedMime(mime string) bool {
	switch {
	case strings.HasPrefix(mime, "image/"), strings.HasPrefix(mime, "video/"), strings.HasPrefix(mime, "audio/"):
		return true
	}
	switch mime {
	case "application/zip", "application/gzip", "application/x-gzip", "application/x-7z-compressed", "application/vnd.rar",
		"application/x-rar-compressed", "application/x-xz", "application/x-bzip2", "application/zstd":
		return true
	}
	return false
}
