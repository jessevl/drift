// @file 047_photo_folders.go
// @description Migration 047: the Photos folders. Tables `photo_settings` (per workspace, the chosen folder ids) and `photo_scopes` (the resolved path prefixes), the month-counter triggers re-created so they count only photos inside those folders, and the counters rebuilt for every workspace.
// Used by: internal/photoscope, internal/mediamonths, internal/items. Idempotent; there is no down migration.
//
// Every workspace starts on the default: its root folder named "Photos". A workspace whose photos live elsewhere
// therefore shows an empty Photos section until its owner chooses folders. That is intended.
package migrations

import (
	"fmt"

	"ganigeorgiev.com/pocketbase/pocketbase/core"

	m "ganigeorgiev.com/pocketbase/pocketbase/migrations"

	"drift/internal/mediamonths"
	"drift/internal/photoscope"
)

func init() {
	m.Register(RunPhotoFolders, nil)
}

// RunPhotoFolders applies migration 047; it is idempotent (the test runs it twice).
func RunPhotoFolders(app core.App) error {
	if err := EnsureMediaGroups(app); err != nil {
		return err
	}
	for _, s := range photoscope.Statements {
		if _, err := app.DB().NewQuery(s).Execute(); err != nil {
			return fmt.Errorf("photo folder tables: %w", err)
		}
	}
	var workspaces []string
	if err := app.DB().NewQuery("SELECT id FROM workspaces").Column(&workspaces); err != nil {
		return err
	}
	for _, ws := range workspaces {
		if _, err := photoscope.Sync(app, ws); err != nil {
			return fmt.Errorf("resolve the photo folders of %s: %w", ws, err)
		}
	}
	for _, s := range mediamonths.TriggerStatements() {
		if _, err := app.DB().NewQuery(s).Execute(); err != nil {
			return fmt.Errorf("media_months triggers: %w", err)
		}
	}
	for _, s := range mediamonths.BackfillStatements() {
		if _, err := app.DB().NewQuery(s).Execute(); err != nil {
			return fmt.Errorf("media_months backfill: %w", err)
		}
	}
	return nil
}
