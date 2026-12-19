// @file 038_owner.go
// @description Migration 038: `users.owner`, the flag that marks the first user of the server, with a backfill for existing databases.
// Used by: internal/accounts (owner hook and the owner superuser mirror), internal/setup. Idempotent; there is no down migration.
//
// The owner is the person who runs the server and the only user mirrored to a PocketBase superuser. The field is Hidden:
// PocketBase drops hidden fields from the request body of non-superusers and from every response, so nobody can set
// it through the API. Backfill: the user of a used setup claim (Yard's person), else the earliest created user.
package migrations

import (
	"fmt"

	"ganigeorgiev.com/pocketbase/pocketbase/core"

	m "ganigeorgiev.com/pocketbase/pocketbase/migrations"
)

func init() {
	m.Register(RunOwner, nil)
}

// RunOwner applies migration 038; it is idempotent (the test runs it twice).
func RunOwner(app core.App) error {
	users, err := app.FindCollectionByNameOrId("users")
	if err != nil {
		return err
	}
	if users.Fields.GetByName("owner") == nil {
		users.Fields.Add(&core.BoolField{Name: "owner", Hidden: true})
		if err := app.Save(users); err != nil {
			return fmt.Errorf("add users.owner: %w", err)
		}
	}
	var one int
	if app.DB().NewQuery(`SELECT 1 FROM users WHERE owner = 1 LIMIT 1`).Row(&one) == nil {
		return nil
	}
	res, err := app.DB().NewQuery(`UPDATE users SET owner = 1 WHERE id = (
		SELECT u.id FROM setup_claims c JOIN users u ON u.id = c.userId WHERE c.usedAt != 0 ORDER BY c.usedAt, c.tokenHash LIMIT 1)`).Execute()
	if err != nil {
		return fmt.Errorf("backfill users.owner from the setup claim: %w", err)
	}
	if n, _ := res.RowsAffected(); n > 0 {
		return nil
	}
	if _, err := app.DB().NewQuery(`UPDATE users SET owner = 1 WHERE id = (SELECT id FROM users ORDER BY created, rowid LIMIT 1)`).Execute(); err != nil {
		return fmt.Errorf("backfill users.owner from the earliest user: %w", err)
	}
	return nil
}
