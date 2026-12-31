// @file routes.go
// @description HTTP endpoints of the item tree: listing, move, copy, trash, restore, page folders.
// Used by: internal/server (RegisterRoutes). Contracts are documented in docs/api/items.md.
//
// Every handler authenticates (401), resolves the item's workspace, checks membership with workspaces.RequireMember
// (403) and only then calls the service functions, which validate again inside their transaction.
package items

import (
	"net/http"

	"ganigeorgiev.com/pocketbase/pocketbase/apis"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"

	"drift/internal/activity"
	"drift/internal/jobs"
	"drift/internal/realtime"
	"drift/internal/workspaces"
)

// RegisterRoutes binds the item endpoints.
func RegisterRoutes(r *router.Router[*core.RequestEvent]) {
	auth := apis.RequireAuth("users")
	r.GET("/api/folders/{id}/children", listChildren).Bind(auth)
	r.GET("/api/folders/{id}/counts", countChildren).Bind(auth)
	r.GET("/api/trash", listTrash).Bind(auth)
	r.POST("/api/items/move", moveItems).Bind(auth)
	r.POST("/api/items/copy", copyItems).Bind(auth)
	r.DELETE("/api/items/{id}", deleteItem).Bind(auth)
	r.POST("/api/items/{id}/restore", restoreItem).Bind(auth)
	r.POST("/api/items/{id}/promote", promoteItem).Bind(auth)
	r.POST("/api/items/{id}/nest", nestItems).Bind(auth)
	r.POST("/api/items/{id}/demote", demoteItem).Bind(auth)
	r.POST("/api/assets/{sha}/save", saveAsset).Bind(auth)
	r.POST("/api/items/{id}/state", setItemState).Bind(auth)
	r.GET("/api/items/{id}/backlinks", backlinks).Bind(auth)
	r.GET("/api/tasks/{id}/backlinks", taskBacklinks).Bind(auth)
	r.GET("/api/me/recent", recentItems).Bind(auth)
	r.GET("/api/me/starred", starredItems).Bind(auth)
	r.GET("/api/me/suggested", suggestedItems).Bind(auth)
	r.GET("/api/me/offline", offlineItems).Bind(auth)
	r.GET("/api/items/{id}/offline-files", offlineFiles).Bind(auth)
	r.DELETE("/api/trash/{id}", purgeItem).Bind(auth)
	r.DELETE("/api/trash", emptyTrash).Bind(auth)
	registerBrowseRoutes(r, auth)
}

// memberOfItem loads the item and checks that the caller is a member of its workspace.
func memberOfItem(e *core.RequestEvent, id string) (*row, error) {
	r, err := loadRow(e.App.DB(), id)
	if err != nil {
		return nil, err
	}
	if _, err := workspaces.RequireMember(e, r.Workspace, workspaces.RoleMember); err != nil {
		return nil, err
	}
	return r, nil
}

type moveBody struct {
	IDs      []string `json:"ids"`
	Target   string   `json:"target"`
	Conflict string   `json:"conflict"`
	// Names renames moved items on arrival (Undo restores the old names); DryRun only reports the clashes.
	Names  map[string]string `json:"names"`
	DryRun bool              `json:"dryRun"`
}

func moveItems(e *core.RequestEvent) error {
	var body moveBody
	if err := e.BindBody(&body); err != nil {
		return errInvalid("Invalid request body")
	}
	mode := ConflictReplace
	if body.Conflict != string(ConflictReplace) {
		var err error
		if mode, err = parseConflict(body.Conflict, ConflictError); err != nil {
			return err
		}
	}
	ws, err := WorkspaceOf(e.App, body.IDs)
	if err != nil {
		return err
	}
	if _, err := workspaces.RequireMember(e, ws, workspaces.RoleMember); err != nil {
		return err
	}
	before, err := parentsOf(e.App, body.IDs)
	if err != nil {
		return err
	}
	res, err := MoveWith(e.App, e.Auth.Id, body.IDs, body.Target, MoveOptions{Mode: mode, Names: body.Names, DryRun: body.DryRun})
	if err != nil {
		return err
	}
	if body.DryRun {
		return e.JSON(http.StatusOK, map[string]any{"clashes": append([]string{}, res.Clashes...)})
	}
	logMoves(e.App, e.Auth.Id, res.Moved, body.Target)
	notifyFolders(e.App, ws, append(before, body.Target)...)
	list, err := listItemsByID(e.App.DB(), body.IDs)
	if err != nil {
		return err
	}
	return e.JSON(http.StatusOK, map[string]any{"items": list, "replaced": append([]string{}, res.Replaced...)})
}

