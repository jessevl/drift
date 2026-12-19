// @file 010_d_extensions.go
// @description Renames existing native items to the d-prefixed extensions: `.page` -> `.dpage`, `.tasks` -> `.dtasks`, `.whiteboard` -> `.dboard`.
// Used by: dev and e2e databases with starter content; there is no production data yet. There is no down migration.
//
// Only items of the native types are renamed, so a plain file called `notes.page` stays what it is. `path` holds folder
// names only and so never changes. The FTS tables follow through the items_fts_au trigger. If the new name is already
// taken by a live sibling, the renamed item gets the usual " (2)" suffix instead of failing the unique name index.
// `updated` is bumped so synced clients fetch the new name. The literals are frozen here on purpose: a migration
// describes one moment in time and must not follow later changes to the registry.
package migrations

import (
	"fmt"
	"strconv"
	"strings"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	m "ganigeorgiev.com/pocketbase/pocketbase/migrations"
)

type extRename struct{ itemType, from, to string }

var dExtensionRenames = []extRename{
	{"page", ".page", ".dpage"},
	{"tasks", ".tasks", ".dtasks"},
	{"whiteboard", ".whiteboard", ".dboard"},
}

func init() {
	m.Register(func(app core.App) error {
		return app.RunInTransaction(func(tx core.App) error {
			for _, r := range dExtensionRenames {
				if err := renameExtension(tx, r); err != nil {
					return err
				}
			}
			return nil
		})
	}, nil)
}

type renameRow struct {
	ID        string `db:"id"`
	Workspace string `db:"workspace"`
	Parent    string `db:"parent"`
	Name      string `db:"name"`
	Deleted   string `db:"deleted"`
}

func renameExtension(app core.App, r extRename) error {
	var rows []renameRow
	err := app.DB().NewQuery(`SELECT id, workspace, parent, name, deleted FROM items
		WHERE type = {:type} AND length(name) > {:len} AND lower(substr(name, -{:len})) = {:from}
		ORDER BY created, id`).
		Bind(dbx.Params{"type": r.itemType, "len": len(r.from), "from": r.from}).All(&rows)
	if err != nil {
		return fmt.Errorf("list %s items to rename: %w", r.itemType, err)
	}
	for _, row := range rows {
		base := row.Name[:len(row.Name)-len(r.from)]
		name := base + r.to
		// The unique name index only covers live items, so a trashed item keeps its plain new name.
		for n := 2; row.Deleted == "" && n < 10000; n++ {
			var taken int
			err := app.DB().NewQuery(`SELECT COUNT(*) FROM items WHERE workspace = {:w} AND parent = {:p} AND deleted = ''
				AND name = {:n} COLLATE NOCASE AND id != {:id}`).
				Bind(dbx.Params{"w": row.Workspace, "p": row.Parent, "n": name, "id": row.ID}).Row(&taken)
			if err != nil {
				return fmt.Errorf("check name %q: %w", name, err)
			}
			if taken == 0 {
				break
			}
			name = strings.TrimRight(base, " ") + " (" + strconv.Itoa(n) + ")" + r.to
		}
		if _, err := app.DB().NewQuery(`UPDATE items SET name = {:n}, updated = strftime('%Y-%m-%d %H:%M:%fZ', 'now') WHERE id = {:id}`).
			Bind(dbx.Params{"n": name, "id": row.ID}).Execute(); err != nil {
			return fmt.Errorf("rename item %s: %w", row.ID, err)
		}
	}
	return nil
}
