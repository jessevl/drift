// @file 011_sharing.go
// @description Adds the `shares` and `file_requests` collections and the activity actions `link_opened` and `file_request_received`.
// Used by: internal/sharing. Idempotent; there is no down migration.
//
// Both collections keep only the SHA-256 of the link token (`tokenHash`, unique); the token itself is shown once, when the
// link is made. Passwords are bcrypt hashes. All API rules stay nil, so clients never read these rows (not even a hash)
// and every read and write goes through /api/shares and /api/requests. Rows go with their item or folder (cascade), so
// purging a shared item ends its links.
package migrations

import (
	"slices"

	"ganigeorgiev.com/pocketbase/pocketbase/core"

	m "ganigeorgiev.com/pocketbase/pocketbase/migrations"
)

func init() {
	m.Register(RunSharing, nil)
}

// RunSharing applies migration 011; it is idempotent (the test runs it twice).
func RunSharing(app core.App) error {
	if err := addActivityActions(app, "link_opened", "file_request_received"); err != nil {
		return err
	}
	users, err := app.FindCollectionByNameOrId("users")
	if err != nil {
		return err
	}
	workspaces, err := app.FindCollectionByNameOrId("workspaces")
	if err != nil {
		return err
	}
	items, err := app.FindCollectionByNameOrId("items")
	if err != nil {
		return err
	}
	if _, err := app.FindCollectionByNameOrId("shares"); err != nil {
		c := core.NewBaseCollection("shares")
		c.Fields.Add(
			&core.AutodateField{Name: "created", OnCreate: true},
			&core.RelationField{Name: "workspace", CollectionId: workspaces.Id, Required: true, MaxSelect: 1, CascadeDelete: true},
			&core.RelationField{Name: "item", CollectionId: items.Id, Required: true, MaxSelect: 1, CascadeDelete: true},
			&core.TextField{Name: "tokenHash", Required: true, Max: 64},
			&core.DateField{Name: "expires"},
			&core.TextField{Name: "passwordHash", Max: 100},
			&core.BoolField{Name: "allowDownload"},
			&core.NumberField{Name: "downloadLimit", OnlyInt: true, Min: floatPtr(0)},
			&core.NumberField{Name: "downloadCount", OnlyInt: true},
			&core.NumberField{Name: "openCount", OnlyInt: true},
			&core.RelationField{Name: "createdBy", CollectionId: users.Id, MaxSelect: 1},
			&core.BoolField{Name: "revoked"},
		)
		c.AddIndex("idx_shares_token", true, "tokenHash", "")
		c.AddIndex("idx_shares_item", false, "item", "")
		c.AddIndex("idx_shares_ws_creator", false, "workspace, createdBy, created", "")
		if err := app.Save(c); err != nil {
			return err
		}
	}
	if _, err := app.FindCollectionByNameOrId("file_requests"); err != nil {
		c := core.NewBaseCollection("file_requests")
		c.Fields.Add(
			&core.AutodateField{Name: "created", OnCreate: true},
			&core.RelationField{Name: "workspace", CollectionId: workspaces.Id, Required: true, MaxSelect: 1, CascadeDelete: true},
			&core.RelationField{Name: "folder", CollectionId: items.Id, Required: true, MaxSelect: 1, CascadeDelete: true},
			&core.TextField{Name: "tokenHash", Required: true, Max: 64},
			&core.TextField{Name: "title", Max: 200},
			&core.TextField{Name: "message", Max: 2000},
			&core.DateField{Name: "expires"},
			&core.NumberField{Name: "maxFileSize", OnlyInt: true, Min: floatPtr(0)},
			&core.BoolField{Name: "requireName"},
			&core.NumberField{Name: "receivedCount", OnlyInt: true},
			&core.RelationField{Name: "createdBy", CollectionId: users.Id, MaxSelect: 1},
			&core.BoolField{Name: "revoked"},
		)
		c.AddIndex("idx_file_requests_token", true, "tokenHash", "")
		c.AddIndex("idx_file_requests_folder", false, "folder", "")
		c.AddIndex("idx_file_requests_ws_creator", false, "workspace, createdBy, created", "")
		if err := app.Save(c); err != nil {
			return err
		}
	}
	return nil
}

func floatPtr(f float64) *float64 { return &f }

// addActivityActions appends values to the activity `action` select when they are missing.
func addActivityActions(app core.App, actions ...string) error {
	c, err := app.FindCollectionByNameOrId("activity")
	if err != nil {
		return err
	}
	field, ok := c.Fields.GetByName("action").(*core.SelectField)
	if !ok {
		return nil
	}
	changed := false
	for _, a := range actions {
		if !slices.Contains(field.Values, a) {
			field.Values = append(field.Values, a)
			changed = true
		}
	}
	if !changed {
		return nil
	}
	return app.Save(c)
}
