// @file routes.go
// @description HTTP routes under /api/workspaces (member list, transfer, delete) and DELETE /api/account.
// Based on planneer@a73f6b2:backend/routes.go:handleGetWorkspaceMembers
//
// Route registration pattern for every package: `RegisterRoutes(r *router.Router[*core.RequestEvent])` binds the
// package's routes with apis.RequireAuth("users") (401 without a user) and each handler starts with RequireMember (403).
// internal/server calls each package's RegisterRoutes once.
// Used by: internal/server.
package workspaces

import (
	"net/http"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/apis"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"
)

// RegisterRoutes binds the workspace routes.
func RegisterRoutes(r *router.Router[*core.RequestEvent]) {
	r.GET("/api/workspaces/{workspaceId}/members", listMembers).Bind(apis.RequireAuth("users"))
	r.POST("/api/workspaces/{workspaceId}/transfer", transferWorkspace).Bind(apis.RequireAuth("users"))
	r.DELETE("/api/workspaces/{workspaceId}", deleteWorkspace).Bind(apis.RequireAuth("users"))
	r.DELETE("/api/account", deleteAccount).Bind(apis.RequireAuth("users"))
}

type memberUser struct {
	ID     string `json:"id"`
	Email  string `json:"email"`
	Name   string `json:"name"`
	Avatar string `json:"avatar"`
}

type memberResponse struct {
	ID        string `json:"id"`
	User      string `json:"user"`
	Workspace string `json:"workspace"`
	Role      string `json:"role"`
	Created   string `json:"created"`
	Expand    struct {
		User *memberUser `json:"user"`
	} `json:"expand"`
}

// listMembers returns every member of the workspace with their user details: the owner first, then admins, then members, each oldest first.
// Emails are shown to fellow members even when a user hides theirs on their profile: members need them to manage invitations.
func listMembers(e *core.RequestEvent) error {
	workspaceID := e.Request.PathValue("workspaceId")
	if _, err := RequireMember(e, workspaceID, RoleMember); err != nil {
		return err
	}

	var rows []struct {
		ID      string `db:"id"`
		User    string `db:"user"`
		Role    string `db:"role"`
		Created string `db:"created"`
		Email   string `db:"email"`
		Name    string `db:"name"`
		Avatar  string `db:"avatar"`
	}
	err := e.App.DB().
		NewQuery(`SELECT m.id, m.user, m.role, m.created, u.email, u.name, u.avatar
			FROM workspace_members m JOIN users u ON u.id = m.user
			WHERE m.workspace = {:workspace}
			ORDER BY CASE m.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END, m.created, m.id`).
		Bind(dbx.Params{"workspace": workspaceID}).
		All(&rows)
	if err != nil {
		return e.InternalServerError("Failed to fetch members", err)
	}

	out := make([]memberResponse, 0, len(rows))
	for _, row := range rows {
		m := memberResponse{ID: row.ID, User: row.User, Workspace: workspaceID, Role: row.Role, Created: row.Created}
		m.Expand.User = &memberUser{ID: row.User, Email: row.Email, Name: row.Name, Avatar: row.Avatar}
		out = append(out, m)
	}
	return e.JSON(http.StatusOK, out)
}
