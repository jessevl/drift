// @file 024b_bases_folder.go
// @description Migration 024b: creates the `Bases/` system folder in every existing workspace that lacks one (new workspaces get it from items.CreateSystemContent).
// Used by: dev and e2e databases and upgrades. Idempotent; there is no down migration.
//
// The folder is inserted with SQL: it is a root folder, so it has no ancestors whose counters change. A user folder
// already called "Bases" keeps its name; the system folder gets the usual " (2)" suffix.
package migrations

import (
	"fmt"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	m "ganigeorgiev.com/pocketbase/pocketbase/migrations"
)

func init() {
	m.Register(RunBasesFolder, nil)
}

// RunBasesFolder applies migration 024b; it is idempotent (the test runs it twice).
func RunBasesFolder(app core.App) error {
	var workspaces []struct {
		ID    string `db:"id"`
		Owner string `db:"owner"`
	}
	err := app.DB().NewQuery(`SELECT id, owner FROM workspaces WHERE NOT EXISTS (SELECT 1 FROM items i WHERE i.workspace = workspaces.id AND i.system = 'bases')`).All(&workspaces)
	if err != nil {
		return fmt.Errorf("list workspaces without a Bases folder: %w", err)
	}
	for _, ws := range workspaces {
		name := "Bases"
		for n := 2; n < 1000; n++ {
			var taken int
			if err := app.DB().NewQuery(`SELECT COUNT(*) FROM items WHERE workspace = {:w} AND parent = '' AND deleted = '' AND name = {:n} COLLATE NOCASE`).
				Bind(dbx.Params{"w": ws.ID, "n": name}).Row(&taken); err != nil {
				return err
			}
			if taken == 0 {
				break
			}
			name = fmt.Sprintf("Bases (%d)", n)
		}
		_, err := app.DB().NewQuery(`INSERT INTO items (id, created, updated, workspace, createdBy, updatedBy, type, parent, name, path, system, deleted, deletedRoot, size, nativeCount, lazyCount)
			VALUES ({:id}, strftime('%Y-%m-%d %H:%M:%fZ', 'now'), strftime('%Y-%m-%d %H:%M:%fZ', 'now'), {:ws}, {:owner}, {:owner}, 'folder', '', {:name}, '/', 'bases', '', '', 0, 0, 1)`).
			Bind(dbx.Params{"id": core.GenerateDefaultRandomId(), "ws": ws.ID, "owner": ws.Owner, "name": name}).Execute()
		if err != nil {
			return fmt.Errorf("create the Bases folder of %s: %w", ws.ID, err)
		}
	}
	return nil
}
