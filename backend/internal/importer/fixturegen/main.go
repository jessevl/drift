// @file main.go
// @description Builds the Planneer test fixture: a pb_data directory (data.db and storage/) with the schema of Planneer at a73f6b2 and a small workspace that exercises every mapping of the importer.
// Based on planneer@a73f6b2:backend/migrations/001_initial_schema.go, 021_restore_post_v17_schema.go and 024_remove_pinned_fields.go
//
// Run it from backend/ with `go run ./internal/importer/fixturegen -out internal/importer/testdata/planneer`; the output
// is committed. Planneer's migrations are Go code that registers itself into Planneer's own binary, which cannot be
// imported here, so the final schema (001 + 021, minus the pinned fields that 024 drops) is declared below with the same
// PocketBase field definitions. Planneer's seed (002) only creates a demo user, so the content is written by hand to hit
// each case: notes, collections, page trees, a task board nested in a page, daily notes, duplicate and awkward names,
// images, a PDF, a cover, an Excalidraw block with an embedded image, scribble and transcription blocks, internal and
// task links, tasks without a list, and a dangling parent.
// Used by: developers, to regenerate backend/internal/importer/testdata/planneer.
package main

import (
	"bytes"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"flag"
	"fmt"
	"image"
	"image/color"
	"image/png"
	"log"
	"os"
	"path/filepath"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/filesystem"

	_ "modernc.org/sqlite"

	// PocketBase's own system migrations (the users collection and friends).
	_ "ganigeorgiev.com/pocketbase/pocketbase/migrations"
)

func main() {
	out := flag.String("out", "internal/importer/testdata/planneer", "directory to write (replaced)")
	flag.Parse()
	if err := build(*out); err != nil {
		log.Fatal(err)
	}
}

func fp(v float64) *float64 { return &v }

// pid builds a 15-character record id: the prefix, then zeros, then the number.
func pid(prefix string, n int) string {
	s := fmt.Sprintf("%d", n)
	for len(prefix)+len(s) < 15 {
		prefix += "0"
	}
	return prefix + s
}

func build(out string) error {
	if err := os.RemoveAll(out); err != nil {
		return err
	}
	app := core.NewBaseApp(core.BaseAppConfig{DataDir: out})
	if err := app.Bootstrap(); err != nil {
		return fmt.Errorf("bootstrap: %w", err)
	}
	defer app.ResetBootstrapState()

	if err := schema(app); err != nil {
		return fmt.Errorf("schema: %w", err)
	}
	if err := content(app); err != nil {
		return fmt.Errorf("content: %w", err)
	}
	if _, err := app.DB().NewQuery("PRAGMA wal_checkpoint(TRUNCATE)").Execute(); err != nil {
		return err
	}
	if err := app.ResetBootstrapState(); err != nil {
		return err
	}
	// A backup-style database: no write-ahead log, so it can be opened read-only from a read-only directory.
	db, err := sql.Open("sqlite", filepath.Join(out, "data.db"))
	if err != nil {
		return err
	}
	if _, err := db.Exec("PRAGMA journal_mode=DELETE"); err != nil {
		db.Close()
		return err
	}
	db.Close()
	// Only the database and the storage are a pb_data a Planneer backup would have; the rest is scratch.
	for _, f := range []string{"auxiliary.db", "auxiliary.db-shm", "auxiliary.db-wal", "data.db-shm", "data.db-wal", "types.d.ts", ".gitignore"} {
		_ = os.Remove(filepath.Join(out, f))
	}
	_ = os.RemoveAll(filepath.Join(out, "backups"))
	_ = os.RemoveAll(filepath.Join(out, ".notify"))
	return nil
}

