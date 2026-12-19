// @file exec.go
// @description Writes a plan into a Drift workspace inside the caller's transaction: pages, page folders, task lists, whiteboards and tasks, through the same record saves and item operations the app uses.
//
// Records are saved with `Save`, so the create hooks check the parent, pick free names ("Name (2)"), keep the counters,
// the links index and the asset references. Page folders come from items.PromoteAs. Original creation and
// modification times are written back at the end with one UPDATE per record.
// Used by: run.go.
package importer

import (
	"bytes"
	"encoding/json"
	"fmt"
	"strings"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	pbtypes "ganigeorgiev.com/pocketbase/pocketbase/tools/types"

	"drift/internal/items"
	"drift/internal/types"
)

// loc is a folder an item can be created in, with the path the report shows for it.
type loc struct {
	id   string
	path string
}

type stamp struct {
	table, id, created, updated string
}

type executor struct {
	tx        core.App
	rep       *Report
	pl        *plan
	ws, actor string

	pages, tasks, journal, inbox loc

	itemsCol, tasksCol *core.Collection
	stamps             []stamp
	failedLists        map[string]bool
}

// systemFolders finds the folders every workspace starts with.
func systemFolders(tx core.App, ws string) (pages, tasks, journal, inbox loc, err error) {
	find := func(system, path string) (loc, error) {
		var id string
		err := tx.DB().NewQuery("SELECT id FROM items WHERE workspace = {:ws} AND system = {:s} AND deleted = '' LIMIT 1").
			Bind(dbx.Params{"ws": ws, "s": system}).Row(&id)
		if err != nil {
			return loc{}, fmt.Errorf("find the %s system item: %w", system, err)
		}
		return loc{id: id, path: path}, nil
	}
	if pages, err = find(items.SystemPages, "Pages"); err != nil {
		return
	}
	if tasks, err = find(items.SystemTasks, "Tasks"); err != nil {
		return
	}
	if journal, err = find(items.SystemJournal, "Pages/Journal"); err != nil {
		return
	}
	inbox, err = find(items.SystemInbox, "Tasks/Inbox.dtasks")
	return
}

// execute writes the whole plan.
func execute(tx core.App, rep *Report, pl *plan, ws, actor string) error {
	x := &executor{tx: tx, rep: rep, pl: pl, ws: ws, actor: actor, failedLists: map[string]bool{}}
	var err error
	if x.itemsCol, err = tx.FindCachedCollectionByNameOrId("items"); err != nil {
		return err
	}
	if x.tasksCol, err = tx.FindCachedCollectionByNameOrId("tasks"); err != nil {
		return err
	}
	if x.pages, x.tasks, x.journal, x.inbox, err = systemFolders(tx, ws); err != nil {
		return err
	}

	for _, r := range pl.roots {
		place := x.pages
		switch {
		case r.kind == kindTasks || r.synthetic:
			place = x.tasks
		case r.p.IsDailyNote:
			place = x.journal
		}
		x.emit(r, place, place)
	}
	for _, t := range pl.tasks {
		if err := x.createTask(t); err != nil {
			return err
		}
	}
	rep.Assets = len(pl.assets.bySHA)
	return x.applyStamps()
}

// emit creates a node in the folder `at`. outer is where things that cannot live inside a page folder go: the folder
// that holds the outermost page folder. It returns the item's path, or "" when it could not be created.
func (x *executor) emit(n *node, at, outer loc) string {
	switch n.kind {
	case kindTasks:
		path, ok := x.createList(n, at)
		if !ok {
			x.failChildren(n, "its task board could not be imported")
			return ""
		}
		for _, c := range n.children {
			if p := x.emit(c, at, at); p != "" && c.kind == kindPage {
				x.rep.Moved = append(x.rep.Moved, fmt.Sprintf("page %q (inside the task board %q) -> %s", c.p.Title, n.p.Title, p))
			}
		}
		return path
	default:
		path, ok := x.createPage(n, at)
		if !ok {
			x.failChildren(n, "its parent page could not be imported")
			return ""
		}
		x.createBoards(n, outer)
		inside := at
		if n.hasSubpages() {
			folder, err := x.promote(n, at)
			if err != nil {
				x.rep.failed(fmt.Sprintf("page %q (%s)", n.p.Title, n.p.ID), "it could not become a page folder: "+err.Error())
				x.failChildren(n, "its parent page could not become a page folder")
				return path
			}
			inside = folder
			path = folder.path
		}
		for _, c := range n.children {
			if c.kind == kindPage {
				x.emit(c, inside, outer)
				continue
			}
			if p := x.emit(c, outer, outer); p != "" {
				x.rep.Moved = append(x.rep.Moved, fmt.Sprintf("task list %q (inside the page %q) -> %s", c.p.Title, n.p.Title, p))
			}
		}
		return path
	}
}

