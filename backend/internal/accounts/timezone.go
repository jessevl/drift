// @file timezone.go
// @description Validates `users.timezone` when a person saves it through the API: empty (automatic, the browser's zone) or a name time.LoadLocation knows.
// Used by: hooks.go (RegisterHooks).
//
// Only the request hook checks, so the setup claim and server-side saves keep working with whatever they carry; readers
// (memories, smart folders) treat an unknown name as "not set" anyway. The zone database is embedded by `time/tzdata`.
package accounts

import (
	"strings"
	"time"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"

	_ "time/tzdata" // zones for LoadLocation in a minimal container
)

func registerTimeZoneCheck(app core.App) {
	app.OnRecordUpdateRequest("users").BindFunc(func(e *core.RecordRequestEvent) error {
		// Only a changed value is checked: an old odd one must not block saving the name.
		if name := strings.TrimSpace(e.Record.GetString("timezone")); name != "" && name != e.Record.Original().GetString("timezone") {
			if _, err := time.LoadLocation(name); err != nil || name == "Local" || len(name) > 64 {
				return router.NewBadRequestError("Unknown time zone", map[string]any{"timezone": "Unknown time zone"})
			}
		}
		return e.Next()
	})
}