// schema declares the collections as Planneer's migrations leave them.
func schema(app core.App) error {
	users, err := app.FindCollectionByNameOrId("users")
	if err != nil {
		return err
	}

	workspaces := core.NewBaseCollection("workspaces")
	workspaces.Fields.Add(
		&core.AutodateField{Name: "created", OnCreate: true},
		&core.AutodateField{Name: "updated", OnCreate: true, OnUpdate: true},
		&core.TextField{Name: "name", Required: true, Min: 1, Max: 100},
		&core.TextField{Name: "description", Max: 500},
		&core.TextField{Name: "icon", Max: 50},
		&core.TextField{Name: "color", Max: 20},
		&core.RelationField{Name: "owner", CollectionId: users.Id, Required: true, MaxSelect: 1},
		&core.BoolField{Name: "isPersonal"},
		&core.NumberField{Name: "pageCount"},
		&core.NumberField{Name: "taskCount"},
		&core.NumberField{Name: "storageUsed"},
	)
	if err := app.Save(workspaces); err != nil {
		return err
	}

	pages := core.NewBaseCollection("pages")
	images := []string{"image/jpeg", "image/png", "image/gif", "image/webp"}
	pages.Fields.Add(
		&core.AutodateField{Name: "created", OnCreate: true},
		&core.AutodateField{Name: "updated", OnCreate: true, OnUpdate: true},
		&core.RelationField{Name: "workspace", CollectionId: workspaces.Id, Required: true, MaxSelect: 1},
		&core.TextField{Name: "title", Required: true, Min: 1, Max: 500},
		&core.EditorField{Name: "content", MaxSize: 10000000},
		&core.TextField{Name: "excerpt", Max: 500},
		&core.TextField{Name: "bodyText", Max: 1000000},
		&core.NumberField{Name: "order"},
		&core.BoolField{Name: "isTopLevel"},
		&core.TextField{Name: "icon", Max: 50},
		&core.TextField{Name: "color", Max: 20},
		&core.FileField{Name: "coverImage", MaxSize: 10485760, MimeTypes: images},
		&core.TextField{Name: "coverAttribution", Max: 500},
		&core.TextField{Name: "coverGradient", Max: 200},
		&core.FileField{Name: "images", MaxSelect: 100, MaxSize: 10485760, MimeTypes: images},
		&core.FileField{Name: "files", MaxSelect: 100, MaxSize: 52428800, MimeTypes: []string{"application/pdf", "text/plain", "image/svg+xml"}},
		&core.SelectField{Name: "viewMode", Values: []string{"note", "collection", "tasks"}},
		&core.SelectField{Name: "childrenViewMode", Values: []string{"list", "gallery", "board", "inline", "table"}},
		&core.BoolField{Name: "isDailyNote"},
		&core.TextField{Name: "dailyNoteDate", Max: 20},
		&core.BoolField{Name: "isExpanded"},
		&core.BoolField{Name: "showChildrenInSidebar"},
		&core.SelectField{Name: "collectionSortBy", Values: []string{"updated", "created", "title"}},
		&core.SelectField{Name: "collectionSortDirection", Values: []string{"asc", "desc"}},
		&core.SelectField{Name: "collectionGroupBy", Values: []string{"none", "date"}},
		&core.JSONField{Name: "sections", MaxSize: 100000},
		&core.SelectField{Name: "tasksViewMode", Values: []string{"list", "kanban", "table"}},
		&core.SelectField{Name: "tasksGroupBy", Values: []string{"date", "priority", "section", "none", "parentPage", "tag"}},
		&core.BoolField{Name: "showCompletedTasks"},
		&core.JSONField{Name: "savedViews", MaxSize: 100000},
		&core.TextField{Name: "activeSavedViewId", Max: 36},
		&core.JSONField{Name: "showExcerpts", MaxSize: 10000},
		&core.BoolField{Name: "heroCompact"},
		&core.TextField{Name: "tags"},
		&core.JSONField{Name: "tasksFilterOptions"},
		&core.JSONField{Name: "collectionFilterOptions"},
		&core.JSONField{Name: "previewStructured", MaxSize: 50000},
		&core.NumberField{Name: "childCount"},
		&core.RelationField{Name: "createdBy", CollectionId: users.Id, MaxSelect: 1},
		&core.BoolField{Name: "isReadOnly"},
		&core.TextField{Name: "sourceOrigin", Max: 50},
		&core.TextField{Name: "sourceItemType", Max: 50},
		&core.TextField{Name: "sourceExternalId", Max: 500},
		&core.TextField{Name: "sourcePath", Max: 1000},
		&core.TextField{Name: "sourceLastSyncedAt", Max: 40},
		&core.TextField{Name: "sourceCreatedAt", Max: 40},
		&core.TextField{Name: "sourceModifiedAt", Max: 40},
		&core.TextField{Name: "sourceContentLength", Max: 40},
		&core.TextField{Name: "sourceETag", Max: 500},
		&core.FileField{Name: "previewThumbnail", MaxSelect: 1, MaxSize: 2097152, MimeTypes: []string{"image/png", "image/jpeg", "image/webp"}},
		&core.NumberField{Name: "sourcePageCount", Min: fp(0)},
	)
	if err := app.Save(pages); err != nil {
		return err
	}
	pages.Fields.Add(&core.RelationField{Name: "parentId", CollectionId: pages.Id, MaxSelect: 1})
	pages.AddIndex("idx_pages_workspace", false, "workspace", "")
	pages.AddIndex("idx_pages_parentId", false, "parentId", "")
	pages.AddIndex("idx_pages_workspace_parent_top", false, "workspace,parentId,isTopLevel", "")
	pages.AddIndex("idx_pages_dailyNoteDate", false, "dailyNoteDate", "")
	if err := app.Save(pages); err != nil {
		return err
	}

	tasks := core.NewBaseCollection("tasks")
	tasks.Fields.Add(
		&core.AutodateField{Name: "created", OnCreate: true},
		&core.AutodateField{Name: "updated", OnCreate: true, OnUpdate: true},
		&core.RelationField{Name: "workspace", CollectionId: workspaces.Id, Required: true, MaxSelect: 1},
		&core.TextField{Name: "title", Required: true, Min: 1, Max: 500},
		&core.EditorField{Name: "description", MaxSize: 100000},
		&core.TextField{Name: "dueDate", Max: 20},
		&core.SelectField{Name: "priority", Values: []string{"Low", "Medium", "High"}},
		&core.RelationField{Name: "parentPageId", CollectionId: pages.Id, MaxSelect: 1},
		&core.TextField{Name: "sectionId", Max: 50},
		&core.BoolField{Name: "completed"},
		&core.TextField{Name: "completedAt", Max: 30},
		&core.JSONField{Name: "subtasks", MaxSize: 100000},
		&core.JSONField{Name: "recurrence", MaxSize: 10000},
		&core.BoolField{Name: "copySubtasksOnRecur"},
		&core.NumberField{Name: "order"},
		&core.TextField{Name: "tag"},
		&core.JSONField{Name: "linkedItems", MaxSize: 100000},
		&core.RelationField{Name: "assignee", CollectionId: users.Id, MaxSelect: 1},
		&core.RelationField{Name: "createdBy", CollectionId: users.Id, MaxSelect: 1},
	)
	if err := app.Save(tasks); err != nil {
		return err
	}
	tasks.Fields.Add(&core.RelationField{Name: "recurringParentId", CollectionId: tasks.Id, MaxSelect: 1})
	return app.Save(tasks)
}