type copyBody struct {
	IDs    []string `json:"ids"`
	Target string   `json:"target"`
}

func copyItems(e *core.RequestEvent) error {
	var body copyBody
	if err := e.BindBody(&body); err != nil {
		return errInvalid("Invalid request body")
	}
	ws, err := WorkspaceOf(e.App, body.IDs)
	if err != nil {
		return err
	}
	if _, err := workspaces.RequireMember(e, ws, workspaces.RoleMember); err != nil {
		return err
	}
	total, err := CountCopy(e.App, body.IDs)
	if err != nil {
		return err
	}
	if total > MaxSyncCopyItems {
		// Large copies run in the background; the client follows GET /api/jobs/{jobId}.
		if err := ValidateCopy(e.App, body.IDs, body.Target); err != nil {
			return err
		}
		m := jobs.Get(e.App)
		if m == nil {
			return router.NewApiError(http.StatusServiceUnavailable, "The job queue is not running", nil)
		}
		id, err := StartCopyJob(e.Request.Context(), m, ws, e.Auth.Id, body.IDs, body.Target, total)
		if err != nil {
			return err
		}
		return e.JSON(http.StatusAccepted, map[string]any{"jobId": id, "total": total})
	}
	created, err := Copy(e.App, e.Auth.Id, body.IDs, body.Target)
	if err != nil {
		return err
	}
	notifyFolders(e.App, ws, body.Target)
	return respondItems(e, created)
}

func deleteItem(e *core.RequestEvent) error {
	r, err := memberOfItem(e, e.Request.PathValue("id"))
	if err != nil {
		return err
	}
	deleted, err := SoftDelete(e.App, r.ID)
	if err != nil {
		return err
	}
	recordDeleter(e.App, e.Auth.Id, r.ID)
	logActivity(e.App.DB(), e.Auth.Id, activity.Deleted, deleted, deleted.Parent, "", "")
	notifyFolders(e.App, r.Workspace, r.Parent)
	return e.NoContent(http.StatusNoContent)
}

func restoreItem(e *core.RequestEvent) error {
	r, err := memberOfItem(e, e.Request.PathValue("id"))
	if err != nil {
		return err
	}
	restored, err := Restore(e.App, r.ID)
	if err != nil {
		return err
	}
	logActivity(e.App.DB(), e.Auth.Id, activity.Restored, restored, restored.Parent, folderName(e.App.DB(), restored.Parent), "")
	notifyFolders(e.App, r.Workspace, r.Parent, restored.Parent)
	return respondItem(e, r.ID)
}

type conflictBody struct {
	Conflict string `json:"conflict"`
}

type promoteBody struct {
	Conflict string `json:"conflict"`
	FolderID string `json:"folderId"`
}

func promoteItem(e *core.RequestEvent) error {
	r, err := memberOfItem(e, e.Request.PathValue("id"))
	if err != nil {
		return err
	}
	var body promoteBody
	_ = e.BindBody(&body)
	mode, err := parseConflict(body.Conflict, ConflictSuffix)
	if err != nil {
		return err
	}
	folder, index, err := PromoteAs(e.App, e.Auth.Id, r.ID, body.FolderID, mode)
	if err != nil {
		return err
	}
	notifyFolders(e.App, r.Workspace, r.Parent, folder.ID)
	list, err := listItemsByID(e.App.DB(), []string{folder.ID, index.ID})
	if err != nil {
		return err
	}
	return e.JSON(http.StatusOK, map[string]any{"folder": list[0], "index": list[1]})
}

