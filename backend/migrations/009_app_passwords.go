// @file 009_app_passwords.go
// @description Adds the `app_passwords` collection: per-user secrets for WebDAV Basic auth (a bcrypt hash only; the secret itself is shown once at creation).
// Used by: internal/webdav. Idempotent; there is no down migration.
//
// All API rules stay nil, so only the server reads or writes the collection (through /api/app-passwords). That keeps the
// hash out of every client response, even the owner's.
package migrations

import (
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	m "ganigeorgiev.com/pocketbase/pocketbase/migrations"
)

func init() {
	m.Register(func(app core.App) error {
		if _, err := app.FindCollectionByNameOrId("app_passwords"); err == nil {
			return nil
		}
		users, err := app.FindCollectionByNameOrId("users")
		if err != nil {
			return err
		}
		c := core.NewBaseCollection("app_passwords")
		c.Fields.Add(
			&core.AutodateField{Name: "created", OnCreate: true},
			&core.RelationField{Name: "user", CollectionId: users.Id, Required: true, MaxSelect: 1, CascadeDelete: true},
			&core.TextField{Name: "name", Required: true, Min: 1, Max: 100},
			&core.TextField{Name: "hash", Required: true, Max: 200},
			&core.DateField{Name: "lastUsed"},
		)
		c.AddIndex("idx_app_passwords_user", false, "user", "")
		return app.Save(c)
	}, nil)
}
