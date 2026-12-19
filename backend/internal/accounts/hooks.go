// @file hooks.go
// @description Drift's account hooks: its own time-zone check, then the owner hooks of Frameer's Go kit `accounts` (the first user is the owner; standalone, every save of the owner mirrors e-mail and password hash into one `_superusers` record), and IsAdmin.
// Used by: internal/server (RegisterHooks); IsAdmin by internal/suite, compass, packs, places and webdav.
package accounts

import (
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	kitaccounts "github.com/jessevl/frameer/go/accounts"
)

// RegisterHooks binds Drift's time-zone check, then the owner hooks: the first account is the owner (never a person
// Yard pushed) and, standalone, every save of the owner mirrors it into the superuser. Managed by Yard
// nothing mirrors: the superuser is its own account, see yard.go.
func RegisterHooks(app core.App, managed bool) {
	registerTimeZoneCheck(app)
	kitaccounts.RegisterHooks(app, managed)
}

// IsAdmin reports whether u may change the server-wide settings that are not about ownership itself: the owner, and
// an account Yard made an admin (`users.admin`). Data packs and the Photos service and map are such settings.
func IsAdmin(u *core.Record) bool {
	return u != nil && (u.GetBool("owner") || u.GetBool("admin"))
}
