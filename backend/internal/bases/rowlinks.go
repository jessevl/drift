// @file rowlinks.go
// @description What connects a record to the rest of Drift outside its cells: the tasks made from it ("Create task from row"), the records whose page or item cells point at a page ("Show in base" in the page's side panel), and the notifications for members mentioned in a long-text cell.
// Used by: routes (RegisterRoutes). Contract in docs/api/bases.md (Connected records).
//
// A task made from a row carries `{type: "row", id, base, title}` in its `linkedItems`; the task hooks
// (internal/items/taskrows.go) mirror that into `item_links` with the task as source and the row as target, as page
// mentions of tasks are, so a row's tasks are one index range on idx_item_links_target. A page created from a row
// is found through the row's `base_links` (kind 'i', idx_base_links_target).
package bases

import (
	"database/sql"
	"errors"
	"fmt"
	"net/http"
	"strings"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/hook"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"

	"drift/internal/notify"
	"drift/internal/workspaces"
)

// maxLinkedRows bounds the "In bases" list of one page.
const maxLinkedRows = 20

// RowTask is a task made from a row.
type RowTask struct {
	ID        string `db:"id" json:"id"`
	Title     string `db:"title" json:"title"`
	Completed bool   `db:"completed" json:"completed"`
	DueDate   string `db:"dueDate" json:"dueDate"`
	Assignee  string `db:"assignee" json:"assignee"`
	List      string `db:"list" json:"list"`
	ListName  string `db:"listName" json:"listName"`
}

// RowTasks lists the live tasks that link to the row, open ones first.
func RowTasks(app core.App, workspace, rid string) ([]RowTask, error) {
	out := []RowTask{}
	err := app.DB().NewQuery(`SELECT t.id, t.title, t.completed, COALESCE(t.dueDate, '') AS dueDate, COALESCE(t.assignee, '') AS assignee, t.list, l.name AS listName
		FROM item_links k JOIN tasks t ON t.id = k.source JOIN items l ON l.id = t.list
		WHERE k.target = {:r} AND k.workspace = {:ws} AND t.workspace = {:ws} AND l.deleted = ''
		ORDER BY t.completed, t.created LIMIT 100`).Bind(dbx.Params{"r": rid, "ws": workspace}).All(&out)
	if err != nil {
		return nil, fmt.Errorf("list the tasks of row %s: %w", rid, err)
	}
	return out, nil
}

// LinkedRow is a record whose page or item cell points at an item.
type LinkedRow struct {
	Base      string `json:"base"`
	BaseName  string `json:"baseName"`
	Row       string `json:"row"`
	Title     string `json:"title"`
	Field     string `json:"field"`
	FieldName string `json:"fieldName"`
}

// RowsLinkingTo lists the live records of live bases in the workspace whose page or item cells hold the item.
func RowsLinkingTo(app core.App, workspace, item string) ([]LinkedRow, error) {
	var links []struct {
		Base  string `db:"base"`
		Row   string `db:"source"`
		Field string `db:"field"`
	}
	err := app.DB().NewQuery(`SELECT l.base, l.source, l.field FROM base_links l JOIN base_rows r ON r.id = l.source AND r.base = l.base
		WHERE l.target = {:t} AND l.kind = 'i' AND r.deleted = '' AND r.workspace = {:ws} LIMIT {:n}`).
		Bind(dbx.Params{"t": item, "ws": workspace, "n": maxLinkedRows}).All(&links)
	if err != nil {
		return nil, fmt.Errorf("find the records that link to %s: %w", item, err)
	}
	out := []LinkedRow{}
	loaded := map[string]*Base{}
	for _, l := range links {
		b, seen := loaded[l.Base]
		if !seen {
			if b, err = LoadBase(app.DB(), l.Base); err != nil || b.Workspace != workspace {
				b = nil
			}
			loaded[l.Base] = b
		}
		if b == nil {
			continue
		}
		f, ok := b.Doc.field(l.Field)
		if !ok {
			continue
		}
		title := RowTitles(app, b, []string{l.Row})[l.Row]
		out = append(out, LinkedRow{Base: b.ID, BaseName: itemTitle(b.Name), Row: l.Row, Title: title, Field: f.ID, FieldName: f.Name})
	}
	return out, nil
}

