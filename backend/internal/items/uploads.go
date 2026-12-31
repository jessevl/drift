// @file uploads.go
// @description Item operations behind uploads: find an item by name, create a file item with its first version, add a version, create or replace a native item from a package, and ensure nested folders.
// Used by: internal/uploads (tus completion, the batch endpoint, folder ensure).
//
// Everything here takes the caller's transaction, so an upload either leaves a complete item (row, version, blob
// reference, counters) or nothing. Items are created through record saves, which run the create hook: it validates
// the parent, picks a free name ("Name (2)") and adds the item to its ancestors' counters.
package items

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/types"

	"drift/internal/blobs"
	t "drift/internal/types"
)

// MaxEnsurePaths bounds the paths of one ensure request.
const MaxEnsurePaths = 5000

// maxFolderDepth bounds how deep one path may go.
const maxFolderDepth = 64

// Found is a live item located by name.
type Found struct {
	ID   string `db:"id"`
	Type string `db:"type"`
	Name string `db:"name"`
	Size int64  `db:"size"`
	// Index is the id of the index page when the item is a page folder.
	Index string `db:"index"`
}

// IsPageFolder reports whether the item is a page folder.
func (f *Found) IsPageFolder() bool { return f.Type == t.TypeFolder && f.Index != "" }

// ResolveParent returns the folder id an upload goes into: "" for the workspace root ("" or "root" are accepted),
// else the id of a live folder of the workspace.
func ResolveParent(app core.App, workspace, parent string) (string, error) {
	if isRootTarget(parent) {
		return "", nil
	}
	r, err := loadRow(app.DB(), parent)
	if err != nil || !r.live() || r.Workspace != workspace {
		return "", errNotFound("Folder not found")
	}
	if !r.isFolder() {
		return "", errInvalid("The destination must be a folder")
	}
	return r.ID, nil
}

// FindByName returns the live item that uses the name in the folder (Unicode case-insensitively), or nil.
func FindByName(app core.App, workspace, parent, name string) (*Found, error) {
	var f Found
	err := app.DB().NewQuery("SELECT id, type, name, size, `index` FROM items " +
		`WHERE workspace = {:ws} AND parent = {:parent} AND nameKey = {:key} AND deleted = '' LIMIT 1`).
		Bind(dbx.Params{"ws": workspace, "parent": parent, "key": nameKey(name)}).One(&f)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("find %q in %s: %w", name, parent, err)
	}
	return &f, nil
}

// NewFile describes a file item to create from an ingested blob.
type NewFile struct {
	// ID is the item's id when the caller chose one; "" makes a new one.
	ID        string
	Workspace string
	Parent    string // a folder id or ""
	Name      string
	Mime      string
	Actor     string
	Blob      *blobs.Blob
	// Warning is stored in meta.warning, for example when a native package was invalid and became a plain file.
	Warning string
	// Hidden marks WebDAV client junk (._* and .DS_Store): stored, but never listed, searched or counted.
	Hidden bool
	// TakenHint is the best date known before the file is read: the one in its name, or its modified time on the
	// sender's device. A new image or video gets it as its capture date instead of the upload time; the extraction job replaces it when the file's own metadata has a date. Zero: none.
	TakenHint time.Time
}

// CreateFile creates a file item and its first version in the folder and returns the item's id and final name (the
// name gets a " (2)" suffix when it is taken).
func CreateFile(tx core.App, in NewFile) (id, name string, err error) {
	col, err := tx.FindCachedCollectionByNameOrId("items")
	if err != nil {
		return "", "", err
	}
	rec := core.NewRecord(col)
	rec.Id = in.ID
	rec.Set("workspace", in.Workspace)
	rec.Set("parent", in.Parent)
	rec.Set("name", in.Name)
	rec.Set("type", t.TypeFile)
	rec.Set("mime", in.Mime)
	rec.Set("size", in.Blob.Size)
	rec.Set("createdBy", in.Actor)
	rec.Set("updatedBy", in.Actor)
	rec.Set("hidden", in.Hidden)
	if strings.HasPrefix(in.Mime, "image/") || strings.HasPrefix(in.Mime, "video/") {
		taken := now()
		if !in.TakenHint.IsZero() {
			taken = in.TakenHint
		}
		rec.Set("takenAt", dbTime(taken)) // the capture date replaces it once the extraction job has read the file
	}
	if in.Warning != "" {
		rec.Set("meta", map[string]string{"warning": in.Warning})
	}
	if err := tx.Save(rec); err != nil {
		return "", "", fmt.Errorf("create file %q: %w", in.Name, err)
	}
	if err := insertVersion(tx, newID(), rec.Id, in.Actor, in.Blob, in.Mime); err != nil {
		return "", "", err
	}
	return rec.Id, rec.GetString("name"), nil
}

