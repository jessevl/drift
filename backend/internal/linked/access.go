// @file access.go
// @description Who sees which linked folder: workspace owners always, other members only when an owner chose them.
// Used by: routes.go, copyjob.go.
//
// Linked folders belong to the server, not to a workspace, so the choice is per workspace and folder
// (table linked_access, migration 039). The default, with no rows, is owners only.
package linked

import (
	"database/sql"
	"errors"
	"fmt"
	"sort"
	"strings"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/workspaces"
)

// Allowed reports whether the user may see the folder in the workspace.
func Allowed(app core.App, user, workspace, folder string) (bool, error) {
	folder = strings.ToLower(folder)
	owner, err := workspaces.HasRole(app, user, workspace, workspaces.RoleOwner)
	if err != nil || owner {
		return owner, err
	}
	member, err := workspaces.HasRole(app, user, workspace, workspaces.RoleMember)
	if err != nil || !member {
		return false, err
	}
	var one int
	err = app.DB().NewQuery("SELECT 1 FROM linked_access WHERE workspace = {:ws} AND folder = {:folder} AND user = {:user}").
		Bind(dbx.Params{"ws": workspace, "folder": folder, "user": user}).Row(&one)
	if errors.Is(err, sql.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, fmt.Errorf("check linked folder access: %w", err)
	}
	return true, nil
}

// Chosen returns the ids of the non-owner members an owner chose for the folder.
func Chosen(app core.App, workspace, folder string) ([]string, error) {
	folder = strings.ToLower(folder)
	var users []string
	rows, err := app.DB().NewQuery("SELECT user FROM linked_access WHERE workspace = {:ws} AND folder = {:folder}").
		Bind(dbx.Params{"ws": workspace, "folder": folder}).Rows()
	if err != nil {
		return nil, fmt.Errorf("list linked folder access: %w", err)
	}
	defer rows.Close()
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		users = append(users, id)
	}
	sort.Strings(users)
	if users == nil {
		users = []string{}
	}
	return users, rows.Err()
}

// SetChosen replaces the members who see the folder. Ids that are not members of the workspace are an error;
// owners need no row and are dropped.
func SetChosen(app core.App, workspace, folder string, users []string) error {
	folder = strings.ToLower(folder)
	keep := map[string]bool{}
	for _, u := range users {
		isMember, err := workspaces.HasRole(app, u, workspace, workspaces.RoleMember)
		if err != nil {
			return err
		}
		if !isMember {
			return fmt.Errorf("%s is not a member of this workspace", u)
		}
		if owner, err := workspaces.HasRole(app, u, workspace, workspaces.RoleOwner); err != nil {
			return err
		} else if !owner {
			keep[u] = true
		}
	}
	return app.RunInTransaction(func(tx core.App) error {
		if _, err := tx.DB().NewQuery("DELETE FROM linked_access WHERE workspace = {:ws} AND folder = {:folder}").
			Bind(dbx.Params{"ws": workspace, "folder": folder}).Execute(); err != nil {
			return fmt.Errorf("clear linked folder access: %w", err)
		}
		for u := range keep {
			if _, err := tx.DB().NewQuery("INSERT INTO linked_access (workspace, folder, user) VALUES ({:ws}, {:folder}, {:user})").
				Bind(dbx.Params{"ws": workspace, "folder": folder, "user": u}).Execute(); err != nil {
				return fmt.Errorf("grant linked folder access: %w", err)
			}
		}
		return nil
	})
}
