// @file lifecycle.go
// @description Workspace deletion with a typed-name confirmation, ownership transfer, and account deletion.
// Used by: RegisterRoutes.
//
// The rules:
//   - Only the owner deletes a workspace or hands it on, and only to an admin of the same workspace.
//   - A personal workspace is never deleted or handed on on its own; it goes with its account.
//   - An account is deleted after its password is entered again. Workspaces it owns alone are deleted with it;
//     a workspace with other members must be transferred or deleted first (409 lists them), so nobody loses a
//     shared workspace by someone else's decision. Memberships elsewhere are removed.
//
// Deleting a workspace runs through the record delete hooks: memberships, items and their dependents are removed in the
// delete transaction, and the stored bytes of blobs nothing else uses are swept by `gc` jobs (items package).
package workspaces

import (
	"fmt"
	"net/http"
	"strings"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

type deleteWorkspaceBody struct {
	Name string `json:"name"`
}

// deleteWorkspace deletes a workspace after its owner typed its name.
func deleteWorkspace(e *core.RequestEvent) error {
	workspaceID := e.Request.PathValue("workspaceId")
	if _, err := RequireMember(e, workspaceID, RoleOwner); err != nil {
		return err
	}
	var body deleteWorkspaceBody
	if err := e.BindBody(&body); err != nil {
		return e.BadRequestError("Invalid request body", err)
	}
	ws, err := e.App.FindRecordById("workspaces", workspaceID)
	if err != nil {
		return e.NotFoundError("Workspace not found", err)
	}
	if ws.GetBool("isPersonal") {
		return e.BadRequestError("Your personal workspace cannot be deleted on its own. Delete your account instead.", nil)
	}
	if strings.TrimSpace(body.Name) != ws.GetString("name") {
		return e.BadRequestError("Type the workspace's name to confirm.", nil)
	}
	if err := e.App.Delete(ws); err != nil {
		return e.InternalServerError("Failed to delete the workspace", err)
	}
	return e.NoContent(http.StatusNoContent)
}

type transferBody struct {
	User string `json:"user"`
}

// transferWorkspace makes an admin the owner; the previous owner becomes an admin.
func transferWorkspace(e *core.RequestEvent) error {
	workspaceID := e.Request.PathValue("workspaceId")
	me, err := RequireMember(e, workspaceID, RoleOwner)
	if err != nil {
		return err
	}
	var body transferBody
	if err := e.BindBody(&body); err != nil {
		return e.BadRequestError("Invalid request body", err)
	}
	ws, err := e.App.FindRecordById("workspaces", workspaceID)
	if err != nil {
		return e.NotFoundError("Workspace not found", err)
	}
	if ws.GetBool("isPersonal") {
		return e.BadRequestError("A personal workspace cannot be handed on.", nil)
	}
	var target, role string
	err = e.App.DB().NewQuery("SELECT id, role FROM workspace_members WHERE workspace = {:ws} AND user = {:user}").
		Bind(dbx.Params{"ws": workspaceID, "user": body.User}).Row(&target, &role)
	if err != nil || Role(role) != RoleAdmin {
		return e.BadRequestError("Choose an admin of this workspace as the new owner.", nil)
	}

	err = e.App.RunInTransaction(func(tx core.App) error {
		stmts := []struct {
			sql    string
			params dbx.Params
		}{
			{"UPDATE workspace_members SET role = 'admin' WHERE id = {:id}", dbx.Params{"id": me.ID}},
			{"UPDATE workspace_members SET role = 'owner' WHERE id = {:id}", dbx.Params{"id": target}},
			{"UPDATE workspaces SET owner = {:user}, updated = strftime('%Y-%m-%d %H:%M:%fZ', 'now') WHERE id = {:ws}", dbx.Params{"user": body.User, "ws": workspaceID}},
		}
		for _, s := range stmts {
			if _, err := tx.DB().NewQuery(s.sql).Bind(s.params).Execute(); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return e.InternalServerError("Failed to transfer the workspace", err)
	}
	return e.JSON(http.StatusOK, map[string]string{"owner": body.User})
}

type deleteAccountBody struct {
	Password string `json:"password"`
}

// sharedWorkspace names a workspace that blocks account deletion.
type sharedWorkspace struct {
	ID       string `db:"id" json:"id"`
	Name     string `db:"name" json:"name"`
	Personal bool   `db:"isPersonal" json:"personal"`
	Others   int    `db:"others" json:"others"`
}

// deleteAccount deletes the signed-in user after the password is entered again.
func deleteAccount(e *core.RequestEvent) error {
	var body deleteAccountBody
	if err := e.BindBody(&body); err != nil {
		return e.BadRequestError("Invalid request body", err)
	}
	if !e.Auth.ValidatePassword(body.Password) {
		return e.BadRequestError("The password is not correct.", nil)
	}

	var owned []sharedWorkspace
	err := e.App.DB().NewQuery(`SELECT w.id, w.name, w.isPersonal,
			(SELECT COUNT(*) FROM workspace_members m WHERE m.workspace = w.id AND m.user != w.owner) AS others
		FROM workspaces w WHERE w.owner = {:user} ORDER BY w.created, w.id`).
		Bind(dbx.Params{"user": e.Auth.Id}).All(&owned)
	if err != nil {
		return e.InternalServerError("Failed to list your workspaces", err)
	}
	var blocking []sharedWorkspace
	for _, w := range owned {
		if w.Others > 0 {
			blocking = append(blocking, w)
		}
	}
	if len(blocking) > 0 {
		return e.JSON(http.StatusConflict, map[string]any{
			"status":     http.StatusConflict,
			"message":    "Transfer or delete the workspaces you share with other people first.",
			"data":       map[string]any{},
			"workspaces": blocking,
		})
	}

	err = e.App.RunInTransaction(func(tx core.App) error { return removeAccount(tx, e.Auth.Id, owned) })
	if err != nil {
		return e.InternalServerError("Failed to delete the account", err)
	}
	return e.NoContent(http.StatusNoContent)
}

// removeAccount deletes the workspaces owned (a personal one goes with its account), then the user's memberships and
// the user. Items the person made in other workspaces stay. Used by deleteAccount and by RemoveUser.
func removeAccount(tx core.App, userID string, owned []sharedWorkspace) error {
	for _, w := range owned {
		ws, err := tx.FindRecordById("workspaces", w.ID)
		if err != nil {
			return err
		}
		if w.Personal {
			// The guard against deleting a personal workspace is for the workspace alone; here it goes with its account.
			if _, err := tx.DB().NewQuery("UPDATE workspaces SET isPersonal = 0 WHERE id = {:id}").Bind(dbx.Params{"id": w.ID}).Execute(); err != nil {
				return err
			}
			if ws, err = tx.FindRecordById("workspaces", w.ID); err != nil {
				return err
			}
		}
		if err := tx.Delete(ws); err != nil {
			return err
		}
	}
	if _, err := tx.DB().NewQuery("DELETE FROM workspace_members WHERE user = {:user}").Bind(dbx.Params{"user": userID}).Execute(); err != nil {
		return err
	}
	fresh, err := tx.FindRecordById("users", userID)
	if err != nil {
		return err
	}
	return tx.Delete(fresh)
}

// RemoveUser removes a user as their own account deletion does, without the password and without refusing:
// a shared workspace they own with other people goes to successor (the previous owner's membership ends), a shared one
// they are alone in is deleted with them, and their personal workspace is deleted, or with keep handed to successor as
// a shared workspace named "<name> (kept)" so nothing in it is lost.
func RemoveUser(app core.App, userID, successor string, keep bool) error {
	return app.RunInTransaction(func(tx core.App) error {
		var owned []sharedWorkspace
		err := tx.DB().NewQuery(`SELECT w.id, w.name, w.isPersonal,
				(SELECT COUNT(*) FROM workspace_members m WHERE m.workspace = w.id AND m.user != w.owner) AS others
			FROM workspaces w WHERE w.owner = {:user} ORDER BY w.created, w.id`).Bind(dbx.Params{"user": userID}).All(&owned)
		if err != nil {
			return fmt.Errorf("list workspaces of %s: %w", userID, err)
		}
		var remaining []sharedWorkspace
		for _, w := range owned {
			if w.Others == 0 && !(w.Personal && keep) {
				remaining = append(remaining, w)
				continue
			}
			if err := handOver(tx, w, userID, successor); err != nil {
				return err
			}
		}
		return removeAccount(tx, userID, remaining)
	})
}

// handOver makes successor the owner of w. The previous owner's membership is removed with their account.
func handOver(tx core.App, w sharedWorkspace, from, successor string) error {
	stmts := []struct {
		sql    string
		params dbx.Params
	}{
		{"DELETE FROM workspace_members WHERE workspace = {:ws} AND user = {:to}", dbx.Params{"ws": w.ID, "to": successor}},
		{"UPDATE workspace_members SET user = {:to} WHERE workspace = {:ws} AND user = {:from}", dbx.Params{"ws": w.ID, "to": successor, "from": from}},
		{"UPDATE workspaces SET owner = {:to}, isPersonal = 0, name = CASE WHEN {:personal} THEN (SELECT name FROM users WHERE id = {:from}) || ' (kept)' ELSE name END WHERE id = {:ws}", dbx.Params{"ws": w.ID, "to": successor, "from": from, "personal": w.Personal}},
	}
	for _, s := range stmts {
		if _, err := tx.DB().NewQuery(s.sql).Bind(s.params).Execute(); err != nil {
			return fmt.Errorf("hand workspace %s to %s: %w", w.ID, successor, err)
		}
	}
	return nil
}
