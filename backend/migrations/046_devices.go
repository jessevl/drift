// @file 046_devices.go
// @description Migration 046: a device is an app password that may also open an API session. `app_passwords` gets `kind` (`dav` for every existing row, `device` for a linked phone), `platform`, `model` (display text) and `grantId` (the id of the link grant a device was claimed from, which the web app polls for), and the new `device_grants` collection holds the short-lived link codes (SHA-256 of the code only).
// Used by: internal/devices, internal/webdav. Idempotent; there is no down migration.
//
// Both collections have no API rules: only the server reads or writes them, so neither the hashes nor the codes can leave through the record API.
package migrations

import (
	"fmt"

	"ganigeorgiev.com/pocketbase/pocketbase/core"

	m "ganigeorgiev.com/pocketbase/pocketbase/migrations"
)

func init() {
	m.Register(RunDevices, nil)
}

// RunDevices applies migration 046; it is idempotent (the test runs it twice).
func RunDevices(app core.App) error {
	pw, err := app.FindCollectionByNameOrId("app_passwords")
	if err != nil {
		return err
	}
	if pw.Fields.GetByName("kind") == nil {
		pw.Fields.Add(
			&core.SelectField{Name: "kind", Values: []string{"dav", "device"}, MaxSelect: 1},
			&core.TextField{Name: "platform", Max: 100},
			&core.TextField{Name: "model", Max: 100},
			&core.TextField{Name: "grantId", Max: 50},
		)
		if err := app.Save(pw); err != nil {
			return fmt.Errorf("add the device fields to app_passwords: %w", err)
		}
	}
	// Every password that exists before devices is a WebDAV password.
	if _, err := app.DB().NewQuery("UPDATE app_passwords SET kind = 'dav' WHERE COALESCE(kind, '') = ''").Execute(); err != nil {
		return fmt.Errorf("mark the existing app passwords as dav: %w", err)
	}

	if _, err := app.FindCollectionByNameOrId("device_grants"); err == nil {
		return nil
	}
	users, err := app.FindCollectionByNameOrId("users")
	if err != nil {
		return err
	}
	c := core.NewBaseCollection("device_grants")
	c.Fields.Add(
		&core.AutodateField{Name: "created", OnCreate: true},
		&core.RelationField{Name: "user", CollectionId: users.Id, Required: true, MaxSelect: 1, CascadeDelete: true},
		&core.TextField{Name: "name", Max: 100},
		&core.TextField{Name: "codeHash", Required: true, Min: 64, Max: 64},
		&core.TextField{Name: "challenge", Max: 64},
		&core.DateField{Name: "expires", Required: true},
	)
	c.AddIndex("idx_device_grants_code", true, "codeHash", "")
	c.AddIndex("idx_device_grants_user", false, "user, created", "")
	if err := app.Save(c); err != nil {
		return fmt.Errorf("create device_grants: %w", err)
	}
	return nil
}