// ---- content ----

func pngBytes(c color.RGBA, w, h int) []byte {
	img := image.NewRGBA(image.Rect(0, 0, w, h))
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			img.Set(x, y, c)
		}
	}
	var b bytes.Buffer
	_ = png.Encode(&b, img)
	return b.Bytes()
}

var minimalPDF = []byte("%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n" +
	"3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n")

type block struct {
	typ   string
	elem  string
	text  string
	props map[string]any
}

// blocks builds a Yoopta block map from simple descriptions, in order.
func blocks(bs ...block) map[string]any {
	out := map[string]any{}
	for i, b := range bs {
		id := fmt.Sprintf("b%02d", i+1)
		props := map[string]any{"nodeType": "block"}
		children := []any{map[string]any{"text": b.text}}
		if b.props != nil {
			props = b.props
			if props["nodeType"] == "void" {
				children = []any{map[string]any{"text": ""}}
			}
		}
		out[id] = map[string]any{
			"id": id, "type": b.typ, "meta": map[string]any{"order": i, "depth": 0},
			"value": []any{map[string]any{"id": "e-" + id, "type": b.elem, "children": children, "props": props}},
		}
	}
	return out
}

func para(text string) block { return block{typ: "Paragraph", elem: "paragraph", text: text} }
func h1(text string) block   { return block{typ: "HeadingOne", elem: "heading-one", text: text} }