type nestBody struct {
	IDs      []string `json:"ids"`
	Conflict string   `json:"conflict"`
	FolderID string   `json:"folderId"`
}

// nestItems makes the posted pages subpages of the page in the path, promoting it when needed, in one transaction.
func nestItems(e *core.RequestEvent) error {
	r, err := memberOfItem(e, e.Request.PathValue("id"))
	if err != nil {
		return err
	}
	var body nestBody
	if err := e.BindBody(&body); err != nil {
		return errInvalid("Invalid request body")
	}
	mode, err := parseConflict(body.Conflict, ConflictSuffix)
	if err != nil {
		return err
	}
	before, err := parentsOf(e.App, body.IDs)
	if err != nil {
		return err
	}
	folder, index, moved, err := Nest(e.App, e.Auth.Id, r.ID, body.IDs, body.FolderID, mode)
	if err != nil {
		return err
	}
	logMoves(e.App, e.Auth.Id, moved, folder.ID)
	notifyFolders(e.App, r.Workspace, append(before, r.Parent, folder.ID)...)
	list, err := listItemsByID(e.App.DB(), append([]string{folder.ID, index.ID}, body.IDs...))
	if err != nil {
		return err
	}
	return e.JSON(http.StatusOK, map[string]any{"items": list})
}

func demoteItem(e *core.RequestEvent) error {
	r, err := memberOfItem(e, e.Request.PathValue("id"))
	if err != nil {
		return err
	}
	var body conflictBody
	_ = e.BindBody(&body)
	mode, err := parseConflict(body.Conflict, ConflictSuffix)
	if err != nil {
		return err
	}
	index, err := Demote(e.App, r.ID, mode)
	if err != nil {
		return err
	}
	notifyFolders(e.App, r.Workspace, r.Parent, r.ID)
	return respondItem(e, index.ID)
}

func purgeItem(e *core.RequestEvent) error {
	r, err := memberOfItem(e, e.Request.PathValue("id"))
	if err != nil {
		return err
	}
	if err := DeleteForever(e.App, r.ID); err != nil {
		return err
	}
	return e.NoContent(http.StatusNoContent)
}

func emptyTrash(e *core.RequestEvent) error {
	ws := e.Request.URL.Query().Get("workspace")
	if _, err := workspaces.RequireMember(e, ws, workspaces.RoleMember); err != nil {
		return err
	}
	n, err := EmptyTrash(e.App, ws)
	if err != nil {
		return err
	}
	return e.JSON(http.StatusOK, map[string]int{"purged": n})
}

func respondItems(e *core.RequestEvent, ids []string) error {
	list, err := listItemsByID(e.App.DB(), ids)
	if err != nil {
		return err
	}
	return e.JSON(http.StatusOK, map[string]any{"items": list})
}

func respondItem(e *core.RequestEvent, id string) error {
	list, err := listItemsByID(e.App.DB(), []string{id})
	if err != nil || len(list) == 0 {
		return errNotFound("Item not found")
	}
	return e.JSON(http.StatusOK, map[string]any{"item": list[0]})
}

// notifyFolders tells realtime that the contents of the folders changed. "root" and "" both mean the workspace root.
// Services write with SQL, which bypasses the record hooks that announce plain record writes.
func notifyFolders(app core.App, workspace string, folders ...string) {
	for i, f := range folders {
		if isRootTarget(f) {
			folders[i] = ""
		}
	}
	// Clients that do not watch these folders still hold the moved or trashed items in their sync set: the workspace's
	// structure signal tells them to reload.
	realtime.NotifyFolders(app, workspace, append(folders, realtime.StructureKey(workspace))...)
}

// parentsOf returns the parents the items have now, so a move can announce the folders the items leave.
func parentsOf(app core.App, ids []string) ([]string, error) {
	loaded, err := loadRows(app.DB(), ids)
	if err != nil {
		return nil, err
	}
	out := make([]string, 0, len(loaded))
	for _, r := range loaded {
		out = append(out, r.Parent)
	}
	return out, nil
}
