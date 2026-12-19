// @file workspace.go
// @description GET /api/workspaces/{id}/export: a zip mirroring the folder tree, native items as packages, files as they are, and tasks.csv.
// Based on planneer@a73f6b2:backend/export.go (ExportWorkspace, exportMarkdownZip, exportTasksCSV)
//
// The archive is streamed. Packages are stored (zips already), media and archives are stored, other files deflated; only
// tasks.csv is deflated too. Items that cannot be exported (a file whose bytes are missing)
// are listed in EXPORT-NOTES.txt instead of failing the whole export.
// Used by: download.go (RegisterRoutes) and internal/restore (`drift tree` writes the same walk into folders).
package export

import (
	"archive/zip"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"sort"
	"strings"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"

	"drift/internal/types"
	"drift/internal/types/pkg"
	"drift/internal/workspaces"
)

// Sink receives the entries of an export: a zip archive for the download, a folder tree for `drift tree`. An entry
// whose name ends in "/" is a folder. *zip.Writer is a Sink.
type Sink interface {
	// CreateHeader starts an entry and returns where its bytes go; the previous entry's writer is done after this call.
	CreateHeader(hdr *zip.FileHeader) (io.Writer, error)
	// Close finishes the export.
	Close() error
}

// Linker is a Sink that can take a stored file without reading it (a hard link or a dry run). Link reports false
// when it did not take the file, and the walk copies the bytes as usual.
type Linker interface {
	Link(hdr *zip.FileHeader, sha string) (bool, error)
}

// Filter is a Sink that wants only some entries (`drift tree --path`): the walk skips the work for the others.
type Filter interface {
	Wants(name string) bool
}

func wants(sink Sink, name string) bool {
	f, ok := sink.(Filter)
	return !ok || f.Wants(name)
}

// batchSize is how many items are loaded at once while streaming.
const batchSize = 200

// NotesName is the entry that lists what could not be exported.
const NotesName = "EXPORT-NOTES.txt"
const notesName = NotesName

func exportWorkspace(e *core.RequestEvent, blobs Blobs) error {
	id := e.Request.PathValue("id")
	if _, err := workspaces.RequireMember(e, id, workspaces.RoleMember); err != nil {
		return err
	}
	var ws struct {
		Name string `db:"name"`
	}
	if err := e.App.DB().NewQuery("SELECT name FROM workspaces WHERE id = {:id}").Bind(dbx.Params{"id": id}).One(&ws); err != nil {
		return router.NewNotFoundError("Workspace not found", nil)
	}

	h := e.Response.Header()
	h.Set("Content-Type", "application/zip")
	h.Set("Cache-Control", "private, no-store")
	h.Set("Content-Disposition", ContentDisposition("attachment",
		SanitizeFilename(strings.ReplaceAll(ws.Name, " ", "_"))+"_export_"+time.Now().UTC().Format("2006-01-02")+".zip"))
	e.Response.WriteHeader(200)

	if err := WriteWorkspace(e.Response, e.App.DB(), blobs, id); err != nil {
		log.Printf("[export] workspace %s: %v", id, err)
	}
	return nil
}

type folderRow struct {
	ID      string `db:"id"`
	Parent  string `db:"parent"`
	Name    string `db:"name"`
	Updated string `db:"updated"`
}

// treePaths maps folder ids to their path inside the archive, without a trailing slash.
type treePaths struct {
	folders map[string]folderRow
	memo    map[string]string
}

func (t *treePaths) folder(id string) string {
	if id == "" {
		return ""
	}
	if p, ok := t.memo[id]; ok {
		return p
	}
	f, ok := t.folders[id]
	if !ok {
		return "" // the parent is gone: the item moves to the top, rather than being lost
	}
	p := f.Name
	if parent := t.folder(f.Parent); parent != "" {
		p = parent + "/" + f.Name
	}
	t.memo[id] = p
	return p
}

