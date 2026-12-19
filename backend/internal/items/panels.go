// @file panels.go
// @description Endpoints behind the side panel and the Trash view: backlinks ("Linked from") and the trash listing with the original location and who deleted each root.
// Used by: internal/server (through RegisterRoutes). Contracts are documented in docs/api/home.md.
package items

import (
	"database/sql"
	"errors"
	"net/http"
	"strings"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/workspaces"
)

// maxBacklinks bounds the "Linked from" list of one item.
const maxBacklinks = 50

// backlinks lists the live items whose document links to or embeds the item, newest first. A page inside a page
// folder is listed as the folder. `except` leaves out the links of one item before that folding: the page editor asks
// whether anything but the open page references an embed it just removed, before the page's save has landed.
func backlinks(e *core.RequestEvent) error {
	r, err := memberOfItem(e, e.Request.PathValue("id"))
	if err != nil {
		return err
	}
	return linkedFrom(e, r.ID, r.Workspace, e.Request.URL.Query().Get("except"))
}

// taskBacklinks lists the live items whose document mentions the task (an `@` task link), for the task's
// "Mentioned in" list.
func taskBacklinks(e *core.RequestEvent) error {
	var workspace string
	err := e.App.DB().NewQuery(`SELECT workspace FROM tasks WHERE id = {:id}`).Bind(dbx.Params{"id": e.Request.PathValue("id")}).Row(&workspace)
	if errors.Is(err, sql.ErrNoRows) {
		return errNotFound("Task not found")
	}
	if err != nil {
		return err
	}
	if _, err := workspaces.RequireMember(e, workspace, workspaces.RoleMember); err != nil {
		return err
	}
	return linkedFrom(e, e.Request.PathValue("id"), workspace, "")
}

// linkedFrom answers with the live items that link to the target id (an item or a task) in the workspace.
func linkedFrom(e *core.RequestEvent, target, workspace, except string) error {
	var sources []string
	err := e.App.DB().NewQuery(`SELECT l.source FROM item_links l JOIN items i ON i.id = l.source
		WHERE l.target = {:id} AND i.workspace = {:ws} AND i.deleted = '' AND i.hidden = 0 AND l.source != {:id} AND l.source != {:except}
		ORDER BY i.updated DESC LIMIT {:limit}`).
		Bind(dbx.Params{"id": target, "ws": workspace, "except": except, "limit": maxBacklinks}).Column(&sources)
	if err != nil {
		return err
	}
	shown, err := shownIDs(e.App.DB(), sources)
	if err != nil {
		return err
	}
	ids := make([]string, 0, len(sources))
	seen := map[string]bool{target: true}
	for _, s := range sources {
		id := s
		if v, ok := shown[s]; ok {
			id = v
		}
		if !seen[id] {
			seen[id] = true
			ids = append(ids, id)
		}
	}
	list, err := listItemsByID(e.App.DB(), ids)
	if err != nil {
		return err
	}
	return e.JSON(http.StatusOK, map[string]any{"items": list})
}

// folderNames names every folder on the given paths with one query.
func folderNames(db dbx.Builder, paths []string) (map[string]string, error) {
	var ids []string
	for _, path := range paths {
		ids = append(ids, ancestorsOf(path)...)
	}
	names := map[string]string{}
	if len(ids) == 0 {
		return names, nil
	}
	in, params := inClause("id", ids)
	var folders []struct {
		ID   string `db:"id"`
		Name string `db:"name"`
	}
	if err := db.NewQuery("SELECT id, name FROM items WHERE " + in).Bind(params).All(&folders); err != nil {
		return nil, err
	}
	for _, f := range folders {
		names[f.ID] = f.Name
	}
	return names, nil
}

// locationOf is the folder path of an item as text: "Docs / Inner", "" for the workspace root.
func locationOf(path string, names map[string]string) string {
	parts := []string{}
	for _, id := range ancestorsOf(path) {
		parts = append(parts, names[id])
	}
	return strings.Join(parts, " / ")
}