func j(v any) string {
	b, err := json.Marshal(v)
	if err != nil {
		panic(err)
	}
	return string(b)
}

// setTimes writes the created and updated times a record should have had: autodate fields stamp "now" on save.
func setTimes(app core.App, table, id string, extra map[string]any) error {
	created, _ := extra["created"].(string)
	updated, _ := extra["updated"].(string)
	if created == "" {
		return nil
	}
	_, err := app.DB().NewQuery("UPDATE " + table + " SET created = {:c}, updated = {:u} WHERE id = {:id}").
		Bind(dbx.Params{"c": created, "u": updated, "id": id}).Execute()
	return err
}

func content(app core.App) error {
	usersCol, _ := app.FindCollectionByNameOrId("users")
	owner := core.NewRecord(usersCol)
	owner.Set("id", pid("owner", 1))
	owner.Set("email", "owner@planneer.test")
	owner.SetPassword("password1234")
	owner.SetVerified(true)
	if err := app.Save(owner); err != nil {
		return err
	}
	wsCol, _ := app.FindCollectionByNameOrId("workspaces")
	ws := core.NewRecord(wsCol)
	ws.Set("id", pid("workspace", 1))
	ws.Set("name", "Planneer Fixture")
	ws.Set("owner", owner.Id)
	ws.Set("isPersonal", true)
	if err := app.Save(ws); err != nil {
		return err
	}

	pagesCol, _ := app.FindCollectionByNameOrId("pages")
	tasksCol, _ := app.FindCollectionByNameOrId("tasks")

	type pageSpec struct {
		id, title, parent, viewMode string
		order                       float64
		content                     any
		extra                       map[string]any
		images, files               map[string][]byte // name -> bytes
		cover                       []byte
	}
	var stored = map[string]*core.Record{}
	extras := map[string]map[string]any{}
	save := func(s pageSpec) error {
		rec := core.NewRecord(pagesCol)
		rec.Set("id", s.id)
		rec.Set("workspace", ws.Id)
		rec.Set("title", s.title)
		rec.Set("parentId", s.parent)
		rec.Set("viewMode", s.viewMode)
		rec.Set("order", s.order)
		rec.Set("isTopLevel", s.parent == "")
		for k, v := range s.extra {
			rec.Set(k, v)
		}
		if s.content != nil {
			switch c := s.content.(type) {
			case string:
				rec.Set("content", c)
			default:
				rec.Set("content", j(c))
			}
		}
		for name, data := range s.images {
			f, err := filesystem.NewFileFromBytes(data, name)
			if err != nil {
				return err
			}
			rec.Set("images+", f)
		}
		for name, data := range s.files {
			f, err := filesystem.NewFileFromBytes(data, name)
			if err != nil {
				return err
			}
			rec.Set("files+", f)
		}
		if s.cover != nil {
			f, err := filesystem.NewFileFromBytes(s.cover, "cover.png")
			if err != nil {
				return err
			}
			rec.Set("coverImage", f)
		}
		if err := app.Save(rec); err != nil {
			return fmt.Errorf("save page %q: %w", s.title, err)
		}
		stored[s.id] = rec
		extras[s.id] = s.extra
		return setTimes(app, "pages", s.id, s.extra)
	}
	// url returns the API url of a stored file of a page, by the name it was uploaded with.
	url := func(pageID, field, uploaded string) string {
		for _, name := range stored[pageID].GetStringSlice(field) {
			base := uploaded[:len(uploaded)-len(filepath.Ext(uploaded))]
			if len(name) > len(base) && name[:len(base)] == base {
				return "/api/files/pages/" + pageID + "/" + name
			}
		}
		panic("no stored file for " + uploaded)
	}
	// update rewrites a stored page's content once the file names are known.
	update := func(id string, c any) error {
		rec := stored[id]
		rec.Set("content", j(c))
		if err := app.Save(rec); err != nil {
			return err
		}
		return setTimes(app, "pages", id, extras[id])
	}

	blue := pngBytes(color.RGBA{30, 90, 200, 255}, 8, 6)
	green := pngBytes(color.RGBA{30, 160, 90, 255}, 4, 4)
	red := pngBytes(color.RGBA{200, 50, 40, 255}, 6, 6)

	var (
		wiki, getting, install, ideas = pid("wiki", 1), pid("wiki", 2), pid("wiki", 3), pid("wiki", 4)
		meet1, meet2, wikiTasks, ab   = pid("wiki", 5), pid("wiki", 6), pid("wiki", 7), pid("wiki", 8)
		recipes, reno, emptyBoard     = pid("recipes", 1), pid("reno", 1), pid("board", 2)
		day1, day2, orphan, broken    = pid("daily", 1), pid("daily", 2), pid("orphan", 1), pid("broken", 1)
		taskA, taskB, taskC, taskD    = pid("task", 1), pid("task", 2), pid("task", 3), pid("task", 4)
		taskE, taskF, taskG, taskH    = pid("task", 5), pid("task", 6), pid("task", 7), pid("task", 8)
	)

	specs := []pageSpec{
		{id: wiki, title: "Wiki", viewMode: "collection", order: 0,
			content: blocks(para("The team wiki.")),
			extra: map[string]any{"childrenViewMode": "gallery", "collectionSortBy": "title", "collectionSortDirection": "desc",
				"icon": "📚", "color": "#3b82f6", "tags": "wiki,docs", "coverGradient": "linear-gradient(135deg,#667eea,#764ba2)",
				"created": "2025-03-01 09:00:00.000Z", "updated": "2025-03-02 10:00:00.000Z"}},
		{id: getting, title: "Getting started", parent: wiki, viewMode: "note", order: 1,
			images: map[string][]byte{"diagram.png": blue, "unused.png": red}, extra: map[string]any{"childrenViewMode": "list"}},
		{id: install, title: "Install", parent: getting, viewMode: "note", order: 1, files: map[string][]byte{"spec.pdf": minimalPDF}},
		{id: ideas, title: "Whiteboard ideas", parent: wiki, viewMode: "note", order: 2},
		{id: meet1, title: "Meeting notes", parent: wiki, viewMode: "note", order: 3, content: blocks(para("First meeting."))},
		{id: meet2, title: "Meeting notes", parent: wiki, viewMode: "note", order: 4, content: blocks(para("Second meeting."))},
		{id: wikiTasks, title: "Wiki todo", parent: wiki, viewMode: "tasks", order: 5,
			extra: map[string]any{"tasksViewMode": "list", "tasksGroupBy": "none"}},
		{id: ab, title: "A/B tests", parent: wiki, viewMode: "note", order: 6, content: blocks(para("Variants."))},
		{id: recipes, title: "Recipes", viewMode: "note", order: 1, cover: green, images: map[string][]byte{"soup.png": green},
			extra: map[string]any{"coverAttribution": "Photo by Test", "icon": "🍲", "tags": `["food","home"]`}},
		{id: reno, title: "Renovation", viewMode: "tasks", order: 2,
			content: blocks(para("Everything for the flat renovation.")),
			extra: map[string]any{
				"tasksViewMode": "kanban", "tasksGroupBy": "section", "showCompletedTasks": true,
				"sections":           j([]any{map[string]any{"id": "sec-demo", "name": "Demolition", "order": 0}, map[string]any{"id": "sec-build", "name": "Building", "order": 1, "color": "#16a34a"}}),
				"tasksFilterOptions": j(map[string]any{"priorities": []string{"High"}, "tags": []string{"urgent"}, "dueDateFilter": "has_due"}),
				"savedViews": j([]any{map[string]any{"id": "sv_1", "name": "Urgent first", "order": 0, "icon": nil,
					"config": map[string]any{"viewMode": "kanban", "groupBy": "parentPage", "showCompleted": false, "sortBy": "priority", "sortDirection": "desc",
						"filterOptions": map[string]any{"priorities": []string{"High"}, "tags": []string{}, "dueDateFilter": "all"}}}}),
			}},
		{id: emptyBoard, title: "Empty board", viewMode: "tasks", order: 3},
		{id: day1, title: "Mon 5 Jan", viewMode: "note", order: 0, content: blocks(para("Journal entry one.")),
			extra: map[string]any{"isDailyNote": true, "dailyNoteDate": "2026-01-05"}},
		{id: day2, title: "Tue 6 Jan", viewMode: "note", order: 0, content: blocks(para("Journal entry two.")),
			extra: map[string]any{"isDailyNote": true, "dailyNoteDate": "2026-01-06"}},
		{id: orphan, title: "Orphaned page", parent: "", viewMode: "note", order: 9, content: blocks(para("Its parent was deleted."))},
		{id: broken, title: "Broken content", viewMode: "note", order: 10, content: "this is not json"},
	}
	for _, s := range specs {
		if err := save(s); err != nil {
			return err
		}
	}
	// The dangling parent: PocketBase refuses a relation to a missing record, so it is set around the validation.
	if _, err := app.DB().NewQuery("UPDATE pages SET parentId = {:p} WHERE id = {:id}").Bind(dbx.Params{"p": pid("gone", 1), "id": orphan}).Execute(); err != nil {
		return err
	}

	scene := func() string {
		dataURL := "data:image/png;base64," + base64.StdEncoding.EncodeToString(red)
		return j(map[string]any{
			"elements": []any{
				map[string]any{"id": "el-rect", "type": "rectangle", "x": 10, "y": 10, "width": 100, "height": 50, "version": 1},
				map[string]any{"id": "el-img", "type": "image", "x": 200, "y": 10, "width": 60, "height": 60, "fileId": "file-1", "version": 1},
			},
			"appState": map[string]any{"viewBackgroundColor": "#ffffff", "collaborators": map[string]any{}},
			"files":    map[string]any{"file-1": map[string]any{"id": "file-1", "mimeType": "image/png", "dataURL": dataURL, "created": 1700000000000}},
		})
	}
	void := func(typ, elem string, props map[string]any) block {
		props["nodeType"] = "void"
		return block{typ: typ, elem: elem, props: props}
	}

	if err := update(getting, blocks(
		h1("Getting started"),
		para("Read the install guide first."),
		void("Image", "image", map[string]any{"src": url(getting, "images", "diagram.png"), "alt": "diagram", "sizes": map[string]any{"width": 8, "height": 6}, "fit": "contain"}),
		void("Image", "image", map[string]any{"src": "http://localhost:8090" + url(getting, "images", "diagram.png") + "?thumb=512x512", "alt": "same file, absolute url", "sizes": map[string]any{"width": 8, "height": 6}}),
		void("InternalLink", "internal-link", map[string]any{"linkType": "note", "linkedId": recipes, "title": "Recipes", "icon": "🍲"}),
		void("InternalLink", "internal-link", map[string]any{"linkType": "task", "linkedId": taskA, "title": "Strip wallpaper", "completed": false}),
		void("Whiteboard", "whiteboard", map[string]any{"snapshot": nil, "elementCount": 0, "thumbnailUrl": nil, "lastEdited": nil}),
	)); err != nil {
		return err
	}
	if err := update(install, blocks(
		para("Install steps."),
		void("Pdf", "pdf", map[string]any{"url": url(install, "files", "spec.pdf"), "name": "spec.pdf", "size": len(minimalPDF), "viewMode": "inline", "inlineHeight": 500}),
		void("Scribble", "scribble", map[string]any{"svg": "<svg/>"}),
		void("Transcription", "transcription", map[string]any{"transcript": "Hello from a recording.", "chunks": []any{}, "createdAt": "2025-01-01T00:00:00Z"}),
		void("Mystery", "mystery", map[string]any{}),
	)); err != nil {
		return err
	}
	if err := update(ideas, blocks(
		para("Sketch below."),
		void("Whiteboard", "whiteboard", map[string]any{"snapshot": scene(), "elementCount": 2, "thumbnailUrl": nil, "lastEdited": "2025-04-01T00:00:00Z"}),
		void("InternalLink", "internal-link", map[string]any{"linkType": "note", "linkedId": getting, "title": "Getting started"}),
		void("InternalLink", "internal-link", map[string]any{"linkType": "note", "linkedId": pid("gone", 2), "title": "Deleted page"}),
	)); err != nil {
		return err
	}
	if err := update(recipes, blocks(
		para("Soup."),
		void("Image", "image", map[string]any{"src": url(recipes, "images", "soup.png"), "alt": "soup", "sizes": map[string]any{"width": 4, "height": 4}}),
	)); err != nil {
		return err
	}

	type taskSpec struct {
		id, title, parent string
		order             float64
		extra             map[string]any
	}
	taskSpecs := []taskSpec{
		{taskA, "Strip wallpaper", reno, 1, map[string]any{"priority": "High", "dueDate": "2026-02-01", "sectionId": "sec-demo", "tag": "urgent",
			"description": "<p>All rooms</p>", "subtasks": j([]any{map[string]any{"id": "st1", "title": "Hall", "completed": true}, map[string]any{"id": "st2", "title": "Kitchen", "completed": false}}),
			"linkedItems": j([]any{map[string]any{"type": "page", "id": recipes, "title": "Recipes"}, map[string]any{"type": "task", "id": taskB, "title": "Paint"}}),
			"created":     "2025-05-01 08:00:00.000Z", "updated": "2025-05-02 08:00:00.000Z"}},
		{taskB, "Paint", reno, 2, map[string]any{"priority": "Medium", "sectionId": "sec-build", "completed": true, "completedAt": "2025-06-01T10:00:00.000Z"}},
		{taskC, "Water the plants", reno, 3, map[string]any{"dueDate": "2026-01-10", "recurrence": j(map[string]any{"type": "weekly", "interval": 1, "weekDays": []int{1}, "endType": "never", "anchorDate": "2026-01-05"}), "copySubtasksOnRecur": true}},
		{taskD, "Wiki cleanup", wikiTasks, 1, map[string]any{"priority": "Low"}},
		{taskE, "Buy milk", "", 1, map[string]any{"dueDate": "2026-01-06"}},
		{taskF, "Plan the menu", recipes, 2, nil},
		{taskG, "Lost task", pid("gone", 3), 3, nil},
		{taskH, "Assigned task", reno, 4, map[string]any{"assignee": owner.Id}},
	}
	for _, t := range taskSpecs {
		rec := core.NewRecord(tasksCol)
		rec.Set("id", t.id)
		rec.Set("workspace", ws.Id)
		rec.Set("title", t.title)
		rec.Set("order", t.order)
		if t.parent != "" && t.parent != pid("gone", 3) {
			rec.Set("parentPageId", t.parent)
		}
		for k, v := range t.extra {
			rec.Set(k, v)
		}
		if err := app.Save(rec); err != nil {
			return fmt.Errorf("save task %q: %w", t.title, err)
		}
		if err := setTimes(app, "tasks", t.id, t.extra); err != nil {
			return err
		}
	}
	// A task whose list is gone, and a recurring series pointer.
	if _, err := app.DB().NewQuery("UPDATE tasks SET parentPageId = {:p} WHERE id = {:id}").Bind(dbx.Params{"p": pid("gone", 3), "id": taskG}).Execute(); err != nil {
		return err
	}
	if _, err := app.DB().NewQuery("UPDATE tasks SET recurringParentId = {:p} WHERE id = {:id}").Bind(dbx.Params{"p": taskC, "id": taskH}).Execute(); err != nil {
		return err
	}
	return nil
}
