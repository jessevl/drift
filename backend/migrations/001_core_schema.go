// @file 001_core_schema.go
// @description Core schema: user preference fields, workspaces, and workspace memberships with their access rules.
// Based on planneer@a73f6b2:backend/migrations/001_initial_schema.go (workspace, member and user preference fields only)
//
// Idempotent: it returns early when `workspaces` exists, and user fields are added only if missing.
// 002_items_schema.go adds the item tables; there is no down migration.
package migrations

import (
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/types"

	m "ganigeorgiev.com/pocketbase/pocketbase/migrations"
)

// memberOfWorkspace is true when the request user has a membership row in the record's workspace.
// A back-relation traversal is used instead of `@collection.workspace_members...` joins, which can
// match user and workspace on different rows.
const memberOfWorkspace = `@request.auth.id != '' && workspace_members_via_workspace.user ?= @request.auth.id`

func init() {
	m.Register(func(app core.App) error {
		if _, err := app.FindCollectionByNameOrId("workspaces"); err == nil {
			return nil
		}

		users, err := app.FindCollectionByNameOrId("users")
		if err != nil {
			return err
		}

		workspaces := core.NewBaseCollection("workspaces")
		workspaces.Fields.Add(
			&core.AutodateField{Name: "created", OnCreate: true},
			&core.AutodateField{Name: "updated", OnCreate: true, OnUpdate: true},
			&core.TextField{Name: "name", Required: true, Min: 1, Max: 100},
			&core.TextField{Name: "icon", Max: 50},
			&core.TextField{Name: "color", Max: 20},
			&core.RelationField{Name: "owner", CollectionId: users.Id, Required: true, MaxSelect: 1},
			&core.BoolField{Name: "isPersonal"},
			&core.NumberField{Name: "storageUsed", Min: types.Pointer(0.0)},
		)
		workspaces.AddIndex("idx_workspaces_owner", false, "owner", "")
		if err := app.Save(workspaces); err != nil {
			return err
		}

		members := core.NewBaseCollection("workspace_members")
		members.Fields.Add(
			&core.AutodateField{Name: "created", OnCreate: true},
			&core.RelationField{Name: "user", CollectionId: users.Id, Required: true, MaxSelect: 1},
			&core.RelationField{Name: "workspace", CollectionId: workspaces.Id, Required: true, MaxSelect: 1},
			&core.SelectField{Name: "role", Required: true, MaxSelect: 1, Values: []string{"owner", "admin", "member"}},
		)
		members.AddIndex("idx_unique_membership", true, "user, workspace", "")
		members.AddIndex("idx_members_workspace", false, "workspace", "")
		if err := app.Save(members); err != nil {
			return err
		}

		for _, f := range []core.Field{
			&core.TextField{Name: "timezone", Max: 50},
			&core.SelectField{Name: "theme", MaxSelect: 1, Values: []string{"light", "dark", "system"}},
			&core.JSONField{Name: "preferences", MaxSize: 100000},
			&core.RelationField{Name: "defaultWorkspace", CollectionId: workspaces.Id, MaxSelect: 1},
		} {
			if users.Fields.GetByName(f.GetName()) == nil {
				users.Fields.Add(f)
			}
		}
		if err := app.Save(users); err != nil {
			return err
		}

		// Access rules are applied last because they reference workspace_members.
		workspaces, err = app.FindCollectionByNameOrId("workspaces")
		if err != nil {
			return err
		}
		// Any signed-in user may create a workspace; the create hook forces owner, isPersonal and storageUsed.
		workspaces.CreateRule = types.Pointer(`@request.auth.id != ''`)
		workspaces.ListRule = types.Pointer(memberOfWorkspace)
		workspaces.ViewRule = workspaces.ListRule
		// Owners and admins update; owner, isPersonal and storageUsed are server-managed.
		workspaces.UpdateRule = types.Pointer(`@request.auth.id != '' &&
			@request.body.owner:isset = false &&
			@request.body.isPersonal:isset = false &&
			@request.body.storageUsed:isset = false &&
			(owner = @request.auth.id ||
			 (workspace_members_via_workspace.user ?= @request.auth.id && workspace_members_via_workspace.role ?= 'admin'))`)
		workspaces.DeleteRule = types.Pointer(`@request.auth.id != '' && owner = @request.auth.id && isPersonal = false`)
		if err := app.Save(workspaces); err != nil {
			return err
		}

		members, err = app.FindCollectionByNameOrId("workspace_members")
		if err != nil {
			return err
		}
		memberRead := `@request.auth.id != '' && workspace.workspace_members_via_workspace.user ?= @request.auth.id`
		members.ListRule = types.Pointer(memberRead)
		members.ViewRule = types.Pointer(memberRead)
		// Only the workspace owner manages memberships, and nobody can hand out the owner role.
		members.CreateRule = types.Pointer(`@request.auth.id != '' && workspace.owner = @request.auth.id && @request.body.role != 'owner'`)
		members.UpdateRule = types.Pointer(`@request.auth.id != '' && workspace.owner = @request.auth.id &&
			role != 'owner' && @request.body.role != 'owner' &&
			@request.body.user:isset = false && @request.body.workspace:isset = false`)
		members.DeleteRule = types.Pointer(`@request.auth.id != '' && workspace.owner = @request.auth.id && role != 'owner'`)
		return app.Save(members)
	}, nil)
}
