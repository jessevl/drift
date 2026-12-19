// @file routes.go
// @description GET /api/places/search?q=&limit=: cities of the bundled table by name, for the place picker of the smart-folder builder and the Places chip.
// Used by: internal/server (RegisterRoutes).
package places

import (
	"net/http"
	"strconv"

	"ganigeorgiev.com/pocketbase/pocketbase/apis"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"
)

// maxSearchResults bounds one answer.
const maxSearchResults = 25

// RegisterRoutes binds the places endpoint.
func RegisterRoutes(r *router.Router[*core.RequestEvent]) {
	r.GET("/api/places/search", search).Bind(apis.RequireAuth("users"))
}

func search(e *core.RequestEvent) error {
	q := e.Request.URL.Query()
	limit := 8
	if v, err := strconv.Atoi(q.Get("limit")); err == nil && v > 0 {
		limit = min(v, maxSearchResults)
	}
	found := Search(q.Get("q"), limit)
	if found == nil {
		found = []Place{}
	}
	return e.JSON(http.StatusOK, map[string]any{"places": found})
}
