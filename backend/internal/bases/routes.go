// @file routes.go
// @description HTTP endpoints of bases: query, count, aggregate, pivot, rows by id, changes since a cursor, the row batch write, field conversion and option merge or delete.
// Used by: internal/server (RegisterRoutes). Contracts are in docs/api/bases.md.
//
// Every handler authenticates (401), loads the base (404 for a missing, trashed or non-base item) and checks
// workspace membership (403). Bases follow the item's workspace access; finer permissions are out of scope in v1.
package bases

import (
	"net/http"
	"strconv"
	"strings"

	"ganigeorgiev.com/pocketbase/pocketbase/apis"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"

	"drift/internal/workspaces"
)

// RegisterRoutes binds the base endpoints.
func RegisterRoutes(r *router.Router[*core.RequestEvent]) {
	auth := apis.RequireAuth("users")
	r.POST("/api/bases/{id}/query", handleQuery).Bind(auth)
	r.POST("/api/bases/{id}/count", handleCount).Bind(auth)
	r.POST("/api/bases/{id}/aggregate", handleAggregate).Bind(auth)
	r.POST("/api/bases/{id}/pivot", handlePivot).Bind(auth)
	r.GET("/api/bases/{id}/rows", handleRows).Bind(auth)
	r.GET("/api/bases/{id}/rows/changes", handleChanges).Bind(auth)
	r.POST("/api/bases/{id}/rows/batch", handleBatch).Bind(auth)
	r.POST("/api/bases/{id}/forms/{viewId}/submit", handleFormSubmit).Bind(auth)
	r.POST("/api/bases/{id}/fields/{fid}/convert", handleConvert).Bind(auth)
	r.POST("/api/bases/{id}/fields/{fid}/options", handleOptions).Bind(auth)
	registerTransferRoutes(r, auth)
	registerConnectedRoutes(r, auth)
}

// loadFor loads the base of the request and checks that the caller is a member of its workspace.
func loadFor(e *core.RequestEvent) (*Base, error) {
	b, err := LoadBase(e.App.DB(), e.Request.PathValue("id"))
	if err != nil {
		return nil, err
	}
	if _, err := workspaces.RequireMember(e, b.Workspace, workspaces.RoleMember); err != nil {
		return nil, err
	}
	return b, nil
}

// asHTTP turns a rejected request (a bad filter, an unknown field) into a 400.
func asHTTP(err error) error {
	if oe, ok := err.(opError); ok {
		return router.NewBadRequestError(string(oe), nil)
	}
	return err
}

func userID(e *core.RequestEvent) string {
	if e.Auth != nil {
		return e.Auth.Id
	}
	return ""
}

func handleQuery(e *core.RequestEvent) error {
	b, err := loadFor(e)
	if err != nil {
		return err
	}
	var req QueryRequest
	if err := e.BindBody(&req); err != nil {
		return router.NewBadRequestError("Invalid request body", nil)
	}
	res, err := Query(e.App, b, userID(e), req)
	if err != nil {
		return asHTTP(err)
	}
	return e.JSON(http.StatusOK, res)
}

func handleCount(e *core.RequestEvent) error {
	b, err := loadFor(e)
	if err != nil {
		return err
	}
	var req QueryRequest
	if err := e.BindBody(&req); err != nil {
		return router.NewBadRequestError("Invalid request body", nil)
	}
	n, err := Count(e.App, b, userID(e), req)
	if err != nil {
		return asHTTP(err)
	}
	return e.JSON(http.StatusOK, map[string]any{"count": n, "capped": n >= MaxCount, "rowsEpoch": epochOf(b.ID)})
}

func handleAggregate(e *core.RequestEvent) error {
	b, err := loadFor(e)
	if err != nil {
		return err
	}
	var req AggregateRequest
	if err := e.BindBody(&req); err != nil {
		return router.NewBadRequestError("Invalid request body", nil)
	}
	res, err := Aggregate(e.App, b, userID(e), req)
	if err != nil {
		return asHTTP(err)
	}
	return e.JSON(http.StatusOK, res)
}

func handlePivot(e *core.RequestEvent) error {
	b, err := loadFor(e)
	if err != nil {
		return err
	}
	var req PivotRequest
	if err := e.BindBody(&req); err != nil {
		return router.NewBadRequestError("Invalid request body", nil)
	}
	res, err := Pivot(e.App, b, userID(e), req)
	if err != nil {
		return asHTTP(err)
	}
	return e.JSON(http.StatusOK, res)
}

func handleRows(e *core.RequestEvent) error {
	b, err := loadFor(e)
	if err != nil {
		return err
	}
	var ids []string
	for _, id := range strings.Split(e.Request.URL.Query().Get("ids"), ",") {
		if id = strings.TrimSpace(id); id != "" {
			ids = append(ids, id)
		}
	}
	if len(ids) == 0 {
		return router.NewBadRequestError("ids is required", nil)
	}
	rows, err := ByIDs(e.App, b, ids, e.Request.URL.Query().Get("hlc") == "1")
	if err != nil {
		return asHTTP(err)
	}
	return e.JSON(http.StatusOK, map[string]any{"rows": rows, "rowsEpoch": epochOf(b.ID)})
}

func handleChanges(e *core.RequestEvent) error {
	b, err := loadFor(e)
	if err != nil {
		return err
	}
	q := e.Request.URL.Query()
	limit, _ := strconv.Atoi(q.Get("limit"))
	res, err := Changes(e.App, b, q.Get("since"), q.Get("after"), limit)
	if err != nil {
		return asHTTP(err)
	}
	return e.JSON(http.StatusOK, res)
}

func handleBatch(e *core.RequestEvent) error {
	b, err := loadFor(e)
	if err != nil {
		return err
	}
	var body struct {
		Ops []Op `json:"ops"`
	}
	if err := e.BindBody(&body); err != nil {
		return router.NewBadRequestError("Invalid request body", nil)
	}
	if len(body.Ops) > MaxBatchOps {
		return router.NewBadRequestError("A batch holds at most 1000 operations", nil)
	}
	res, err := ApplyBatch(e.App, b, userID(e), body.Ops)
	if err != nil {
		return asHTTP(err)
	}
	return e.JSON(http.StatusOK, res)
}
