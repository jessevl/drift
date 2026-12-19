// @file photo_folders.go
// @description GET and PUT /api/photos/folders: which folders the Photos section shows, and the sync that keeps the resolved prefixes and the month counters in step when the setting, or a folder it depends on, changes.
// Used by: RegisterRoutes (browse_routes.go), the item hooks, move, trash and restore. Contract: docs/api/photos-folders.md.
package items

import (
	"net/http"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/hook"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"

	"drift/internal/mediamonths"
	"drift/internal/photoscope"
	"drift/internal/realtime"
	"drift/internal/workspaces"
)

// PhotoScopeChanged is called (after the write that changed the Photos folders) so that derived data outside this
// package, such as the memories, is built again. The server sets it; tests leave it nil.
var PhotoScopeChanged func(workspace string)

// PhotosTopic is the realtime topic that tells clients the Photos folders of a workspace changed.
func PhotosTopic(workspace string) string { return "photos/" + workspace }

// syncPhotoScope resolves the Photos folders into their path prefixes inside the caller's transaction and, only when
// they changed, recounts the workspace's months: the scope moved under every photo at once, so there is no delta to
// apply (a rebuild like Recount, never part of a photo write).
func syncPhotoScope(tx core.App, workspace string) error {
	changed, err := photoscope.Sync(tx, workspace)
	if err != nil || !changed {
		return err
	}
	if err := mediamonths.RebuildWorkspace(tx, workspace); err != nil {
		return err
	}
	MediaChanged(workspace)
	return nil
}

func registerPhotoFolderRoutes(r *router.Router[*core.RequestEvent], auth *hook.Handler[*core.RequestEvent]) {
	r.GET("/api/photos/folders", getPhotoFolders).Bind(auth)
	r.PUT("/api/photos/folders", putPhotoFolders).Bind(auth)
}

type photoFolderJSON struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	// Path is where the folder sits, for people ("Drive" or "Drive / Archive").
	Path string `json:"path"`
}

type photoFoldersBody struct {
	// Folders are the folders Photos shows; empty when the workspace has no Photos folder and nothing is chosen.
	Folders []photoFolderJSON `json:"folders"`
	// IsDefault is true when nothing is chosen and Folders is the root folder named Photos (or empty).
	IsDefault bool `json:"isDefault"`
	// CanManage is whether the caller may change the setting (the workspace owner, like People).
	CanManage bool `json:"canManage"`
}

func buildPhotoFolders(app core.App, workspace string, m *workspaces.Membership) (*photoFoldersBody, error) {
	folders, isDefault, err := photoscope.Folders(app, workspace)
	if err != nil {
		return nil, err
	}
	body := &photoFoldersBody{Folders: []photoFolderJSON{}, IsDefault: isDefault, CanManage: m.Role == workspaces.RoleOwner}
	for _, f := range folders {
		body.Folders = append(body.Folders, photoFolderJSON{ID: f.ID, Name: f.Name, Path: photoscope.DisplayPath(app, f)})
	}
	return body, nil
}

func getPhotoFolders(e *core.RequestEvent) error {
	ws := e.Request.URL.Query().Get("workspace")
	m, err := workspaces.RequireMember(e, ws, workspaces.RoleMember)
	if err != nil {
		return err
	}
	body, err := buildPhotoFolders(e.App, ws, m)
	if err != nil {
		return err
	}
	e.Response.Header().Set("Cache-Control", "no-store")
	return e.JSON(http.StatusOK, body)
}

func putPhotoFolders(e *core.RequestEvent) error {
	ws := e.Request.URL.Query().Get("workspace")
	if _, err := workspaces.RequireMember(e, ws, workspaces.RoleMember); err != nil {
		return err
	}
	m, err := workspaces.RequireMember(e, ws, workspaces.RoleOwner)
	if err != nil {
		return errForbidden("Only the workspace owner can change the Photos folders")
	}
	var in struct {
		Folders []string `json:"folders"`
	}
	if err := e.BindBody(&in); err != nil {
		return errInvalid("Invalid body")
	}
	if len(in.Folders) > 50 {
		return errInvalid("At most 50 folders")
	}
	seen := map[string]bool{}
	ids := []string{}
	for _, id := range in.Folders {
		if seen[id] {
			continue
		}
		seen[id] = true
		var n int
		if err := e.App.DB().NewQuery("SELECT COUNT(*) FROM items WHERE id = {:id} AND workspace = {:ws} AND type = 'folder' AND deleted = ''").
			Bind(dbx.Params{"id": id, "ws": ws}).Row(&n); err != nil {
			return err
		}
		if n == 0 {
			return errNotFound("Folder not found")
		}
		ids = append(ids, id)
	}
	err = e.App.RunInTransaction(func(tx core.App) error {
		if err := photoscope.Save(tx, ws, ids, dbTime(now())); err != nil {
			return err
		}
		return syncPhotoScope(tx, ws)
	})
	if err != nil {
		return err
	}
	bumpEpoch()
	if PhotoScopeChanged != nil {
		PhotoScopeChanged(ws)
	}
	realtime.PublishMembers(e.App, PhotosTopic(ws), ws, map[string]any{"workspace": ws})
	body, err := buildPhotoFolders(e.App, ws, m)
	if err != nil {
		return err
	}
	return e.JSON(http.StatusOK, body)
}
