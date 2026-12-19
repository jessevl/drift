// @file starter.go
// @description Starter content for new personal workspaces: a welcome page, a page folder with three subpages, a task list and a whiteboard.
// Based on planneer@a73f6b2:backend/templates/new_user_content.go and apply.go (the copy is rewritten for Drift and the content is built as items)
//
// Everything goes through the item domain (record saves and Promote), so paths, counters, derived fields and the
// search index are right without a recount. Used by: hooks.go (new users) and demo.go (nightly reset).
package seed

import (
	"fmt"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/items"
	"drift/internal/types"
)

// Names of the starter items, used by tests and the demo reset.
const (
	WelcomePage     = "Welcome to Drift.dpage"
	GettingStarted  = "Getting started"
	StarterTaskList = "Getting started.dtasks"
	StarterBoard    = "First board.dboard"
)

type task struct {
	title, description, priority string
	dueInDays                    *int // nil: no due date
	section                      string
}

func days(n int) *int { return &n }

// Apply creates the starter content in the workspace. The workspace must already have its system folders.
// now supplies "today" for the due dates, so tests can fix it.
func Apply(app core.App, workspace, owner string, now func() time.Time) error {
	systems, err := systemFolders(app, workspace)
	if err != nil {
		return err
	}
	create := func(parent, name, itemType, doc string) (*core.Record, error) {
		col, err := app.FindCachedCollectionByNameOrId("items")
		if err != nil {
			return nil, err
		}
		rec := core.NewRecord(col)
		rec.Set("workspace", workspace)
		rec.Set("parent", parent)
		rec.Set("name", name)
		rec.Set("type", itemType)
		if doc != "" {
			rec.Set("doc", doc)
		}
		if owner != "" {
			rec.Set("createdBy", owner)
			rec.Set("updatedBy", owner)
		}
		if err := app.Save(rec); err != nil {
			return nil, fmt.Errorf("create starter item %s: %w", name, err)
		}
		return rec, nil
	}

	pages := systems[items.SystemPages]
	if _, err := create(pages, WelcomePage, types.TypePage, welcomeDoc); err != nil {
		return err
	}

	// A page folder: the index page is created as a plain page and promoted, so it keeps its id.
	index, err := create(pages, GettingStarted+".dpage", types.TypePage, gettingStartedDoc)
	if err != nil {
		return err
	}
	folder, _, err := items.Promote(app, owner, index.Id, items.ConflictSuffix)
	if err != nil {
		return fmt.Errorf("promote the getting started page: %w", err)
	}
	for _, sub := range []struct{ name, doc string }{
		{"Everything is a file.dpage", everythingDoc},
		{"Organize with folders.dpage", foldersDoc},
		{"Keyboard shortcuts.dpage", shortcutsDoc},
	} {
		if _, err := create(folder.ID, sub.name, types.TypePage, sub.doc); err != nil {
			return err
		}
	}

	list, err := create(systems[items.SystemTasks], StarterTaskList, types.TypeTasks, starterTasksDoc)
	if err != nil {
		return err
	}
	if err := createTasks(app, workspace, owner, list.Id, now()); err != nil {
		return err
	}

	_, err = create(systems[items.SystemWhiteboards], StarterBoard, types.TypeWhiteboard, whiteboardDoc())
	return err
}

// systemFolders maps system names to the ids of the workspace's system folders.
func systemFolders(app core.App, workspace string) (map[string]string, error) {
	var rows []struct {
		ID     string `db:"id"`
		System string `db:"system"`
	}
	err := app.DB().NewQuery("SELECT id, system FROM items WHERE workspace = {:ws} AND system != '' AND deleted = ''").
		Bind(dbx.Params{"ws": workspace}).All(&rows)
	if err != nil {
		return nil, fmt.Errorf("find system folders: %w", err)
	}
	out := make(map[string]string, len(rows))
	for _, r := range rows {
		out[r.System] = r.ID
	}
	for _, need := range []string{items.SystemPages, items.SystemTasks, items.SystemWhiteboards} {
		if out[need] == "" {
			return nil, fmt.Errorf("workspace %s has no %s folder", workspace, need)
		}
	}
	return out, nil
}