// failChildren reports the descendants of a node that could not be created.
func (x *executor) failChildren(n *node, why string) {
	if n.kind == kindTasks {
		x.failedLists[n.id] = true
	}
	for _, c := range n.children {
		x.rep.failed(fmt.Sprintf("%q (%s)", c.p.Title, c.p.ID), "not imported: "+why)
		x.failChildren(c, why)
	}
}

func (x *executor) newRecord(n *node, itemType, ext string, parent loc, doc []byte) (*core.Record, string, string) {
	title := n.p.Title
	if n.p.IsDailyNote && dailyDate.MatchString(n.p.DailyNoteDate) {
		title = n.p.DailyNoteDate
	}
	base, _ := itemName(title, ext)
	want, err := types.NormalizeName(itemType, base)
	if err != nil {
		want, _ = types.NormalizeName(itemType, "Untitled")
	}
	rec := core.NewRecord(x.itemsCol)
	rec.Set("id", n.id)
	rec.Set("workspace", x.ws)
	rec.Set("type", itemType)
	rec.Set("parent", parent.id)
	rec.Set("name", want)
	rec.Set("order", n.p.Order)
	rec.Set("createdBy", x.actor)
	rec.Set("updatedBy", x.actor)
	if n.p.Icon != "" && len(n.p.Icon) <= 50 {
		rec.Set("icon", n.p.Icon)
	}
	if n.p.Color != "" && len(n.p.Color) <= 20 {
		rec.Set("color", n.p.Color)
	}
	if len(n.cover) > 0 {
		rec.Set("cover", pbtypes.JSONRaw(n.cover))
	}
	if len(n.tags) > 0 {
		rec.Set("tags", n.tags)
	}
	if len(doc) > 0 {
		rec.Set("doc", string(doc))
	}
	return rec, title, want
}

// saved records the name an item ended up with and keeps its original times for later.
func (x *executor) saved(n *node, rec *core.Record, kind, title, want string, parent loc) string {
	final := rec.GetString("name")
	switch {
	case final != want:
		x.rep.rename(kind, title, final, "the name was already used in the folder")
	case final != title+extOf(rec.GetString("type")):
		x.rep.rename(kind, title, final, "characters the name rules do not allow were replaced, or the name was shortened")
	}
	x.stamps = append(x.stamps, stamp{"items", n.id, n.p.Created, n.p.Updated})
	return parent.path + "/" + final
}

func extOf(itemType string) string {
	d, _ := types.ByType(itemType)
	return d.Extension
}

func (x *executor) createPage(n *node, parent loc) (string, bool) {
	doc := bytes.ReplaceAll(n.page.Doc, []byte(`"`+inboxPlaceholder+`"`), []byte(`"`+x.inbox.id+`"`))
	rec, title, want := x.newRecord(n, types.TypePage, extOf(types.TypePage), parent, doc)
	if n.p.IsDailyNote && dailyDate.MatchString(n.p.DailyNoteDate) {
		rec.Set("dailyNoteDate", n.p.DailyNoteDate)
	}
	if err := x.tx.Save(rec); err != nil {
		x.rep.failed(fmt.Sprintf("page %q (%s)", n.p.Title, n.p.ID), err.Error())
		return "", false
	}
	x.rep.Pages++
	return x.saved(n, rec, "page", title, want, parent), true
}

func (x *executor) createList(n *node, parent loc) (string, bool) {
	rec, title, want := x.newRecord(n, types.TypeTasks, extOf(types.TypeTasks), parent, n.doc)
	if err := x.tx.Save(rec); err != nil {
		x.rep.failed(fmt.Sprintf("task board %q (%s)", n.p.Title, n.p.ID), err.Error())
		return "", false
	}
	x.rep.TaskLists++
	return x.saved(n, rec, "task list", title, want, parent), true
}

