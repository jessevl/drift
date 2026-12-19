// @file routes.go
// @description The suite account routes bound to Frameer's Go kit `suite` (RegisterAccountRoutes): GET /api/suite/info (public, with Drift's `restore`), POST /api/suite/signin (public, rate limited with password sign-in), and Yard's push routes (roles, people, dbadmin, config; push key). Drift keeps GET /api/suite/me (signed in).
// Used by: suite.go (RegisterRoutes). Contract: docs/api/suite-accounts.md.
package suite

import (
	"net/http"

	"ganigeorgiev.com/pocketbase/pocketbase/apis"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"
	kitsuite "github.com/jessevl/frameer/go/suite"

	"drift/internal/accounts"
)

// Roles are the descriptions Yard shows in its access matrix (80 characters at most each).
var Roles = map[string]string{
	"admin":  "Server settings and the Photos map; admin of the household workspace",
	"member": "Their own Personal workspace; member of the household workspace",
}

func registerAccountRoutes(r *router.Router[*core.RequestEvent], m *Managed) {
	kitsuite.RegisterAccountRoutes(r, m, kitsuite.AccountRoutes{
		People: people, Roles: Roles, DBAdminEmail: accounts.DBAdminEmail,
		Info: map[string]any{"restore": RestoreVersion},
	})
	// What the signed-in person's screens need and the hidden fields keep from the record API: their Drift role and
	// the household workspace (its members follow Yard).
	r.GET("/api/suite/me", func(e *core.RequestEvent) error {
		return e.JSON(http.StatusOK, map[string]any{
			"managed":   m.On(),
			"owner":     e.Auth.GetBool("owner"),
			"admin":     accounts.IsAdmin(e.Auth),
			"household": HouseholdID(e.App),
		})
	}).Bind(apis.RequireAuth("users"))
}

// RestoreVersion is the contract version of the restore routes (internal/suiterestore, docs/api/suite-restore.md),
// served as `restore` by GET /api/suite/info. Yard offers "Back into Drift" only when it is 1 or more.
const RestoreVersion = 1
