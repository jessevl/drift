// @file 045_suite_accounts.go
// @description Migration 045: the account fields Yard-managed Drift needs. `users.yardSub` (Yard's person id, unique when set), `users.admin` (the app-level admin of the suite contract) and `users.disabled` (no access: sessions end, data stays), all Hidden so nobody can set or read them through the API; and `workspaces.isHousehold`, the shared workspace a Yard claim makes (Hidden too).
// Used by: internal/suite (people push, sign-in), internal/setup (claim), internal/accounts. Idempotent; there is no down migration.
package migrations

import (
	"fmt"

	"ganigeorgiev.com/pocketbase/pocketbase/core"

	m "ganigeorgiev.com/pocketbase/pocketbase/migrations"
)

func init() {
	m.Register(RunSuiteAccounts, nil)
}

// RunSuiteAccounts applies migration 045; it is idempotent (the test runs it twice).
func RunSuiteAccounts(app core.App) error {
	users, err := app.FindCollectionByNameOrId("users")
	if err != nil {
		return err
	}
	changed := false
	if users.Fields.GetByName("yardSub") == nil {
		users.Fields.Add(&core.TextField{Name: "yardSub", Hidden: true, Max: 64})
		changed = true
	}
	if users.Fields.GetByName("admin") == nil {
		users.Fields.Add(&core.BoolField{Name: "admin", Hidden: true})
		changed = true
	}
	if users.Fields.GetByName("disabled") == nil {
		users.Fields.Add(&core.BoolField{Name: "disabled", Hidden: true})
		changed = true
	}
	// Written exactly as the lookup repeats it, so the partial index serves FindBySub.
	users.AddIndex("idx_users_yard_sub", true, "yardSub", "yardSub != ''")
	if changed {
		if err := app.Save(users); err != nil {
			return fmt.Errorf("add the suite account fields to users: %w", err)
		}
	}
	workspaces, err := app.FindCollectionByNameOrId("workspaces")
	if err != nil {
		return err
	}
	if workspaces.Fields.GetByName("isHousehold") == nil {
		workspaces.Fields.Add(&core.BoolField{Name: "isHousehold", Hidden: true})
		if err := app.Save(workspaces); err != nil {
			return fmt.Errorf("add workspaces.isHousehold: %w", err)
		}
	}
	return nil
}