// insertVersion adds a version row, takes a reference on its blob and makes it the item's current version.
func insertVersion(tx core.App, version, item, actor string, b *blobs.Blob, mime string) error {
	if _, err := tx.DB().NewQuery(`INSERT INTO file_versions (id, created, item, blob, size, mime, createdBy)
		VALUES ({:id}, {:now}, {:item}, {:blob}, {:size}, {:mime}, {:actor})`).
		Bind(dbx.Params{"id": version, "now": dbTime(now()), "item": item, "blob": b.ID, "size": b.Size, "mime": mime, "actor": actor}).Execute(); err != nil {
		return fmt.Errorf("add version to %s: %w", item, err)
	}
	if err := blobs.Claim(tx, b.ID); err != nil {
		return err
	}
	if _, err := tx.DB().NewQuery("UPDATE items SET currentVersion = {:v} WHERE id = {:id}").Bind(dbx.Params{"v": version, "id": item}).Execute(); err != nil {
		return fmt.Errorf("point %s at its version: %w", item, err)
	}
	return nil
}

// AddVersion makes the blob the new current version of an existing file: the size and type follow it, the old
// thumbnails are dropped (the thumbnail job writes new ones) and the ancestors' sizes change by the difference.
func AddVersion(tx core.App, fileID, actor string, b *blobs.Blob, mime string) error {
	return AddVersionWithID(tx, "", fileID, actor, b, mime)
}

// AddVersionWithID is AddVersion with an id the caller chose for the version; "" makes a new one.
func AddVersionWithID(tx core.App, versionID, fileID, actor string, b *blobs.Blob, mime string) error {
	if versionID == "" {
		versionID = newID()
	}
	r, err := loadRow(tx.DB(), fileID)
	if err != nil {
		return err
	}
	if !r.live() || r.Type != t.TypeFile {
		return errInvalid("Only files can receive a new version")
	}
	if err := insertVersion(tx, versionID, fileID, actor, b, mime); err != nil {
		return err
	}
	return applyContent(tx, r, actor, b, mime)
}

// applyContent makes the item follow its current version: size and type change, what the old bytes yielded (text,
// dates, dimensions) is dropped with the thumbnails (the extraction job refills it), and the ancestors' sizes change
// by the difference.
func applyContent(tx core.App, r *row, actor string, b *blobs.Blob, mime string) error {
	media := strings.HasPrefix(mime, "image/") || strings.HasPrefix(mime, "video/")
	// A photo or video keeps its capture date, position (lat, lon), place and camera across a new version: the extraction
	// job overwrites them when the new bytes carry their own, and where they do not (an export without EXIF) the old ones
	// stay, so a photo never jumps to "today" because it was edited or an earlier version was restored.
	var prev struct {
		Mime string `db:"mime"`
		Meta string `db:"meta"`
	}
	if media {
		if err := tx.DB().NewQuery("SELECT COALESCE(mime, '') AS mime, COALESCE(meta, '') AS meta FROM items WHERE id = {:id}").Bind(dbx.Params{"id": r.ID}).One(&prev); err != nil {
			return fmt.Errorf("read %s: %w", r.ID, err)
		}
	}
	keepMedia := media && (strings.HasPrefix(prev.Mime, "image/") || strings.HasPrefix(prev.Mime, "video/"))
	var kept any // NULL
	if keepMedia {
		kept = keptMediaMeta(prev.Meta)
	}
	if _, err := tx.DB().NewQuery(`UPDATE items SET size = {:size}, mime = {:mime}, thumbs = NULL, thumbHash = '', docText = '', excerpt = '', meta = {:meta},
		takenAt = CASE WHEN {:keep} = 1 THEN takenAt WHEN {:mime} LIKE 'image/%' OR {:mime} LIKE 'video/%' THEN {:now} ELSE '' END,
		lat = CASE WHEN {:keep} = 1 THEN lat ELSE 0 END, lon = CASE WHEN {:keep} = 1 THEN lon ELSE 0 END,
		updated = {:now}, updatedBy = {:actor}, lastEditedBy = {:actor}
		WHERE id = {:id}`).
		Bind(dbx.Params{"size": b.Size, "mime": mime, "meta": kept, "keep": boolInt(keepMedia), "now": dbTime(now()), "actor": actor, "id": r.ID}).Execute(); err != nil {
		return fmt.Errorf("update %s: %w", r.ID, err)
	}
	return adjustSize(tx, ancestorsOf(r.Path), b.Size-r.Size)
}

