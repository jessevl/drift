// @file routes.go
// @description HTTP endpoints of versions: for files list, restore and label; for versioned documents (pages) the same routes answer with snapshots, plus doc, text, named, delete and checkpoint.
// Used by: internal/server (RegisterRoutes).
//
// Every handler authenticates, resolves the item's workspace and checks membership before touching a version.
// The route is chosen by the item's type: a file keeps its file_versions behaviour, a versioned type uses doc_versions.
package versions

import (
	"context"
	"net/http"

	"ganigeorgiev.com/pocketbase/pocketbase/apis"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"

	"drift/internal/extract"
	"drift/internal/items"
	"drift/internal/jobs"
	"drift/internal/realtime"
	"drift/internal/types"
	"drift/internal/workspaces"
)

// RegisterRoutes binds the version endpoints.
func RegisterRoutes(r *router.Router[*core.RequestEvent]) {
	auth := apis.RequireAuth("users")
	r.GET("/api/items/{id}/versions", list).Bind(auth)
	r.POST("/api/items/{id}/versions", createNamed).Bind(auth)
	r.POST("/api/items/{id}/versions/checkpoint", checkpoint).Bind(auth)
	r.GET("/api/items/{id}/versions/{vid}/doc", pageDoc).Bind(auth)
	r.GET("/api/items/{id}/versions/{vid}/text", pageText).Bind(auth)
	r.POST("/api/items/{id}/versions/{vid}/restore", restore).Bind(auth)
	r.PATCH("/api/items/{id}/versions/{vid}", label).Bind(auth)
	r.DELETE("/api/items/{id}/versions/{vid}", deleteVersion).Bind(auth)
}

// itemOfRequest loads the live item of the route and checks that the caller is a member of its workspace.
func itemOfRequest(e *core.RequestEvent) (*fileRow, error) {
	f, err := loadLive(e.App.DB(), e.Request.PathValue("id"))
	if err != nil {
		return nil, err
	}
	if _, err := workspaces.RequireMember(e, f.Workspace, workspaces.RoleMember); err != nil {
		return nil, err
	}
	return f, nil
}

// isVersioned reports whether the item keeps document snapshots.
func isVersioned(f *fileRow) bool {
	def, ok := types.ByType(f.Type)
	return ok && def.Versioned
}

func list(e *core.RequestEvent) error {
	f, err := itemOfRequest(e)
	if err != nil {
		return err
	}
	if isVersioned(f) {
		return listPage(e, f)
	}
	if f.Type != types.TypeFile {
		return router.NewNotFoundError("File not found", nil)
	}
	out, err := List(e.App.DB(), f.ID)
	if err != nil {
		return err
	}
	return e.JSON(http.StatusOK, map[string]any{"versions": out})
}

func restore(e *core.RequestEvent) error {
	f, err := itemOfRequest(e)
	if err != nil {
		return err
	}
	if isVersioned(f) {
		return restorePage(e, f)
	}
	if f.Type != types.TypeFile {
		return router.NewNotFoundError("File not found", nil)
	}
	if _, err := Restore(e.App, f.ID, e.Request.PathValue("vid"), e.Auth.Id); err != nil {
		return err
	}
	realtime.NotifyFolders(e.App, f.Workspace, f.Parent)
	out, err := List(e.App.DB(), f.ID)
	if err != nil {
		return err
	}
	for _, v := range out {
		if v.Current { // AddVersion dropped the thumbnails: have the restored content's regenerated
			items.EnqueueThumbnails(e.App, f.Workspace, v.SHA, v.Mime)
			// ...and re-read the restored bytes: the capture date, place and camera come back from the file itself.
			if m := jobs.Get(e.App); m != nil {
				_ = extract.Enqueue(context.Background(), m, f.Workspace, v.SHA, v.Mime)
			}
		}
	}
	return e.JSON(http.StatusOK, map[string]any{"versions": out})
}

func label(e *core.RequestEvent) error {
	f, err := itemOfRequest(e)
	if err != nil {
		return err
	}
	var body struct {
		Label string `json:"label"`
	}
	if err := e.BindBody(&body); err != nil {
		return router.NewBadRequestError("Invalid request body", nil)
	}
	if isVersioned(f) {
		return labelPage(e, f, body.Label)
	}
	if f.Type != types.TypeFile {
		return router.NewNotFoundError("File not found", nil)
	}
	if err := SetLabel(e.App, f.ID, e.Request.PathValue("vid"), body.Label); err != nil {
		return err
	}
	out, err := List(e.App.DB(), f.ID)
	if err != nil {
		return err
	}
	return e.JSON(http.StatusOK, map[string]any{"versions": out})
}
