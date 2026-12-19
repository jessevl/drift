// @file viewlocks.go
// @description Enforces view locks on a base's document when it is saved through the generic item update (the keyed document patch checks them itself).
// Used by: RegisterHooks.
//
// A locked view cannot be changed or deleted; it can be unlocked, with nothing else changed, by the person who locked it
// or a workspace admin (the rule is `patch.EnforceViewLocks`). A refused change is a 403 with the reason.
package bases

import (
	"errors"

	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/patch"
	"drift/internal/types"
	"drift/internal/workspaces"
)

func registerViewLocks(app core.App) {
	app.OnRecordUpdateRequest("items").BindFunc(func(e *core.RecordRequestEvent) error {
		if e.Record.GetString("type") != types.TypeBase || e.Auth == nil || e.HasSuperuserAuth() {
			return e.Next()
		}
		before, after := e.Record.Original().GetString("doc"), e.Record.GetString("doc")
		if before == after {
			return e.Next()
		}
		admin, err := workspaces.HasRole(e.App, e.Auth.Id, e.Record.GetString("workspace"), workspaces.RoleAdmin)
		if err != nil {
			return err
		}
		next, err := patch.EnforceViewLocks([]byte(before), []byte(after), e.Auth.Id, admin)
		var locked *patch.LockError
		if errors.As(err, &locked) {
			return e.ForbiddenError(locked.Message, nil)
		}
		if err != nil {
			return err
		}
		e.Record.Set("doc", string(next))
		return e.Next()
	})
}
