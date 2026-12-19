// @file hooks.go
// @description Gives every new personal workspace its starter content, once, in the transaction that creates the user.
// Ported from planneer@a73f6b2:backend/hooks.go (registerUserOnboardingHook)
//
// Planneer ran the onboarding in a goroutine after the user existed. Drift does it inside the signup transaction: a user
// never exists without a workspace, and a failed signup leaves nothing behind.
// Used by: internal/server.
package seed

import (
	"fmt"
	"time"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/hook"
)

// RegisterHooks binds the starter content to the creation of personal workspaces. now supplies "today" for due dates
// (time.Now in production).
func RegisterHooks(app core.App, now func() time.Time) {
	// Priority 5: this runs inside the owner-membership hook (0) and around the system content hook (10), so the code
	// after Next sees the finished workspace with its system folders.
	app.OnRecordCreateExecute("workspaces").Bind(&hook.Handler[*core.RecordEvent]{
		Id:       "drift_starter_content",
		Priority: 5,
		Func: func(e *core.RecordEvent) error {
			if err := e.Next(); err != nil {
				return err
			}
			if !e.Record.GetBool("isPersonal") {
				return nil
			}
			if err := Apply(e.App, e.Record.Id, e.Record.GetString("owner"), now); err != nil {
				return fmt.Errorf("starter content for workspace %s: %w", e.Record.Id, err)
			}
			return nil
		},
	})
}