func (t *treePaths) item(parent, name string) string {
	if dir := t.folder(parent); dir != "" {
		return dir + "/" + name
	}
	return name
}

// WriteWorkspace writes the export archive of a workspace to w.
func WriteWorkspace(w io.Writer, db dbx.Builder, blobs Blobs, workspace string) error {
	return WriteWorkspaceTo(zip.NewWriter(w), db, blobs, workspace)
}

// WriteWorkspaceTo walks the workspace into the sink and closes it. The zip download and `drift tree` share this one walk.
func WriteWorkspaceTo(zw Sink, db dbx.Builder, blobs Blobs, workspace string) error {
	var folders []folderRow
	if err := db.NewQuery("SELECT id, parent, name, updated FROM items WHERE workspace = {:ws} AND type = 'folder' AND deleted = '' AND hidden = 0").
		Bind(dbx.Params{"ws": workspace}).All(&folders); err != nil {
		return fmt.Errorf("list folders: %w", err)
	}
	tree := &treePaths{folders: make(map[string]folderRow, len(folders)), memo: map[string]string{}}
	for _, f := range folders {
		tree.folders[f.ID] = f
	}
	// A page folder is one .dpages file: it, and the folders inside it, are no directories of the archive.
	pageFolders, err := pageFolderIDs(db, workspace)
	if err != nil {
		return err
	}
	inPageFolder := func(id string) bool { // the folder is a page folder or lies inside one
		for ; id != ""; id = tree.folders[id].Parent {
			if pageFolders[id] {
				return true
			}
		}
		return false
	}
	taken := map[string]bool{} // top-level names, to keep tasks.csv from clashing
	for _, f := range folders {
		if inPageFolder(f.ID) {
			continue
		}
		if f.Parent == "" {
			taken[strings.ToLower(f.Name)] = true
		}
		dir := tree.folder(f.ID) + "/"
		if !wants(zw, dir) {
			continue
		}
		hdr := &zip.FileHeader{Name: dir, Method: zip.Store}
		hdr.SetModTime(parseTime(f.Updated))
		if _, err := zw.CreateHeader(hdr); err != nil {
			return err
		}
	}

	var notes []string
	for _, itemType := range []string{types.TypePage, pageFolderKind, types.TypeTasks, types.TypeWhiteboard, types.TypeBase, types.TypeSmart, types.TypeAlbum, types.TypeFile} {
		var ids []string
		if itemType == pageFolderKind {
			for id := range pageFolders {
				if !inPageFolder(tree.folders[id].Parent) {
					ids = append(ids, id)
				}
			}
			sort.Strings(ids)
		} else {
			var rows []struct {
				ID     string `db:"id"`
				Parent string `db:"parent"`
			}
			if err := db.NewQuery("SELECT id, parent FROM items WHERE workspace = {:ws} AND type = {:type} AND deleted = '' AND hidden = 0").
				Bind(dbx.Params{"ws": workspace, "type": itemType}).All(&rows); err != nil {
				return fmt.Errorf("list %s items: %w", itemType, err)
			}
			for _, r := range rows {
				if !inPageFolder(r.Parent) { // subpages are inside their page folder's package
					ids = append(ids, r.ID)
				}
			}
		}
		for start := 0; start < len(ids); start += batchSize {
			end := min(start+batchSize, len(ids))
			if err := writeBatch(zw, db, blobs, tree, itemType, ids[start:end], taken, nil, &notes); err != nil {
				return err
			}
		}
	}

	csvName := "tasks.csv"
	for n := 2; taken[strings.ToLower(csvName)]; n++ {
		csvName = fmt.Sprintf("tasks (%d).csv", n)
	}
	rows, err := taskRows(db, workspace)
	if err != nil {
		return err
	}
	if wants(zw, csvName) {
		cw, err := zw.CreateHeader(&zip.FileHeader{Name: csvName, Method: zip.Deflate})
		if err != nil {
			return err
		}
		if _, err := io.WriteString(cw, TasksCSV(rows)); err != nil {
			return err
		}
	}

	if len(notes) > 0 && wants(zw, notesName) {
		nw, err := zw.CreateHeader(&zip.FileHeader{Name: notesName, Method: zip.Deflate})
		if err != nil {
			return err
		}
		if _, err := io.WriteString(nw, "These items could not be exported:\n"+strings.Join(notes, "\n")+"\n"); err != nil {
			return err
		}
	}
	return zw.Close()
}

