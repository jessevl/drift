// @file media_pending.go
// @description GET /api/media/pending: how many files of a workspace still wait for their thumbnail, so Photos can say that pictures are on their way after a big upload.
// Used by: browse_routes.go. Contract: docs/api/items.md.
package items

import (
	"net/http"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/workspaces"
)

func mediaPending(e *core.RequestEvent) error {
	workspace := e.Request.URL.Query().Get("workspace")
	if _, err := workspaces.RequireMember(e, workspace, workspaces.RoleMember); err != nil {
		return err
	}
	var n int
	// The state index leaves only the open jobs to look at.
	err := e.App.DB().NewQuery("SELECT COUNT(DISTINCT target) FROM jobs WHERE state IN ('pending', 'running') AND type = 'thumbnail' AND workspace = {:ws}").
		Bind(dbx.Params{"ws": workspace}).Row(&n)
	if err != nil {
		return e.InternalServerError("Could not count the thumbnails to make", err)
	}
	e.Response.Header().Set("Cache-Control", "no-store")
	return e.JSON(http.StatusOK, map[string]int{"thumbnails": n})
}
