// @file 006_workspace_quota.go
// @description Adds the optional per-workspace storage quota override (`quotaBytes`) and keeps clients from setting it.
// Used by: internal/uploads. Idempotent; there is no down migration.
//
// 0 (or empty) means "use DRIFT_DEFAULT_QUOTA_GB". Only superusers change the value, like storageUsed.
package migrations

import (
	"strings"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/types"

	m "ganigeorgiev.com/pocketbase/pocketbase/migrations"
)

func init() {
	m.Register(func(app core.App) error {
		ws, err := app.FindCollectionByNameOrId("workspaces")
		if err != nil {
			return err
		}
		if ws.Fields.GetByName("quotaBytes") != nil {
			return nil
		}
		ws.Fields.Add(&core.NumberField{Name: "quotaBytes", OnlyInt: true, Min: types.Pointer(0.0)})
		if ws.UpdateRule != nil {
			rule := strings.Replace(*ws.UpdateRule, "@request.body.storageUsed:isset = false &&",
				"@request.body.storageUsed:isset = false &&\n\t\t\t@request.body.quotaBytes:isset = false &&", 1)
			ws.UpdateRule = &rule
		}
		return app.Save(ws)
	}, nil)
}
