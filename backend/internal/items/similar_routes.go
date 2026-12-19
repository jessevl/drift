// @file similar_routes.go
// @description HTTP handlers of the Duplicates view beyond identical bytes (same-photo and similar groups, "not duplicates", the tab counts) and of live photos and bursts (members, Make cover, Keep only this).
// Used by: registerBrowseRoutes (browse_routes.go). Contracts are in docs/api/items.md.
package items

import (
	"net/http"
	"strings"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/hook"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"

	"drift/internal/mediagroup"
	"drift/internal/workspaces"
)

func registerSimilarRoutes(r *router.Router[*core.RequestEvent], auth *hook.Handler[*core.RequestEvent]) {
	r.POST("/api/duplicates/dismiss", dismissDuplicates).Bind(auth)
	r.GET("/api/duplicates/summary", duplicateSummary).Bind(auth)
	r.GET("/api/duplicates/count", duplicateCount).Bind(auth)
	r.GET("/api/media/{id}/group", mediaGroupMembers).Bind(auth)
	r.POST("/api/media/{id}/cover", makeCover).Bind(auth)
	r.POST("/api/media/{id}/keep-only", keepOnlyThis).Bind(auth)
}

func listPhotoGroups(e *core.RequestEvent, kind string) error {
	q := e.Request.URL.Query()
	n, err := parseGroupLimit(q.Get("limit"))
	if err != nil {
		return err
	}
	var page *PhotoGroupPage
	if kind == "same" {
		page, err = SamePhotoGroups(e.App, q.Get("workspace"), q.Get("cursor"), n)
	} else {
		page, err = SimilarGroups(e.App, q.Get("workspace"), q.Get("cursor"), n)
	}
	if err != nil {
		return err
	}
	return e.JSON(http.StatusOK, page)
}

func duplicateSummary(e *core.RequestEvent) error {
	ws := e.Request.URL.Query().Get("workspace")
	if _, err := workspaces.RequireMember(e, ws, workspaces.RoleMember); err != nil {
		return err
	}
	sum, err := SummarizeDuplicates(e.App, ws)
	if err != nil {
		return err
	}
	StoreDuplicateCount(ws, sum.Identical.Groups+sum.Same.Groups+sum.Similar.Groups, sum.Capped)
	return e.JSON(http.StatusOK, sum)
}

// duplicateCount serves the figure of the Duplicates row: cached, never a scan on the request.
func duplicateCount(e *core.RequestEvent) error {
	ws := e.Request.URL.Query().Get("workspace")
	if _, err := workspaces.RequireMember(e, ws, workspaces.RoleMember); err != nil {
		return err
	}
	return e.JSON(http.StatusOK, CachedDuplicateCount(e.App, ws))
}

func dismissDuplicates(e *core.RequestEvent) error {
	var body struct {
		Workspace string   `json:"workspace"`
		Items     []string `json:"items"`
	}
	if err := e.BindBody(&body); err != nil {
		return errInvalid("Invalid request body")
	}
	if _, err := workspaces.RequireMember(e, body.Workspace, workspaces.RoleMember); err != nil {
		return err
	}
	n, err := DismissGroup(e.App, body.Workspace, body.Items)
	if err != nil {
		return err
	}
	ExpireDuplicateCount(body.Workspace)
	return e.JSON(http.StatusOK, map[string]any{"dismissed": n})
}

// GroupMembers are the live members of the live photo or burst an item belongs to.
type GroupMembers struct {
	Group string `json:"group"`
	// Kind is "live" or "burst"; empty when the item is in no group.
	Kind string `json:"kind"`
	// Cover is the member the timeline shows.
	Cover   string     `json:"cover"`
	Members []ListItem `json:"members"`
}

func mediaGroupMembers(e *core.RequestEvent) error {
	it, err := memberOfItem(e, e.Request.PathValue("id"))
	if err != nil {
		return err
	}
	out, err := loadGroupMembers(e.App, it.ID, it.Workspace)
	if err != nil {
		return err
	}
	return e.JSON(http.StatusOK, out)
}

func loadGroupMembers(app core.App, id, workspace string) (*GroupMembers, error) {
	var group string
	if err := app.DB().NewQuery("SELECT mediaGroup FROM items WHERE id = {:id}").Bind(map[string]any{"id": id}).Row(&group); err != nil {
		return nil, err
	}
	out := &GroupMembers{Group: group, Members: []ListItem{}}
	if group == "" {
		return out, nil
	}
	var ids []string
	if err := app.DB().NewQuery(`SELECT id FROM items WHERE workspace = {:ws} AND mediaGroup = {:g} AND mediaGroup != '' AND type = 'file' AND deleted = ''
		ORDER BY takenLocal, id LIMIT 500`).Bind(map[string]any{"ws": workspace, "g": group}).Column(&ids); err != nil {
		return nil, err
	}
	members, err := listItemsByIDShaped(app.DB(), ids, ShapeTiles)
	if err != nil {
		return nil, err
	}
	out.Members, out.Kind = members, group[:strings.IndexByte(group, 58)]
	for _, m := range members {
		if !m.TimelineHidden {
			out.Cover = m.ID
			break
		}
	}
	return out, nil
}

func makeCover(e *core.RequestEvent) error {
	it, err := memberOfItem(e, e.Request.PathValue("id"))
	if err != nil {
		return err
	}
	if err := mediagroup.MakeCover(e.App, it.ID); err != nil {
		return err
	}
	MediaChanged(it.Workspace)
	return e.NoContent(http.StatusNoContent)
}

// keepOnlyThis trashes the other frames of a burst (their favourites and albums move to this one) and shows this one. It
// stays in the group, which now has one live member (no stack), so an Undo that restores the frames puts them back behind it.
func keepOnlyThis(e *core.RequestEvent) error {
	it, err := memberOfItem(e, e.Request.PathValue("id"))
	if err != nil {
		return err
	}
	group, err := loadGroupMembers(e.App, it.ID, it.Workspace)
	if err != nil {
		return err
	}
	if group.Kind != "burst" {
		return errInvalid("Only a burst has frames to discard")
	}
	var others []string
	for _, m := range group.Members {
		if m.ID != it.ID {
			others = append(others, m.ID)
		}
	}
	trashed := []string{}
	if len(others) > 0 {
		var parents []string
		_, trashed, parents, err = KeepOthers(e.App, it.ID, others)
		if err != nil {
			return err
		}
		recordDeleter(e.App, e.Auth.Id, trashed...)
		notifyFolders(e.App, it.Workspace, parents...)
	}
	if _, err := e.App.DB().NewQuery("UPDATE items SET timelineHidden = 0 WHERE id = {:id}").Bind(map[string]any{"id": it.ID}).Execute(); err != nil {
		return err
	}
	MediaChanged(it.Workspace)
	return e.JSON(http.StatusOK, map[string]any{"trashed": trashed})
}