// promote makes a page into a page folder and stores the children view on the folder.
func (x *executor) promote(n *node, at loc) (loc, error) {
	folder, _, err := items.PromoteAs(x.tx, x.actor, n.id, n.folderID, items.ConflictSuffix)
	if err != nil {
		return loc{}, err
	}
	settings, err := json.Marshal(childrenSettings(n.p, x.rep))
	if err != nil {
		return loc{}, err
	}
	if _, err := x.tx.DB().NewQuery("UPDATE items SET viewSettings = {:v}, `order` = {:o} WHERE id = {:id}").
		Bind(dbx.Params{"v": string(settings), "o": n.p.Order, "id": folder.ID}).Execute(); err != nil {
		return loc{}, fmt.Errorf("store the children view: %w", err)
	}
	x.stamps = append(x.stamps, stamp{"items", folder.ID, n.p.Created, n.p.Updated})
	x.rep.PageFolders++
	return loc{id: folder.ID, path: at.path + "/" + folder.Name}, nil
}

// createBoards creates the whiteboards converted from a page's Excalidraw blocks, next to the outermost page folder.
func (x *executor) createBoards(n *node, outer loc) {
	for _, b := range n.page.Boards {
		bn := &node{p: &srcPage{ID: b.ID, Title: b.Name, Created: n.p.Created, Updated: n.p.Updated}, id: b.ID}
		rec, title, want := x.newRecord(bn, types.TypeWhiteboard, extOf(types.TypeWhiteboard), outer, b.Doc)
		rec.Set("order", 0)
		if err := x.tx.Save(rec); err != nil {
			x.rep.failed(fmt.Sprintf("whiteboard of page %q (%s)", n.p.Title, n.p.ID), err.Error())
			continue
		}
		x.rep.Whiteboards++
		path := x.saved(bn, rec, "whiteboard", title, want, outer)
		if n.parent != nil {
			x.rep.Moved = append(x.rep.Moved, fmt.Sprintf("whiteboard %q (from a block of the page %q) -> %s", title, n.p.Title, path))
		}
	}
}

func (x *executor) createTask(tp *taskPlan) error {
	t := tp.t
	list := tp.list
	if list == inboxPlaceholder {
		list = x.inbox.id
	}
	if x.failedLists[list] {
		x.rep.failed(fmt.Sprintf("task %q (%s)", t.Title, t.ID), "not imported: its task board could not be imported")
		return nil
	}
	rec := core.NewRecord(x.tasksCol)
	rec.Set("id", tp.id)
	rec.Set("workspace", x.ws)
	rec.Set("list", list)
	rec.Set("title", strings.TrimSpace(t.Title))
	rec.Set("description", t.Description)
	rec.Set("dueDate", t.DueDate)
	switch t.Priority {
	case "Low", "Medium", "High":
		rec.Set("priority", t.Priority)
	}
	rec.Set("sectionId", t.SectionID)
	rec.Set("completed", t.Completed)
	rec.Set("completedAt", t.CompletedAt)
	rec.Set("copySubtasksOnRecur", t.CopySubtasksOnRecur)
	rec.Set("order", t.Order)
	rec.Set("tag", t.Tag)
	rec.Set("createdBy", x.actor)
	for field, v := range map[string]json.RawMessage{"subtasks": t.Subtasks, "recurrence": t.Recurrence, "linkedItems": tp.linkedItems} {
		if len(v) > 0 {
			rec.Set(field, pbtypes.JSONRaw(v))
		}
	}
	if strings.TrimSpace(t.Title) == "" {
		rec.Set("title", "Untitled task")
	}
	if err := x.tx.Save(rec); err != nil {
		x.rep.failed(fmt.Sprintf("task %q (%s)", t.Title, t.ID), err.Error())
		return nil
	}
	x.rep.TaskRows++
	x.stamps = append(x.stamps, stamp{"tasks", tp.id, t.Created, t.Updated})
	return nil
}

// applyStamps puts the original creation and modification times back.
func (x *executor) applyStamps() error {
	for _, s := range x.stamps {
		if s.created == "" && s.updated == "" {
			continue
		}
		created, updated := s.created, s.updated
		if created == "" {
			created = updated
		}
		if updated == "" {
			updated = created
		}
		q := "UPDATE " + s.table + " SET created = {:c}, updated = {:u} WHERE id = {:id}"
		if _, err := x.tx.DB().NewQuery(q).Bind(dbx.Params{"c": created, "u": updated, "id": s.id}).Execute(); err != nil {
			return fmt.Errorf("restore the times of %s: %w", s.id, err)
		}
	}
	return nil
}