// keptMediaMeta is the part of a photo's meta that outlives a new version: its camera, place and position source.
// Dimensions, groups and the like belong to the old bytes and are refilled by the jobs.
func keptMediaMeta(meta string) any {
	if meta == "" {
		return nil
	}
	var all map[string]any
	if json.Unmarshal([]byte(meta), &all) != nil {
		return nil
	}
	out := map[string]any{}
	for _, k := range []string{"exif", "place", "geo", "geoSource", "tz"} {
		if v, ok := all[k]; ok {
			out[k] = v
		}
	}
	if len(out) == 0 {
		return nil
	}
	b, _ := json.Marshal(out)
	return string(b)
}

// ReplaceVersionBlob points an editing-session version at a newer blob. It is the one exception to "versions are
// immutable rows": the document editor saves many times in one session, and every save moves the same
// version forward instead of adding fifty. The old blob loses its reference (the garbage collector removes it after
// its grace period); the item must still be at that version.
func ReplaceVersionBlob(tx core.App, fileID, versionID, actor string, b *blobs.Blob, mime string) error {
	r, err := loadRow(tx.DB(), fileID)
	if err != nil {
		return err
	}
	if !r.live() || r.Type != t.TypeFile {
		return errInvalid("Only files can receive a new version")
	}
	var v struct {
		Blob    string `db:"blob"`
		Current bool   `db:"current"`
	}
	err = tx.DB().NewQuery(`SELECT v.blob AS blob, (v.id = i.currentVersion) AS current FROM file_versions v JOIN items i ON i.id = v.item
		WHERE v.id = {:v} AND v.item = {:i}`).Bind(dbx.Params{"v": versionID, "i": fileID}).One(&v)
	if err != nil {
		return fmt.Errorf("read version %s: %w", versionID, err)
	}
	if !v.Current {
		return errConflictMsg("The file changed since this editing session started")
	}
	if v.Blob != b.ID {
		if _, err := tx.DB().NewQuery("UPDATE file_versions SET blob = {:blob}, size = {:size}, mime = {:mime} WHERE id = {:id}").
			Bind(dbx.Params{"blob": b.ID, "size": b.Size, "mime": mime, "id": versionID}).Execute(); err != nil {
			return fmt.Errorf("move version %s: %w", versionID, err)
		}
		if err := blobs.AdjustRef(tx, v.Blob, -1, now()); err != nil {
			return err
		}
		if err := blobs.Claim(tx, b.ID); err != nil {
			return err
		}
	}
	return applyContent(tx, r, actor, b, mime)
}

// NewNative describes a native item restored from an uploaded package.
type NewNative struct {
	// ID is the item's id when the caller chose one; "" makes a new one.
	ID        string
	Workspace string
	Parent    string
	Name      string
	Type      string
	Actor     string
	Doc       json.RawMessage // the stored document; a task list's "tasks" array is split off into rows
	Meta      json.RawMessage // manifest meta: icon, color, cover, tags
	// Report, when set, receives what an album package could not resolve to photos of the workspace.
	Report *AlbumReport
}

