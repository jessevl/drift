// @file 035e_name_keys.go
// @description Migration 035e: Unicode-aware name uniqueness. Adds items.nameKey (NFC + Unicode case fold of the name), keeps it with triggers, backfills it, and replaces the ASCII-only unique name index with a unique index on it.
// Used by: the migration runner, internal/items (name conflicts), internal/webdav. Idempotent; there is no down migration.
//
// The old unique index folded ASCII letters only (SQLite NOCASE). The key comes from internal/namekey, which also registers
// the SQL function `drift_namekey` the triggers call, so every writer of items.name (record hooks, raw SQL, the importer,
// the seed) gets the key without knowing about it. Names that already collided under the new folding (for example "Straße"
// and "STRASSE" in one folder) are renamed with the usual " (2)" suffix, oldest first, before the index is created.
package migrations

import (
	"fmt"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	m "ganigeorgiev.com/pocketbase/pocketbase/migrations"

	"drift/internal/namekey"
	drifttypes "drift/internal/types"
)

func init() {
	m.Register(RunNameKeys, nil)
}

// NameKeyIndex is the unique per-folder name index over live items. `parent` leads on purpose: with `workspace` first
// the planner, which has no statistics on a small instance, would pick it over idx_items_gps and other partial indexes
// for queries that only know the workspace.
const NameKeyIndex = "idx_items_namekey"

// nameKeyTriggers keep nameKey equal to drift_namekey(name). The WHEN clause skips writes that already carry the key,
// and SQLite does not run a trigger from the update it issues itself (recursive triggers are off).
var nameKeyTriggers = []string{
	`CREATE TRIGGER IF NOT EXISTS items_namekey_ai AFTER INSERT ON items
		WHEN NEW.nameKey != ` + namekey.SQLFunc + `(NEW.name)
		BEGIN UPDATE items SET nameKey = ` + namekey.SQLFunc + `(NEW.name) WHERE id = NEW.id; END`,
	`CREATE TRIGGER IF NOT EXISTS items_namekey_au AFTER UPDATE OF name ON items
		WHEN NEW.nameKey != ` + namekey.SQLFunc + `(NEW.name)
		BEGIN UPDATE items SET nameKey = ` + namekey.SQLFunc + `(NEW.name) WHERE id = NEW.id; END`,
}

// RunNameKeys applies migration 035e; it is idempotent (the test runs it twice).
func RunNameKeys(app core.App) error {
	items, err := app.FindCollectionByNameOrId("items")
	if err != nil {
		return err
	}
	if items.Fields.GetByName("nameKey") == nil {
		items.Fields.Add(&core.TextField{Name: "nameKey", Max: 1000, Hidden: true})
	}
	// The ASCII-only index goes first: the backfill below may briefly hold names it would still allow but the new one refuses.
	items.RemoveIndex("idx_items_name")
	if err := app.Save(items); err != nil {
		return fmt.Errorf("add items.nameKey: %w", err)
	}

	db := app.DB()
	if _, err := db.NewQuery(`UPDATE items SET nameKey = ` + namekey.SQLFunc + `(name) WHERE nameKey != ` + namekey.SQLFunc + `(name)`).Execute(); err != nil {
		return fmt.Errorf("backfill nameKey: %w", err)
	}
	if err := splitCollidingNames(app); err != nil {
		return err
	}

	items, err = app.FindCollectionByNameOrId("items")
	if err != nil {
		return err
	}
	if items.GetIndex(NameKeyIndex) == "" {
		items.AddIndex(NameKeyIndex, true, "parent, nameKey, workspace", "deleted = ''")
		if err := app.Save(items); err != nil {
			return fmt.Errorf("create %s: %w", NameKeyIndex, err)
		}
	}
	// The collection's index list can name an index the table lost (a restored backup); make sure it exists.
	if _, err := db.NewQuery("CREATE UNIQUE INDEX IF NOT EXISTS `" + NameKeyIndex + "` ON `items` (`parent`, `nameKey`, `workspace`) WHERE deleted = ''").Execute(); err != nil {
		return fmt.Errorf("create %s: %w", NameKeyIndex, err)
	}
	for _, s := range nameKeyTriggers {
		if _, err := db.NewQuery(s).Execute(); err != nil {
			return fmt.Errorf("create nameKey trigger: %w", err)
		}
	}
	return nil
}

// splitCollidingNames renames the live items whose name key is taken by an older sibling.
func splitCollidingNames(app core.App) error {
	db := app.DB()
	var groups []struct {
		Workspace string `db:"workspace"`
		Parent    string `db:"parent"`
		NameKey   string `db:"nameKey"`
	}
	if err := db.NewQuery(`SELECT workspace, parent, nameKey FROM items WHERE deleted = ''
		GROUP BY workspace, parent, nameKey HAVING COUNT(*) > 1`).All(&groups); err != nil {
		return fmt.Errorf("find colliding names: %w", err)
	}
	for _, g := range groups {
		var rows []struct {
			ID   string `db:"id"`
			Type string `db:"type"`
			Name string `db:"name"`
		}
		if err := db.NewQuery(`SELECT id, type, name FROM items WHERE workspace = {:w} AND parent = {:p} AND nameKey = {:k} AND deleted = ''
			ORDER BY created, id`).Bind(dbx.Params{"w": g.Workspace, "p": g.Parent, "k": g.NameKey}).All(&rows); err != nil {
			return fmt.Errorf("list colliding names: %w", err)
		}
		for _, r := range rows[1:] {
			renamed := false
			for n := 2; n < 10_000 && !renamed; n++ {
				candidate := drifttypes.SuffixFor(r.Type, r.Name, n)
				key := namekey.Key(candidate)
				var taken int
				if err := db.NewQuery(`SELECT COUNT(*) FROM items WHERE workspace = {:w} AND parent = {:p} AND nameKey = {:k} AND deleted = ''`).
					Bind(dbx.Params{"w": g.Workspace, "p": g.Parent, "k": key}).Row(&taken); err != nil {
					return fmt.Errorf("check name %q: %w", candidate, err)
				}
				if taken > 0 {
					continue
				}
				if _, err := db.NewQuery(`UPDATE items SET name = {:n}, nameKey = {:k} WHERE id = {:id}`).
					Bind(dbx.Params{"n": candidate, "k": key, "id": r.ID}).Execute(); err != nil {
					return fmt.Errorf("rename item %s: %w", r.ID, err)
				}
				renamed = true
			}
			if !renamed {
				return fmt.Errorf("no free name for item %s (%q)", r.ID, r.Name)
			}
		}
	}
	return nil
}