// NotifyCellMentions tells the members mentioned with "@Name" in a long-text cell of a row. Only people whose name
// the cell holds after an "@" are told, and only once while an earlier notice for the same row is unread.
func NotifyCellMentions(app core.App, b *Base, actor, rid, fieldID string, users []string) ([]string, error) {
	if err := liveRow(app, b, rid); err != nil {
		return nil, err
	}
	f, ok := b.Doc.field(fieldID)
	if !ok || f.Type != TypeLongText {
		return nil, badRequest("mentions live in long-text fields")
	}
	if len(users) > maxMentions {
		return nil, badRequest("at most %d mentions at once", maxMentions)
	}
	rows, err := ByIDs(app, b, []string{rid}, false)
	if err != nil || len(rows) == 0 {
		return nil, router.NewNotFoundError("Row not found", nil)
	}
	text := strings.ToLower(exportText(f, rows[0].Data[f.ID], true))
	users, err = members(app, b.Workspace, users)
	if err != nil {
		return nil, err
	}
	var told []string
	for _, u := range users {
		var name string
		if err := app.DB().NewQuery("SELECT name FROM users WHERE id = {:u}").Bind(dbx.Params{"u": u}).Row(&name); err != nil || name == "" {
			continue
		}
		if !strings.Contains(text, "@"+strings.ToLower(name)) {
			continue
		}
		var pending int
		if err := app.DB().NewQuery("SELECT COUNT(*) FROM notifications WHERE user = {:u} AND workspace = {:w} AND read = '' AND base = {:b} AND row = {:r} AND kind = {:k}").
			Bind(dbx.Params{"u": u, "w": b.Workspace, "b": b.ID, "r": rid, "k": notify.KindCell}).Row(&pending); err != nil {
			return nil, err
		}
		if pending == 0 {
			told = append(told, u)
		}
	}
	n := notify.Notification{Workspace: b.Workspace, Kind: notify.KindCell, Actor: actor, Base: b.ID, Row: rid, Title: RowTitle(app, b, rid), Excerpt: f.Name + ": " + exportText(f, rows[0].Data[f.ID], true)}
	told, err = notify.Add(app, n, told)
	if err != nil {
		return nil, err
	}
	notify.Publish(app, b.Workspace, told)
	return told, nil
}

func handleRowTasks(e *core.RequestEvent) error {
	b, err := loadFor(e)
	if err != nil {
		return err
	}
	rid := e.Request.PathValue("rid")
	if !itemIDPattern.MatchString(rid) {
		return router.NewNotFoundError("Row not found", nil)
	}
	tasks, err := RowTasks(e.App, b.Workspace, rid)
	if err != nil {
		return err
	}
	return e.JSON(http.StatusOK, map[string]any{"tasks": tasks})
}

func handleCellMentions(e *core.RequestEvent) error {
	b, err := loadFor(e)
	if err != nil {
		return err
	}
	var body struct {
		Field string   `json:"field"`
		Users []string `json:"users"`
	}
	if err := e.BindBody(&body); err != nil {
		return router.NewBadRequestError("Invalid request body", nil)
	}
	told, err := NotifyCellMentions(e.App, b, userID(e), e.Request.PathValue("rid"), body.Field, body.Users)
	if err != nil {
		return asHTTP(err)
	}
	if told == nil {
		told = []string{}
	}
	return e.JSON(http.StatusOK, map[string]any{"notified": told})
}

func handleLinkedRows(e *core.RequestEvent) error {
	id := e.Request.PathValue("id")
	var workspace string
	err := e.App.DB().NewQuery("SELECT workspace FROM items WHERE id = {:id} AND deleted = ''").Bind(dbx.Params{"id": id}).Row(&workspace)
	if errors.Is(err, sql.ErrNoRows) {
		return router.NewNotFoundError("Item not found", nil)
	}
	if err != nil {
		return err
	}
	if _, err := workspaces.RequireMember(e, workspace, workspaces.RoleMember); err != nil {
		return err
	}
	rows, err := RowsLinkingTo(e.App, workspace, id)
	if err != nil {
		return err
	}
	return e.JSON(http.StatusOK, map[string]any{"rows": rows})
}

// registerConnectedRoutes binds the comment, task, mention and linked-record endpoints.
func registerConnectedRoutes(r *router.Router[*core.RequestEvent], auth *hook.Handler[*core.RequestEvent]) {
	r.GET("/api/bases/{id}/comments/counts", handleCommentCounts).Bind(auth)
	r.GET("/api/bases/{id}/rows/{rid}/comments", handleComments).Bind(auth)
	r.POST("/api/bases/{id}/rows/{rid}/comments", handleAddComment).Bind(auth)
	r.PATCH("/api/bases/{id}/rows/{rid}/comments/{cid}", handleEditComment).Bind(auth)
	r.DELETE("/api/bases/{id}/rows/{rid}/comments/{cid}", handleDeleteComment).Bind(auth)
	r.GET("/api/bases/{id}/rows/{rid}/tasks", handleRowTasks).Bind(auth)
	r.POST("/api/bases/{id}/rows/{rid}/mentions", handleCellMentions).Bind(auth)
	r.GET("/api/items/{id}/base-rows", handleLinkedRows).Bind(auth)
}
