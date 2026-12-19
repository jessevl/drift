// @file hooks.go
// @description Workspace lifecycle hooks: personal workspace on signup, owner membership, server-managed fields, deletion cascade.
// Based on planneer@a73f6b2:backend/hooks.go:registerWorkspaceDeletionHook and registerUserOnboardingHook
//
// Signup and owner membership run in the same transaction as the record that triggers them, so a failure
// never leaves a user without a workspace or a workspace without an owner.
// Used by: internal/server.
package workspaces

import (
	"database/sql"
	"errors"
	"fmt"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/hook"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"
)

// PersonalWorkspaceName is the name of the workspace created for every new user.
const PersonalWorkspaceName = "Personal"

// RegisterHooks binds the workspace hooks to app.
func RegisterHooks(app core.App) {
	registerPersonalWorkspaceHook(app)
	registerOwnerMembershipHook(app)
	registerServerManagedFieldsHook(app)
	registerDefaultWorkspaceHook(app)
	registerDeletionHooks(app)
}

// registerDefaultWorkspaceHook keeps a user's defaultWorkspace among the workspaces they belong to. The client opens
// it at start-up, so a foreign id would only fail later and less clearly. Signup sets it through the personal-workspace
// hook, so only updates need the check. Superusers are trusted.
func registerDefaultWorkspaceHook(app core.App) {
	check := func(e *core.RecordRequestEvent) error {
		if e.HasSuperuserAuth() {
			return e.Next()
		}
		ws := e.Record.GetString("defaultWorkspace")
		if ws == "" || ws == e.Record.Original().GetString("defaultWorkspace") {
			return e.Next()
		}
		err := e.App.DB().NewQuery(membershipSQL).Bind(dbx.Params{"user": e.Record.Id, "workspace": ws}).Row(new(string), new(string))
		if err != nil {
			if !errors.Is(err, sql.ErrNoRows) {
				return e.InternalServerError("", fmt.Errorf("check default workspace %s: %w", ws, err))
			}
			return e.BadRequestError("The default workspace must be one you belong to.", nil)
		}
		return e.Next()
	}
	app.OnRecordUpdateRequest("users").BindFunc(check)
}

// registerPersonalWorkspaceHook gives each new user a personal workspace and points defaultWorkspace at it.
// The seed package adds the starter content.
func registerPersonalWorkspaceHook(app core.App) {
	app.OnRecordCreateExecute("users").Bind(&hook.Handler[*core.RecordEvent]{
		Id: "drift_personal_workspace",
		// Runs inside the record's own execute chain, after the system handlers have set up the event.
		Func: func(e *core.RecordEvent) error {
			original := e.App
			err := original.RunInTransaction(func(tx core.App) error {
				e.App = tx
				if err := e.Next(); err != nil {
					return err
				}
				return createPersonalWorkspace(tx, e.Record)
			})
			e.App = original
			return err
		},
	})
}

func createPersonalWorkspace(app core.App, user *core.Record) error {
	col, err := app.FindCachedCollectionByNameOrId("workspaces")
	if err != nil {
		return fmt.Errorf("find workspaces collection: %w", err)
	}
	ws := core.NewRecord(col)
	ws.Set("name", PersonalWorkspaceName)
	ws.Set("owner", user.Id)
	ws.Set("isPersonal", true)
	ws.Set("storageUsed", 0)
	if err := app.Save(ws); err != nil {
		return fmt.Errorf("create personal workspace for user %s: %w", user.Id, err)
	}

	// Raw update: the user record is mid-create and must not re-enter its own save hooks.
	user.Set("defaultWorkspace", ws.Id)
	if _, err := app.DB().Update("users", dbx.Params{"defaultWorkspace": ws.Id}, dbx.HashExp{"id": user.Id}).Execute(); err != nil {
		return fmt.Errorf("set default workspace for user %s: %w", user.Id, err)
	}
	return nil
}

// registerOwnerMembershipHook creates the owner's membership for every new workspace.
func registerOwnerMembershipHook(app core.App) {
	app.OnRecordCreateExecute("workspaces").Bind(&hook.Handler[*core.RecordEvent]{
		Id: "drift_owner_membership",
		Func: func(e *core.RecordEvent) error {
			original := e.App
			err := original.RunInTransaction(func(tx core.App) error {
				e.App = tx
				if err := e.Next(); err != nil {
					return err
				}
				col, err := tx.FindCachedCollectionByNameOrId("workspace_members")
				if err != nil {
					return fmt.Errorf("find workspace_members collection: %w", err)
				}
				m := core.NewRecord(col)
				m.Set("workspace", e.Record.Id)
				m.Set("user", e.Record.GetString("owner"))
				m.Set("role", string(RoleOwner))
				if err := tx.Save(m); err != nil {
					return fmt.Errorf("create owner membership for workspace %s: %w", e.Record.Id, err)
				}
				return nil
			})
			e.App = original
			return err
		},
	})
}

// registerServerManagedFieldsHook stops API clients from choosing the owner or counters of a new workspace.
// Superusers are trusted (the admin UI and the importer create workspaces for other users).
func registerServerManagedFieldsHook(app core.App) {
	app.OnRecordCreateRequest("workspaces").BindFunc(func(e *core.RecordRequestEvent) error {
		if e.HasSuperuserAuth() {
			return e.Next()
		}
		if e.Auth == nil {
			return e.UnauthorizedError("Authentication required", nil)
		}
		e.Record.Set("owner", e.Auth.Id)
		e.Record.Set("isPersonal", false)
		e.Record.Set("storageUsed", 0)
		e.Record.Set("quotaBytes", 0)
		return e.Next()
	})
}

// registerDeletionHooks protects personal workspaces and removes a workspace's rows together with it.
func registerDeletionHooks(app core.App) {
	app.OnRecordDelete("workspaces").BindFunc(func(e *core.RecordEvent) error {
		if e.Record.GetBool("isPersonal") {
			return router.NewBadRequestError("Cannot delete your personal workspace. Every user must keep at least one workspace.", nil)
		}
		return e.Next()
	})

	// Priority above PocketBase's own delete executor so this runs inside its transaction, before the
	// required-relation check, and with the transaction-bound app.
	app.OnRecordDeleteExecute("workspaces").Bind(&hook.Handler[*core.RecordEvent]{
		Id:       "drift_workspace_cascade",
		Priority: 100,
		Func: func(e *core.RecordEvent) error {
			if err := deleteWorkspaceRows(e.App, e.Record.Id); err != nil {
				return err
			}
			return e.Next()
		},
	})
}

func deleteWorkspaceRows(app core.App, workspaceID string) error {
	if _, err := app.DB().NewQuery("DELETE FROM workspace_members WHERE workspace = {:id}").
		Bind(dbx.Params{"id": workspaceID}).Execute(); err != nil {
		return fmt.Errorf("delete memberships of workspace %s: %w", workspaceID, err)
	}
	// Who may see each linked folder (migration 039) means nothing without the workspace.
	if _, err := app.DB().NewQuery("DELETE FROM linked_access WHERE workspace = {:id}").
		Bind(dbx.Params{"id": workspaceID}).Execute(); err != nil {
		return fmt.Errorf("delete linked folder access of workspace %s: %w", workspaceID, err)
	}
	return nil
}
