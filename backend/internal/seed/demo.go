// @file demo.go
// @description The demo user: created when DRIFT_DEMO=1, content reset to the starter state every night.
// Ported from planneer@a73f6b2:backend/hooks.go (ResetDemoUser) and backend/migrations/002_seed_demo_user.go
//
// Planneer created the demo user in a development-only migration and reset it from a build hook. Drift makes it a
// runtime option so a public demo server can run the production build, and resets through the job scheduler.
// Used by: internal/server.
package seed

import (
	"fmt"
	"log"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/items"
	"drift/internal/jobs"
)

// Demo account.
const (
	DemoEmail           = "demo@drift.example"
	DefaultDemoPassword = "drift-demo"
	// demoResetSchedule is a cron expression in server time: every night at 04:00.
	demoResetSchedule = "0 4 * * *"
)

// RegisterDemo creates the demo user when serving starts and schedules the nightly reset.
func RegisterDemo(app core.App, password string, now func() time.Time) {
	if password == "" {
		password = DefaultDemoPassword
	}
	app.OnServe().BindFunc(func(se *core.ServeEvent) error {
		if err := EnsureDemoUser(app, password); err != nil {
			return fmt.Errorf("demo user: %w", err)
		}
		return se.Next()
	})
	jobs.Every(app, "drift_demo_reset", demoResetSchedule, func() error { return ResetDemo(app, now) })
}

// EnsureDemoUser creates the demo user if it does not exist. Creating a user gives it a personal workspace with the
// starter content, like any signup.
func EnsureDemoUser(app core.App, password string) error {
	if _, err := app.FindAuthRecordByEmail("users", DemoEmail); err == nil {
		return nil
	}
	users, err := app.FindCollectionByNameOrId("users")
	if err != nil {
		return err
	}
	user := core.NewRecord(users)
	user.Set("email", DemoEmail)
	user.Set("name", "Demo User")
	user.Set("verified", true)
	user.SetPassword(password)
	if err := app.Save(user); err != nil {
		return fmt.Errorf("create demo user: %w", err)
	}
	log.Printf("[demo] created %s", DemoEmail)
	return nil
}

// ResetDemo puts the demo user's workspace back to the starter state: everything the visitor made is purged (system
// folders stay), then the starter content is created again.
func ResetDemo(app core.App, now func() time.Time) error {
	user, err := app.FindAuthRecordByEmail("users", DemoEmail)
	if err != nil {
		return nil // no demo user here: nothing to reset
	}
	workspace := user.GetString("defaultWorkspace")
	if workspace == "" {
		return fmt.Errorf("demo user has no default workspace")
	}

	// Everything a visitor can create sits at the root or directly in a system folder.
	var roots []string
	err = app.DB().NewQuery(`SELECT id FROM items WHERE workspace = {:ws} AND deleted = '' AND system = '' AND
			(parent = '' OR parent IN (SELECT id FROM items WHERE workspace = {:ws} AND system IN ('pages', 'tasks', 'whiteboards', 'journal')))`).
		Bind(dbx.Params{"ws": workspace}).Column(&roots)
	if err != nil {
		return fmt.Errorf("list demo content: %w", err)
	}
	for _, id := range roots {
		if _, err := items.SoftDelete(app, id); err != nil {
			return fmt.Errorf("delete demo item %s: %w", id, err)
		}
	}
	if _, err := items.EmptyTrash(app, workspace); err != nil {
		return fmt.Errorf("empty the demo trash: %w", err)
	}
	// Tasks in the Inbox belong to a system item, which stays.
	if _, err := app.DB().NewQuery("DELETE FROM task_tags WHERE workspace = {:ws}").Bind(dbx.Params{"ws": workspace}).Execute(); err != nil {
		return fmt.Errorf("delete demo task tags: %w", err)
	}
	if _, err := app.DB().NewQuery("DELETE FROM tasks WHERE workspace = {:ws}").Bind(dbx.Params{"ws": workspace}).Execute(); err != nil {
		return fmt.Errorf("delete demo tasks: %w", err)
	}
	if _, err := app.DB().NewQuery("DELETE FROM user_item_state WHERE user = {:u}").Bind(dbx.Params{"u": user.Id}).Execute(); err != nil {
		return fmt.Errorf("delete demo item state: %w", err)
	}

	if err := Apply(app, workspace, user.Id, now); err != nil {
		return err
	}
	log.Printf("[demo] reset %s", DemoEmail)
	return nil
}
