// @file document.go
// @description Builds the package document of a native item: its stored doc (task lists with their tasks), metadata and the assets it references.
// Used by: download.go and the workspace export; WebDAV and uploads reuse it.
package export

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"strconv"
	"strings"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/albumdoc"
	"drift/internal/basepack"
	"drift/internal/smart"
	"drift/internal/types"
	"drift/internal/types/pkg"
)

// Blobs is the part of the blob store the export needs.
type Blobs interface {
	pkg.AssetSource
	// Has reports whether the bytes of a hash are stored (a placeholder row for a not yet uploaded asset has none).
	Has(sha string) (bool, error)
	// Serve answers the request with the blob's bytes under a file name (Range requests included), or redirects to a
	// pre-signed URL on S3 when the server is set up for it. Access control is the caller's.
	Serve(e *core.RequestEvent, sha, name, mime string, attachment bool) error
}

// nativeItem is the stored row of a page, task list or whiteboard.
type nativeItem struct {
	ID        string `db:"id"`
	Workspace string `db:"workspace"`
	Type      string `db:"type"`
	Name      string `db:"name"`
	Doc       string `db:"doc"`
	Icon      string `db:"icon"`
	Color     string `db:"color"`
	Cover     string `db:"cover"`
	Tags      string `db:"tags"`
	Updated   string `db:"updated"`
	Deleted   string `db:"deleted"`
}

const nativeColumns = "id, workspace, type, name, COALESCE(doc, '') AS doc, icon, color, COALESCE(cover, '') AS cover, COALESCE(tags, '') AS tags, updated, deleted"

// emptyDocs are the documents of items that have never been edited.
var emptyDocs = map[string]string{
	types.TypePage:       `{}`,
	types.TypeTasks:      `{"sections":[],"viewSettings":{}}`,
	types.TypeWhiteboard: `{"elements":{},"appState":{},"files":{}}`,
	types.TypeBase:       `{"version":1,"primaryField":"","fields":{},"fieldOrder":[],"views":{},"viewOrder":[],"autoSeq":1}`,
	types.TypeSmart:      smart.EmptyDoc,
	types.TypeAlbum:      albumdoc.EmptyDoc,
}

// BuildDocument assembles the package document of the item. Assets whose bytes are not stored are left out, so the
// package never promises bytes the writer cannot deliver.
func BuildDocument(db dbx.Builder, blobs Blobs, it *nativeItem) (pkg.Document, error) {
	doc := strings.TrimSpace(it.Doc)
	if doc == "" || doc == "null" {
		doc = emptyDocs[it.Type]
	}
	raw := json.RawMessage(doc)

	if it.Type == types.TypeTasks {
		withTasks, err := tasksDoc(db, it.ID, raw)
		if err != nil {
			return pkg.Document{}, err
		}
		raw = withTasks
	}

	if it.Type == types.TypeAlbum {
		withEntries, err := albumDoc(db, it.ID, raw)
		if err != nil {
			return pkg.Document{}, err
		}
		raw = withEntries
	}

	meta, err := metaOf(it)
	if err != nil {
		return pkg.Document{}, err
	}
	// No ID: only the index page of a page folder carries its id in the manifest (set by the page folder builder). A plain
	// package must not name its item, or a copy of the file would come back with different bytes.
	assets, err := assetsOf(db, blobs, it.ID)
	if err != nil {
		return pkg.Document{}, err
	}
	return pkg.Document{Type: it.Type, Meta: meta, Doc: raw, Assets: assets}, nil
}

// WriteDocument writes the package of doc. A base streams its rows from the database (they are never part of the
// document), so it needs the database too; the other types are written from the document alone.
func WriteDocument(w io.Writer, db dbx.Builder, src pkg.AssetSource, doc pkg.Document) error {
	if doc.Type == types.TypeBase {
		return basepack.Write(w, db, doc, src)
	}
	return pkg.Write(w, doc, src)
}

// DocumentOf builds the package document of the native item with the id, for callers that stream or measure the
// package themselves (WebDAV). It returns sql.ErrNoRows when there is no such item.
func DocumentOf(db dbx.Builder, blobs Blobs, id string) (pkg.Document, error) {
	it, err := loadNative(db, id)
	if err != nil {
		return pkg.Document{}, err
	}
	return BuildDocument(db, blobs, it)
}

// metaOf is the manifest meta object: icon, color, cover and tags.
func metaOf(it *nativeItem) (json.RawMessage, error) {
	asJSON := func(s string, fallback string) json.RawMessage {
		if s = strings.TrimSpace(s); s == "" || !json.Valid([]byte(s)) {
			return json.RawMessage(fallback)
		}
		return json.RawMessage(s)
	}
	str := func(s string) json.RawMessage {
		if s == "" {
			return json.RawMessage("null")
		}
		b, _ := json.Marshal(s)
		return b
	}
	return json.Marshal(map[string]json.RawMessage{
		"icon":  str(it.Icon),
		"color": str(it.Color),
		"cover": asJSON(it.Cover, "null"),
		"tags":  asJSON(it.Tags, "[]"),
	})
}

