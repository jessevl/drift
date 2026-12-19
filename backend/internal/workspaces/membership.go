// @file membership.go
// @description Workspace roles and RequireMember, the membership check every workspace-scoped endpoint goes through.
// Used by: the HTTP handlers (items, blobs, search, WebDAV, ...).
package workspaces

import (
	"database/sql"
	"errors"
	"fmt"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

// Role is a member's level of access to a workspace.
type Role string

const (
	RoleMember Role = "member"
	RoleAdmin  Role = "admin"
	RoleOwner  Role = "owner"
)

func (r Role) rank() int {
	switch r {
	case RoleMember:
		return 1
	case RoleAdmin:
		return 2
	case RoleOwner:
		return 3
	}
	return 0
}

// AtLeast reports whether r grants at least the access of min. Unknown roles grant nothing.
func (r Role) AtLeast(min Role) bool {
	return r.rank() > 0 && r.rank() >= min.rank()
}

// Membership is the caller's row in workspace_members.
type Membership struct {
	ID          string
	UserID      string
	WorkspaceID string
	Role        Role
}

// membershipSQL is the lookup behind RequireMember; a query-plan test asserts it uses idx_unique_membership.
const membershipSQL = "SELECT id, role FROM workspace_members WHERE user = {:user} AND workspace = {:workspace}"

// RequireMember checks that the request user belongs to the workspace with at least minRole.
//
// It returns an API error that handlers return as is:
//   - 401 when the request has no authenticated user (superusers do not count: they have no memberships)
//   - 400 when workspaceID is empty
//   - 403 when the user is not a member, the workspace does not exist, or the role is too low.
//     Missing workspaces and non-membership are indistinguishable on purpose, so ids cannot be probed.
//
// One indexed query on the unique (user, workspace) index; it is safe on hot paths.
func RequireMember(e *core.RequestEvent, workspaceID string, minRole Role) (*Membership, error) {
	if e.Auth == nil {
		return nil, e.UnauthorizedError("Authentication required", nil)
	}
	if workspaceID == "" {
		return nil, e.BadRequestError("Workspace ID is required", nil)
	}
	if minRole.rank() == 0 {
		return nil, e.InternalServerError("", fmt.Errorf("RequireMember called with unknown role %q", minRole))
	}

	m := Membership{UserID: e.Auth.Id, WorkspaceID: workspaceID}
	var role string
	err := e.App.DB().
		NewQuery(membershipSQL).
		Bind(dbx.Params{"user": m.UserID, "workspace": workspaceID}).
		Row(&m.ID, &role)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, e.ForbiddenError("You are not a member of this workspace", nil)
	}
	if err != nil {
		return nil, e.InternalServerError("Failed to check workspace membership", err)
	}

	m.Role = Role(role)
	if !m.Role.AtLeast(minRole) {
		return nil, e.ForbiddenError("Your role does not allow this action", nil)
	}
	return &m, nil
}

// HasRole reports whether the user belongs to the workspace with at least minRole. It is RequireMember for code that
// has no request, such as the tus hooks, which only see the user id they were handed.
func HasRole(app core.App, userID, workspaceID string, minRole Role) (bool, error) {
	var id, role string
	err := app.DB().NewQuery(membershipSQL).Bind(dbx.Params{"user": userID, "workspace": workspaceID}).Row(&id, &role)
	if errors.Is(err, sql.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, fmt.Errorf("check membership of %s in %s: %w", userID, workspaceID, err)
	}
	return Role(role).AtLeast(minRole), nil
}