// CreateNative creates a page, task list or whiteboard from a package and returns its id and final name.
func CreateNative(tx core.App, in NewNative) (id, name string, err error) {
	col, err := tx.FindCachedCollectionByNameOrId("items")
	if err != nil {
		return "", "", err
	}
	doc, tasks, err := splitTasks(in.Type, in.Doc)
	if err != nil {
		return "", "", err
	}
	doc, entries, err := splitAlbum(in.Type, doc)
	if err != nil {
		return "", "", err
	}
	rec := core.NewRecord(col)
	rec.Id = in.ID
	rec.Set("workspace", in.Workspace)
	rec.Set("parent", in.Parent)
	rec.Set("name", in.Name)
	rec.Set("type", in.Type)
	rec.Set("doc", string(doc))
	rec.Set("createdBy", in.Actor)
	rec.Set("updatedBy", in.Actor)
	applyMeta(rec, in.Meta)
	if err := tx.Save(rec); err != nil {
		return "", "", fmt.Errorf("create %s %q: %w", in.Type, in.Name, err)
	}
	if err := insertTasks(tx, in.Workspace, rec.Id, in.Actor, tasks); err != nil {
		return "", "", err
	}
	report, err := insertAlbumEntries(tx, in.Workspace, rec.Id, in.Actor, entries)
	if err != nil {
		return "", "", err
	}
	if in.Report != nil {
		*in.Report = report
	}
	return rec.Id, rec.GetString("name"), nil
}

// ReplaceNative overwrites the document of an existing native item with the package's (the "replace" conflict mode
// for native files). Task lists get the package's tasks instead of their own.
// A non-nil report receives what an album package could not resolve.
func ReplaceNative(tx core.App, id, actor string, doc json.RawMessage, meta json.RawMessage, report *AlbumReport) error {
	rec, err := tx.FindRecordById("items", id)
	if err != nil {
		return errNotFound("Item not found")
	}
	stored, tasks, err := splitTasks(rec.GetString("type"), doc)
	if err != nil {
		return err
	}
	stored, entries, err := splitAlbum(rec.GetString("type"), stored)
	if err != nil {
		return err
	}
	rec.Set("doc", string(stored))
	rec.Set("updatedBy", actor)
	applyMeta(rec, meta)
	if err := tx.Save(rec); err != nil {
		return fmt.Errorf("replace %s: %w", id, err)
	}
	if rec.GetString("type") == t.TypeAlbum {
		if _, err := tx.DB().NewQuery("DELETE FROM album_items WHERE album = {:id}").Bind(dbx.Params{"id": id}).Execute(); err != nil {
			return fmt.Errorf("clear photos of %s: %w", id, err)
		}
		got, err := insertAlbumEntries(tx, rec.GetString("workspace"), id, actor, entries)
		if report != nil {
			*report = got
		}
		return err
	}
	if rec.GetString("type") != t.TypeTasks {
		return nil
	}
	if _, err := tx.DB().NewQuery("DELETE FROM task_tags WHERE task IN (SELECT id FROM tasks WHERE list = {:id})").Bind(dbx.Params{"id": id}).Execute(); err != nil {
		return fmt.Errorf("clear task tags of %s: %w", id, err)
	}
	if _, err := tx.DB().NewQuery("DELETE FROM tasks WHERE list = {:id}").Bind(dbx.Params{"id": id}).Execute(); err != nil {
		return fmt.Errorf("clear tasks of %s: %w", id, err)
	}
	return insertTasks(tx, rec.GetString("workspace"), id, actor, tasks)
}

// applyMeta copies the manifest's icon, color, cover and tags onto the record where they have the right shape.
func applyMeta(rec *core.Record, raw json.RawMessage) {
	if len(raw) == 0 {
		return
	}
	var meta struct {
		Icon  string          `json:"icon"`
		Color string          `json:"color"`
		Cover json.RawMessage `json:"cover"`
		Tags  json.RawMessage `json:"tags"`
	}
	if json.Unmarshal(raw, &meta) != nil {
		return
	}
	if len(meta.Icon) <= 50 {
		rec.Set("icon", meta.Icon)
	}
	if len(meta.Color) <= 20 {
		rec.Set("color", meta.Color)
	}
	if c := strings.TrimSpace(string(meta.Cover)); c != "" && c != "null" && len(c) <= 2000 {
		rec.Set("cover", types.JSONRaw(meta.Cover))
	}
	if g := strings.TrimSpace(string(meta.Tags)); strings.HasPrefix(g, "[") && len(g) <= 10_000 {
		rec.Set("tags", types.JSONRaw(meta.Tags))
	}
}

