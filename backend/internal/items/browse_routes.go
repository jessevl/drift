// @file browse_routes.go
// @description HTTP handlers of the workspace-wide views of the drive: media timeline, duplicates, recent items and the opened marker.
// Used by: RegisterRoutes (routes.go). Contracts are in docs/api/items.md.
package items

import (
	"net/http"
	"strings"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/hook"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"

	"drift/internal/workspaces"
)

func registerBrowseRoutes(r *router.Router[*core.RequestEvent], auth *hook.Handler[*core.RequestEvent]) {
	r.GET("/api/media", listMedia).Bind(auth)
	r.GET("/api/media/summary", mediaSummary).Bind(auth)
	r.GET("/api/media/pending", mediaPending).Bind(auth)
	r.GET("/api/media/places", mediaPlaces).Bind(auth)
	r.GET("/api/media/place", mediaPlace).Bind(auth)
	r.GET("/api/media/geo", mediaGeo).Bind(auth)
	r.GET("/api/media/geo/places", mediaGeoPlaces).Bind(auth)
	r.PATCH("/api/media/location", setMediaLocation).Bind(auth)
	r.GET("/api/duplicates", listDuplicates).Bind(auth)
	r.POST("/api/duplicates/keep", keepDuplicate).Bind(auth)
	registerSimilarRoutes(r, auth)
	registerPhotoFolderRoutes(r, auth)
}

func listMedia(e *core.RequestEvent) error {
	q := e.Request.URL.Query()
	if _, err := workspaces.RequireMember(e, q.Get("workspace"), workspaces.RoleMember); err != nil {
		return err
	}
	page, err := ListMediaQuery(e.App, mediaQueryOf(e))
	if err != nil {
		return err
	}
	return e.JSON(http.StatusOK, page)
}

// mediaQueryOf reads the shared media query parameters.
func mediaQueryOf(e *core.RequestEvent) MediaQuery {
	q := e.Request.URL.Query()
	return MediaQuery{
		Workspace: q.Get("workspace"), Kind: q.Get("kind"), User: e.Auth.Id,
		Starred: q.Get("starred") == "1", Screenshot: q.Get("screenshot") == "1", Places: q.Get("places") == "1", NoLocation: q.Get("nolocation") == "1", Person: q.Get("person"), Q: strings.TrimSpace(q.Get("q")), Pictures: q.Get("pic") == "1" || q.Get("pic") == "only", PicturesOnly: q.Get("pic") == "only",
		Cursor: q.Get("cursor"), Dir: q.Get("dir"), At: q.Get("at"), Limit: q.Get("limit"),
	}
}

func mediaSummary(e *core.RequestEvent) error {
	q := e.Request.URL.Query()
	if _, err := workspaces.RequireMember(e, q.Get("workspace"), workspaces.RoleMember); err != nil {
		return err
	}
	mq := mediaQueryOf(e)
	months, err := summaryMonths(q.Get("months"))
	if err != nil {
		return err
	}
	if _, _, err := mediaWhere(mq); err != nil {
		return err
	}
	etag := SummaryETag(mq, months)
	h := e.Response.Header()
	h.Set("ETag", etag)
	h.Set("Cache-Control", "private, no-cache")
	if matchesETag(e.Request.Header.Get("If-None-Match"), etag) {
		return e.NoContent(http.StatusNotModified)
	}
	body, _, err := CachedSummary(e.App, mq, months)
	if err != nil {
		return err
	}
	return e.Blob(http.StatusOK, "application/json", body)
}

func listDuplicates(e *core.RequestEvent) error {
	q := e.Request.URL.Query()
	if _, err := workspaces.RequireMember(e, q.Get("workspace"), workspaces.RoleMember); err != nil {
		return err
	}
	switch q.Get("kind") {
	case "same", "similar":
		return listPhotoGroups(e, q.Get("kind"))
	case "", "identical":
	default:
		return errInvalid("kind must be identical, same or similar")
	}
	page, err := ListDuplicates(e.App, q.Get("workspace"), q.Get("blob"), q.Get("cursor"), q.Get("limit"))
	if err != nil {
		return err
	}
	return e.JSON(http.StatusOK, page)
}

func keepDuplicate(e *core.RequestEvent) error {
	var body struct {
		Item string `json:"item"`
		// Others are the rest of a same-photo or similar group; without them every file with the kept file's bytes is meant.
		Others []string `json:"others"`
	}
	if err := e.BindBody(&body); err != nil || body.Item == "" {
		return errInvalid("Invalid request body")
	}
	if _, err := memberOfItem(e, body.Item); err != nil {
		return err
	}
	var workspace string
	var trashed, parents []string
	var err error
	if len(body.Others) > 0 {
		workspace, trashed, parents, err = KeepOthers(e.App, body.Item, body.Others)
	} else {
		workspace, trashed, parents, err = KeepOne(e.App, body.Item)
	}
	if err == nil {
		recordDeleter(e.App, e.Auth.Id, trashed...)
		MediaChanged(workspace)
		ExpireDuplicateCount(workspace)
	}
	if err != nil {
		return err
	}
	if len(trashed) > 0 {
		notifyFolders(e.App, workspace, parents...)
	}
	if trashed == nil {
		trashed = []string{}
	}
	return e.JSON(http.StatusOK, map[string]any{"trashed": trashed})
}
