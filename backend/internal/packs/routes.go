// @file routes.go
// @description The pack endpoints, for the server owner only: GET /api/packs (every pack with its state and progress), POST /api/packs/{name}/download (start an install, with options) and POST /api/packs/{name}/remove.
// Used by: internal/server (RegisterRoutes), Settings › Photos.
//
// Packs are server-wide data, so the check is "the server owner" (`users.owner`), not a workspace role.
package packs

import (
	"drift/internal/accounts"
	"errors"
	"net/http"

	"ganigeorgiev.com/pocketbase/pocketbase/apis"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"
)

// RegisterRoutes binds the endpoints.
func (s *Service) RegisterRoutes(r *router.Router[*core.RequestEvent]) {
	r.GET("/api/packs", s.list).Bind(apis.RequireAuth("users"))
	r.POST("/api/packs/{name}/download", s.download).Bind(apis.RequireAuth("users"))
	r.POST("/api/packs/{name}/remove", s.remove).Bind(apis.RequireAuth("users"))
}

// RequireOwner is the admin check of every endpoint that changes or shows server-wide settings.
func RequireOwner(e *core.RequestEvent) error {
	if !accounts.IsAdmin(e.Auth) {
		return router.NewForbiddenError("Only the server owner can manage data packs", nil)
	}
	return nil
}

func (s *Service) list(e *core.RequestEvent) error {
	if err := RequireOwner(e); err != nil {
		return err
	}
	e.Response.Header().Set("Cache-Control", "no-store")
	return e.JSON(http.StatusOK, map[string]any{
		"packs":      s.Status(),
		"offlineDir": s.OfflineDir != "",
		"mirror":     s.BaseURL != "",
	})
}

func (s *Service) download(e *core.RequestEvent) error {
	if err := RequireOwner(e); err != nil {
		return err
	}
	var in Options
	if e.Request.ContentLength != 0 {
		if err := e.BindBody(&in); err != nil {
			return router.NewBadRequestError("Invalid body", err)
		}
	}
	if err := s.Enqueue(e.Request.Context(), e.Request.PathValue("name"), in); err != nil {
		return mapErr(err)
	}
	info, _ := s.Info(e.Request.PathValue("name"))
	return e.JSON(http.StatusAccepted, info)
}

func (s *Service) remove(e *core.RequestEvent) error {
	if err := RequireOwner(e); err != nil {
		return err
	}
	if err := s.Remove(e.Request.PathValue("name")); err != nil {
		return mapErr(err)
	}
	info, _ := s.Info(e.Request.PathValue("name"))
	return e.JSON(http.StatusOK, info)
}

func mapErr(err error) error {
	switch {
	case errors.Is(err, ErrUnknown):
		return router.NewNotFoundError("Unknown pack", nil)
	case errors.Is(err, ErrBusy):
		return router.NewApiError(http.StatusConflict, "The pack is being installed", nil)
	}
	return err
}