type exportRow struct {
	nativeItem
	Parent string `db:"parent"`
	SHA    string `db:"sha"`
	Mime   string `db:"mime"`
}

// writeBatch writes the items with the given ids. rename replaces the stored name of an item (a selection that holds
// two items of the same name needs this at the top level); it may be nil. Files whose type is already compressed
// (media, archives) are stored, the rest are deflated; native packages are zips themselves and are stored.
func writeBatch(zw Sink, db dbx.Builder, blobs Blobs, tree *treePaths, itemType string, ids []string, taken map[string]bool, rename map[string]string, notes *[]string) error {
	if itemType == pageFolderKind {
		return writePageFolders(zw, db, blobs, tree, ids, taken, rename, notes)
	}
	params := dbx.Params{}
	marks := make([]string, len(ids))
	for i, id := range ids {
		key := fmt.Sprintf("id%d", i)
		marks[i] = "{:" + key + "}"
		params[key] = id
	}
	var rows []exportRow
	err := db.NewQuery(`SELECT i.id, i.workspace, i.type, i.name, COALESCE(i.doc, '') AS doc, i.icon, i.color, COALESCE(i.cover, '') AS cover, COALESCE(i.tags, '') AS tags, i.updated, i.deleted, i.parent, COALESCE(b.sha256, '') AS sha, COALESCE(i.mime, '') AS mime
		FROM items i LEFT JOIN file_versions v ON v.id = i.currentVersion LEFT JOIN blobs b ON b.id = v.blob
		WHERE i.id IN (` + strings.Join(marks, ",") + `) ORDER BY i.id`).Bind(params).All(&rows)
	if err != nil {
		return fmt.Errorf("load %s items: %w", itemType, err)
	}

	for i := range rows {
		r := &rows[i]
		base := r.Name
		if renamed, ok := rename[r.ID]; ok {
			base = renamed
		}
		name := tree.item(r.Parent, base)
		if r.Parent == "" {
			taken[strings.ToLower(base)] = true
		}
		if !wants(zw, name) {
			continue
		}
		hdr := &zip.FileHeader{Name: name, Method: zip.Store}
		hdr.SetModTime(parseTime(r.Updated))

		if itemType == types.TypeFile {
			if !storedMime(r.Mime) {
				hdr.Method = zip.Deflate
			}
			if err := writeFile(zw, hdr, blobs, r.SHA); err != nil {
				if err == errNoBytes {
					*notes = append(*notes, name+": the file's content is not available")
					continue
				}
				return err
			}
			continue
		}
		doc, err := BuildDocument(db, blobs, &r.nativeItem)
		if err != nil {
			*notes = append(*notes, name+": "+err.Error())
			continue
		}
		pw, err := zw.CreateHeader(hdr)
		if err != nil {
			return err
		}
		if err := WriteDocument(pw, db, blobs, doc); err != nil {
			return fmt.Errorf("write %s: %w", name, err)
		}
	}
	return nil
}

// pageFolderIDs returns the live page folders of the workspace.
func pageFolderIDs(db dbx.Builder, workspace string) (map[string]bool, error) {
	var ids []string
	if err := db.NewQuery("SELECT id FROM items WHERE workspace = {:ws} AND type = 'folder' AND `index` != '' AND deleted = '' AND hidden = 0").
		Bind(dbx.Params{"ws": workspace}).Column(&ids); err != nil {
		return nil, fmt.Errorf("list page folders: %w", err)
	}
	out := make(map[string]bool, len(ids))
	for _, id := range ids {
		out[id] = true
	}
	return out, nil
}

