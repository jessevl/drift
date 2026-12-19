// @file people.go
// @description The people Yard pushes, bound to Frameer's Go kit `suite` (People: upsert by `sub`, also used by sign-in so a missed push heals, list and delete). A person gets Drift's normal account (the personal-workspace hook runs), is linked by `users.yardSub`, and joins the household workspace as admin or member matching their Drift role (followRole, in the push's transaction); a role change moves the membership role; disabling ends sessions and keeps memberships and data; removal follows account deletion (removeUser).
// Used by: routes.go (the kit's account routes).
package suite

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"net/http"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"
	kitsuite "github.com/jessevl/frameer/go/suite"

	"drift/internal/accounts"
	"drift/internal/workspaces"
)

// people is Drift's binding of the kit's people: admin only for role admin (the owner is not an admin by role),
// the household workspace follows the role, and removal hands kept things to the owner.
var people = &kitsuite.People{Name: "Drift", AfterSave: followRole, Delete: removeUser}

// HouseholdID is the shared workspace the claim made ("" when there is none).
func HouseholdID(app core.App) string {
	var id string
	if err := app.DB().NewQuery(`SELECT id FROM workspaces WHERE isHousehold = 1 ORDER BY created, id LIMIT 1`).Row(&id); err != nil {
		return ""
	}
	return id
}

// followRole puts a person in the household workspace as admin or member matching their role, and moves an existing
// membership with it. The owner already owns it; a membership as owner is never changed.
func followRole(app core.App, user *core.Record, role string) error {
	ws := HouseholdID(app)
	if ws == "" || role == "owner" {
		return nil
	}
	want := string(workspaces.RoleMember)
	if role == "admin" {
		want = string(workspaces.RoleAdmin)
	}
	var id, have string
	err := app.DB().NewQuery(`SELECT id, role FROM workspace_members WHERE user = {:u} AND workspace = {:w}`).
		Bind(dbx.Params{"u": user.Id, "w": ws}).Row(&id, &have)
	switch {
	case errors.Is(err, sql.ErrNoRows):
		col, err := app.FindCachedCollectionByNameOrId("workspace_members")
		if err != nil {
			return fmt.Errorf("find workspace_members: %w", err)
		}
		m := core.NewRecord(col)
		m.Set("workspace", ws)
		m.Set("user", user.Id)
		m.Set("role", want)
		return app.Save(m)
	case err != nil:
		return fmt.Errorf("find household membership: %w", err)
	case have == string(workspaces.RoleOwner) || have == want:
		return nil
	}
	_, err = app.DB().NewQuery(`UPDATE workspace_members SET role = {:r} WHERE id = {:id}`).Bind(dbx.Params{"r": want, "id": id}).Execute()
	return err
}

// removeUser hands the person's kept things to the owner; before the setup claim made an owner it answers 409.
func removeUser(_ context.Context, app core.App, user *core.Record, keep bool) error {
	owner, err := accounts.FindOwner(app)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			// Kept things go to the owner; under Yard the setup claim makes the owner before any push.
			return router.NewApiError(http.StatusConflict, "Drift has no owner yet: finish its setup first.", nil)
		}
		return fmt.Errorf("find owner for the handover: %w", err)
	}
	return workspaces.RemoveUser(app, user.Id, owner.Id, keep)
}