const starterTasksDoc = `{"sections":[{"id":"start","name":"Start here"},{"id":"explore","name":"Explore"}],"viewSettings":{"mode":"list","groupBy":"section"}}`

var starterTasks = []task{
	{"Read the welcome page", "It takes two minutes and shows what a file can be.", "High", days(0), "start"},
	{"Create your first folder", "Folders keep related pages, tasks and files together.", "Medium", days(1), "start"},
	{"Add a task of your own", "Press the plus button, or drop it into the Inbox and sort it later.", "", days(2), "start"},
	{"Draw something on the whiteboard", "Open First board in the Whiteboards folder.", "Low", days(3), "explore"},
	{"Upload a file", "Drag any file onto the window. It stays exactly as you uploaded it.", "", nil, "explore"},
}

func createTasks(app core.App, workspace, owner, list string, today time.Time) error {
	col, err := app.FindCachedCollectionByNameOrId("tasks")
	if err != nil {
		return err
	}
	for i, spec := range starterTasks {
		rec := core.NewRecord(col)
		rec.Set("workspace", workspace)
		rec.Set("list", list)
		rec.Set("title", spec.title)
		rec.Set("description", spec.description)
		rec.Set("order", i)
		rec.Set("sectionId", spec.section)
		if spec.priority != "" {
			rec.Set("priority", spec.priority)
		}
		if spec.dueInDays != nil {
			rec.Set("dueDate", today.AddDate(0, 0, *spec.dueInDays).Format("2006-01-02"))
		}
		if owner != "" {
			rec.Set("createdBy", owner)
		}
		if err := app.Save(rec); err != nil {
			return fmt.Errorf("create starter task %q: %w", spec.title, err)
		}
	}
	return nil
}

var welcomeDoc = pageDoc(
	p(t("Drift is a workspace where "), bold("everything is a file"), t(". Pages, task lists and whiteboards live next to your photos, PDFs and folders, and you can move, copy, rename and download all of them the same way.")),
	h2("Try this first"),
	bullet(t("Open "), bold("Getting started"), t(" in the Pages folder for a short tour.")),
	bullet(t("Check off a task in "), bold("Getting started.dtasks"), t(".")),
	bullet(t("Draw on "), bold("First board"), t(" in the Whiteboards folder.")),
	bullet(t("Drop any file on the window to upload it.")),
	h2("Your data stays yours"),
	p(t("Drift runs on your own server and keeps working offline. Download a page and you get one file that opens again in Drift with nothing lost.")),
	quote("Delete this page whenever you like. It will not come back."),
)

var gettingStartedDoc = pageDoc(
	p(t("This page has subpages, so Drift shows it as a "), bold("page folder"), t(": the page itself and the pages below it are one place.")),
	bullet(t("Everything is a file: how pages, tasks and whiteboards fit with the rest of your files.")),
	bullet(t("Organize with folders: moving, copying and finding things.")),
	bullet(t("Keyboard shortcuts: work without the mouse.")),
)

var everythingDoc = pageDoc(
	p(t("A page ends in "), code(".dpage"), t(", a task list in "), code(".dtasks"), t(" and a whiteboard in "), code(".dboard"), t(". Drift hides the ending by default, but it is always there.")),
	bullet(bold("Move and copy "), t("them like any file.")),
	bullet(bold("Download "), t("them to get a single file. Upload it again and it becomes the same page, task list or whiteboard.")),
	bullet(bold("Pictures and PDFs "), t("you paste into a page are stored once, however many pages use them.")),
)

var foldersDoc = pageDoc(
	p(t("Folders can hold anything, and names only have to be unique inside one folder.")),
	bullet(t("Drag an item onto a folder to move it.")),
	bullet(t("Deleted items wait in the trash for 30 days and come back to where they were.")),
	bullet(t("Search finds names anywhere in a word, and the text inside your pages and tasks.")),
)

var shortcutsDoc = pageDoc(
	p(t("Press "), code("/"), t(" in a page to insert a block.")),
	bullet(code("/"), t("  insert a block while writing")),
	bullet(code("Cmd/Ctrl + B"), t(" and "), code("Cmd/Ctrl + I"), t("  bold and italic")),
)