// writePageFolders writes each page folder as one stored .dpages package.
func writePageFolders(zw Sink, db dbx.Builder, blobs Blobs, tree *treePaths, ids []string, taken map[string]bool, rename map[string]string, notes *[]string) error {
	for _, id := range ids {
		f, err := loadPageFolder(db, id)
		if err != nil {
			*notes = append(*notes, id+": "+err.Error())
			continue
		}
		base := f.FileName()
		if renamed, ok := rename[id]; ok {
			base = renamed
		}
		name := tree.item(f.Parent, base)
		if f.Parent == "" {
			taken[strings.ToLower(base)] = true
		}
		if !wants(zw, name) {
			continue
		}
		doc, err := buildPageFolder(db, blobs, f)
		if err != nil {
			*notes = append(*notes, name+": "+err.Error())
			continue
		}
		hdr := &zip.FileHeader{Name: name, Method: zip.Store}
		hdr.SetModTime(parseTime(f.Updated))
		pw, err := zw.CreateHeader(hdr)
		if err != nil {
			return err
		}
		if err := pkg.Write(pw, doc, blobs); err != nil {
			return fmt.Errorf("write %s: %w", name, err)
		}
	}
	return nil
}

var errNoBytes = fmt.Errorf("export: no stored bytes")

// writeFile copies a file's current version into the archive.
func writeFile(zw Sink, hdr *zip.FileHeader, blobs Blobs, sha string) error {
	if sha == "" {
		return errNoBytes
	}
	if ok, err := blobs.Has(sha); err != nil {
		return err
	} else if !ok {
		return errNoBytes
	}
	if l, ok := zw.(Linker); ok {
		if taken, err := l.Link(hdr, sha); err != nil || taken {
			return err
		}
	}
	rc, _, _, err := blobs.Open(sha)
	if err != nil {
		return err
	}
	defer rc.Close()
	fw, err := zw.CreateHeader(hdr)
	if err != nil {
		return err
	}
	_, err = io.Copy(fw, rc)
	return err
}

// taskRows loads the tasks of live task lists, by list name then position.
func taskRows(db dbx.Builder, workspace string) ([]TaskRow, error) {
	var rows []struct {
		Title       string `db:"title"`
		Description string `db:"description"`
		DueDate     string `db:"dueDate"`
		Priority    string `db:"priority"`
		List        string `db:"list"`
		Completed   bool   `db:"completed"`
		CompletedAt string `db:"completedAt"`
		Subtasks    string `db:"subtasks"`
	}
	err := db.NewQuery("SELECT t.title, COALESCE(t.description, '') AS description, COALESCE(t.dueDate, '') AS dueDate, COALESCE(t.priority, '') AS priority, l.name AS list, t.completed, COALESCE(t.completedAt, '') AS completedAt, COALESCE(t.subtasks, '') AS subtasks FROM tasks t JOIN items l ON l.id = t.list WHERE t.workspace = {:ws} AND l.deleted = '' ORDER BY l.name COLLATE NOCASE, t.`order`, t.created, t.id").
		Bind(dbx.Params{"ws": workspace}).All(&rows)
	if err != nil {
		return nil, fmt.Errorf("list tasks: %w", err)
	}
	out := make([]TaskRow, len(rows))
	for i, r := range rows {
		var subtasks []any
		_ = json.Unmarshal([]byte(r.Subtasks), &subtasks) // an unreadable column is an empty list
		out[i] = TaskRow{Title: r.Title, Description: r.Description, DueDate: r.DueDate, Priority: r.Priority,
			List: r.List, Completed: r.Completed, CompletedAt: r.CompletedAt, Subtasks: subtasks}
	}
	return out, nil
}

func parseTime(s string) time.Time {
	t, err := time.Parse("2006-01-02 15:04:05.000Z", s)
	if err != nil {
		return time.Time{}
	}
	return t
}