// taskJSON is a task as it appears in doc.json.
type taskJSON struct {
	ID                  string          `db:"id" json:"id"`
	Title               string          `db:"title" json:"title"`
	Description         string          `db:"description" json:"description,omitempty"`
	DueDate             string          `db:"dueDate" json:"dueDate,omitempty"`
	DueTime             *int            `db:"-" json:"dueTime,omitempty"`
	DurationMinutes     int             `db:"durationMinutes" json:"durationMinutes,omitempty"`
	Priority            string          `db:"priority" json:"priority,omitempty"`
	SectionID           string          `db:"sectionId" json:"sectionId,omitempty"`
	Completed           bool            `db:"completed" json:"completed"`
	CompletedAt         string          `db:"completedAt" json:"completedAt,omitempty"`
	Subtasks            json.RawMessage `db:"-" json:"subtasks,omitempty"`
	Recurrence          json.RawMessage `db:"-" json:"recurrence,omitempty"`
	CopySubtasksOnRecur bool            `db:"copySubtasksOnRecur" json:"copySubtasksOnRecur,omitempty"`
	Order               float64         `db:"order" json:"order"`
	Tag                 string          `db:"tag" json:"tag,omitempty"`
	LinkedItems         json.RawMessage `db:"-" json:"linkedItems,omitempty"`

	// The JSON columns are scanned as text and decoded into the fields above.
	SubtasksText    string `db:"subtasks" json:"-"`
	RecurrenceText  string `db:"recurrence" json:"-"`
	DueTimeText     string `db:"dueTime" json:"-"`
	LinkedItemsText string `db:"linkedItems" json:"-"`
}

// tasksDoc adds the list's tasks, in order, to the stored document of a task list.
func tasksDoc(db dbx.Builder, list string, stored json.RawMessage) (json.RawMessage, error) {
	var rows []taskJSON
	err := db.NewQuery("SELECT id, title, COALESCE(description, '') AS description, COALESCE(dueDate, '') AS dueDate, COALESCE(dueTime, '') AS dueTime, durationMinutes, COALESCE(priority, '') AS priority, COALESCE(sectionId, '') AS sectionId, completed, COALESCE(completedAt, '') AS completedAt, COALESCE(subtasks, '') AS subtasks, COALESCE(recurrence, '') AS recurrence, copySubtasksOnRecur, `order`, COALESCE(tag, '') AS tag, COALESCE(linkedItems, '') AS linkedItems FROM tasks WHERE list = {:list} ORDER BY `order`, created, id").
		Bind(dbx.Params{"list": list}).All(&rows)
	if err != nil {
		return nil, fmt.Errorf("export tasks of %s: %w", list, err)
	}
	for i := range rows {
		rows[i].Subtasks = validJSON(rows[i].SubtasksText)
		rows[i].Recurrence = validJSON(rows[i].RecurrenceText)
		rows[i].LinkedItems = validJSON(rows[i].LinkedItemsText)
		if v, err := strconv.Atoi(strings.TrimSpace(rows[i].DueTimeText)); err == nil {
			rows[i].DueTime = &v
		}
	}
	if rows == nil {
		rows = []taskJSON{}
	}

	var doc map[string]json.RawMessage
	if err := json.Unmarshal(stored, &doc); err != nil {
		return nil, fmt.Errorf("export task list %s: stored document: %w", list, err)
	}
	encoded, err := json.Marshal(rows)
	if err != nil {
		return nil, err
	}
	doc["tasks"] = encoded
	return json.Marshal(doc)
}

// validJSON drops empty and "null" columns so they are omitted from the task.
func validJSON(column string) json.RawMessage {
	s := strings.TrimSpace(column)
	if s == "" || s == "null" || s == "[]" || !json.Valid([]byte(s)) {
		return nil
	}
	return json.RawMessage(s)
}

// assetsOf lists the stored assets the item references.
func assetsOf(db dbx.Builder, blobs Blobs, item string) ([]pkg.AssetInfo, error) {
	var rows []struct {
		SHA  string `db:"sha256"`
		Mime string `db:"mime"`
		Size int64  `db:"size"`
	}
	err := db.NewQuery(`SELECT DISTINCT b.sha256, b.mime, b.size FROM item_assets a JOIN blobs b ON b.id = a.blob WHERE a.item = {:item} ORDER BY b.sha256`).
		Bind(dbx.Params{"item": item}).All(&rows)
	if err != nil {
		return nil, fmt.Errorf("export assets of %s: %w", item, err)
	}
	var out []pkg.AssetInfo
	for _, r := range rows {
		ok, err := blobs.Has(r.SHA)
		if err != nil {
			return nil, err
		}
		if ok {
			out = append(out, pkg.AssetInfo{SHA256: r.SHA, Ext: extFor(r.Mime), Size: r.Size})
		}
	}
	return out, nil
}

var knownExts = map[string]string{
	"image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp", "image/svg+xml": "svg",
	"image/avif": "avif", "application/pdf": "pdf", "video/mp4": "mp4", "video/webm": "webm", "audio/mpeg": "mp3",
}

// extFor picks the file extension of an asset entry from its type. It is informational: readers use the hash.
func extFor(mime string) string {
	mime = strings.ToLower(strings.TrimSpace(strings.SplitN(mime, ";", 2)[0]))
	if ext, ok := knownExts[mime]; ok {
		return ext
	}
	if i := strings.LastIndexByte(mime, '/'); i >= 0 {
		var b strings.Builder
		for _, r := range mime[i+1:] {
			if (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9') {
				b.WriteRune(r)
			}
		}
		if s := b.String(); s != "" && len(s) <= 10 {
			return s
		}
	}
	return "bin"
}

// loadNative returns the native item, or sql.ErrNoRows.
func loadNative(db dbx.Builder, id string) (*nativeItem, error) {
	var it nativeItem
	err := db.NewQuery("SELECT " + nativeColumns + " FROM items WHERE id = {:id}").Bind(dbx.Params{"id": id}).One(&it)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, sql.ErrNoRows
	}
	return &it, err
}
