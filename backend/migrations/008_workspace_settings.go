// @file 008_workspace_settings.go
// @description Adds `workspaces.settings`, a small JSON object for per-workspace options; today the version retention ({"versions": {"keep": 20, "days": 30}}).
// Used by: version retention and the storage settings. Idempotent; there is no down migration.
//
// Owners and admins write it through the existing update rule. The server clamps whatever it reads, so a bad value
// can never keep less than the minimum the retention code enforces.
package migrations

import (
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	m "ganigeorgiev.com/pocketbase/pocketbase/migrations"
)

func init() {
	m.Register(func(app core.App) error {
		ws, err := app.FindCollectionByNameOrId("workspaces")
		if err != nil {
			return err
		}
		if ws.Fields.GetByName("settings") != nil {
			return nil
		}
		ws.Fields.Add(&core.JSONField{Name: "settings", MaxSize: 10_000})
		return app.Save(ws)
	}, nil)
}