// splitTasks removes the "tasks" array a task list package carries from its document. Other types pass unchanged.
func splitTasks(itemType string, doc json.RawMessage) (stored json.RawMessage, tasks []json.RawMessage, err error) {
	if itemType != t.TypeTasks {
		return doc, nil, nil
	}
	var obj map[string]json.RawMessage
	if err := json.Unmarshal(doc, &obj); err != nil {
		return nil, nil, errInvalid("The task list document is not an object")
	}
	if raw, ok := obj["tasks"]; ok {
		if err := json.Unmarshal(raw, &tasks); err != nil {
			return nil, nil, errInvalid("The task list's tasks are not an array")
		}
		delete(obj, "tasks")
	}
	stored, err = json.Marshal(obj)
	return stored, tasks, err
}

// packageTask is the part of a task in doc.json that is stored in columns.
type packageTask struct {
	Title               string          `json:"title"`
	Description         string          `json:"description"`
	DueDate             string          `json:"dueDate"`
	DueTime             *int            `json:"dueTime"`
	DurationMinutes     int             `json:"durationMinutes"`
	Priority            string          `json:"priority"`
	SectionID           string          `json:"sectionId"`
	Completed           bool            `json:"completed"`
	CompletedAt         string          `json:"completedAt"`
	Subtasks            json.RawMessage `json:"subtasks"`
	Recurrence          json.RawMessage `json:"recurrence"`
	CopySubtasksOnRecur bool            `json:"copySubtasksOnRecur"`
	Order               float64         `json:"order"`
	Tag                 string          `json:"tag"`
	LinkedItems         json.RawMessage `json:"linkedItems"`
}

// insertTasks stores the package's tasks as rows of the list. Task ids are not kept: re-uploading a download into the
// same workspace must not collide with the original's rows.
func insertTasks(tx core.App, workspace, list, actor string, tasks []json.RawMessage) error {
	if len(tasks) == 0 {
		return nil
	}
	col, err := tx.FindCachedCollectionByNameOrId("tasks")
	if err != nil {
		return err
	}
	for i, raw := range tasks {
		var pt packageTask
		if err := json.Unmarshal(raw, &pt); err != nil {
			return errInvalid("tasks[%d] is not a task: %v", i, err)
		}
		rec := core.NewRecord(col)
		rec.Set("workspace", workspace)
		rec.Set("list", list)
		rec.Set("title", pt.Title)
		rec.Set("description", pt.Description)
		rec.Set("dueDate", pt.DueDate)
		rec.Set("durationMinutes", pt.DurationMinutes)
		if pt.DueTime != nil {
			rec.Set("dueTime", *pt.DueTime)
		}
		rec.Set("priority", pt.Priority)
		rec.Set("sectionId", pt.SectionID)
		rec.Set("completed", pt.Completed)
		rec.Set("completedAt", pt.CompletedAt)
		rec.Set("copySubtasksOnRecur", pt.CopySubtasksOnRecur)
		rec.Set("order", pt.Order)
		rec.Set("tag", pt.Tag)
		rec.Set("createdBy", actor)
		for field, v := range map[string]json.RawMessage{"subtasks": pt.Subtasks, "recurrence": pt.Recurrence, "linkedItems": pt.LinkedItems} {
			if s := strings.TrimSpace(string(v)); s != "" && s != "null" {
				rec.Set(field, types.JSONRaw(v))
			}
		}
		if err := tx.Save(rec); err != nil {
			return fmt.Errorf("restore task %d of %s: %w", i, list, err)
		}
	}
	return nil
}

// EnsureFolders creates the folders named by the relative paths ("a/b/c") below parent that do not exist yet and
// returns each path's folder id. It is idempotent: existing folders (live, ASCII case-insensitive name match) are
// reused. Empty segments are ignored; the call fails as a whole if a name is invalid, and then creates nothing
// when the caller's transaction rolls back.
func EnsureFolders(tx core.App, actor, workspace, parent string, paths []string) (map[string]string, error) {
	if len(paths) > MaxEnsurePaths {
		return nil, errInvalid("At most %d paths per request", MaxEnsurePaths)
	}
	parent, err := ResolveParent(tx, workspace, parent)
	if err != nil {
		return nil, err
	}
	col, err := tx.FindCachedCollectionByNameOrId("items")
	if err != nil {
		return nil, err
	}

	byPrefix := map[string]string{} // "a/b" -> folder id, for every prefix seen so far
	out := make(map[string]string, len(paths))
	for _, p := range paths {
		segments := splitRelative(p)
		if len(segments) == 0 {
			out[p] = parent
			continue
		}
		if len(segments) > maxFolderDepth {
			return nil, errInvalid("Folder path is more than %d levels deep", maxFolderDepth)
		}
		current, prefix := parent, ""
		for _, seg := range segments {
			name, err := t.NormalizeName(t.TypeFolder, seg)
			if err != nil {
				return nil, errInvalid("Invalid folder name %q: %v", seg, err)
			}
			prefix += "/" + nameKey(name)
			if id, ok := byPrefix[prefix]; ok {
				current = id
				continue
			}
			id, err := ensureFolder(tx, col, actor, workspace, current, name)
			if err != nil {
				return nil, err
			}
			byPrefix[prefix], current = id, id
		}
		out[p] = current
	}
	return out, nil
}

// splitRelative splits an uploaded relative path into its non-empty segments.
func splitRelative(p string) []string {
	var segments []string
	for _, s := range strings.Split(strings.ReplaceAll(p, "\\", "/"), "/") {
		if strings.TrimSpace(s) != "" {
			segments = append(segments, s)
		}
	}
	return segments
}

// ensureFolder finds the live folder with the name in parent or creates it.
func ensureFolder(tx core.App, col *core.Collection, actor, workspace, parent, name string) (string, error) {
	var id string
	err := tx.DB().NewQuery(`SELECT id FROM items WHERE workspace = {:ws} AND parent = {:parent} AND nameKey = {:key}
		AND deleted = '' AND type = 'folder' LIMIT 1`).Bind(dbx.Params{"ws": workspace, "parent": parent, "key": nameKey(name)}).Row(&id)
	if err == nil {
		return id, nil
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return "", err
	}
	rec := core.NewRecord(col)
	rec.Set("workspace", workspace)
	rec.Set("parent", parent)
	rec.Set("name", name)
	rec.Set("type", t.TypeFolder)
	rec.Set("createdBy", actor)
	rec.Set("updatedBy", actor)
	if err := tx.Save(rec); err != nil {
		return "", fmt.Errorf("create folder %q: %w", name, err)
	}
	return rec.Id, nil
}

// CreateFolder creates a new folder in the folder (never reusing an existing one, unlike EnsureFolders) and returns
// its id and final name: a taken name gets a " (2)" suffix.
func CreateFolder(tx core.App, actor, workspace, parent, name string) (id, final string, err error) {
	col, err := tx.FindCachedCollectionByNameOrId("items")
	if err != nil {
		return "", "", err
	}
	clean, err := t.NormalizeName(t.TypeFolder, name)
	if err != nil {
		return "", "", errInvalid("Invalid folder name %q: %v", name, err)
	}
	rec := core.NewRecord(col)
	rec.Set("workspace", workspace)
	rec.Set("parent", parent)
	rec.Set("name", clean)
	rec.Set("type", t.TypeFolder)
	rec.Set("createdBy", actor)
	rec.Set("updatedBy", actor)
	if err := tx.Save(rec); err != nil {
		return "", "", fmt.Errorf("create folder %q: %w", clean, err)
	}
	return rec.Id, rec.GetString("name"), nil
}
