// @file 020_smart_folders.go
// @description Migration 020: the `smart` item type and system value, the server-only `item_tags` index, and the indexes the smart-folder rules are served by.
// Used by: the migration runner, internal/smart/engine. Idempotent; there is no down migration.
//
// `item_tags` is derived from `items.tags` by the items hook on every create and update that touches tags (like
// `item_links`), and filled for existing items here. It has no access rules: clients never read or write it, and it is
// not part of listings or realtime payloads. It exists because `json_each` over `tags` cannot use an index at 1M items.
//
// The updated indexes end in `id` so a keyset page (updated, id) is read straight off the index with no sort pass.
// The partial indexes are created with raw SQL: PocketBase's index parser mangles WHERE clauses it does not know, and
// a later save of the collection leaves indexes that are not listed in it alone.
package migrations

import (
	"fmt"
	"slices"

	"ganigeorgiev.com/pocketbase/pocketbase/core"

	m "ganigeorgiev.com/pocketbase/pocketbase/migrations"
)

var smartIndexStatements = []string{
	`CREATE INDEX IF NOT EXISTS idx_items_updated ON items (workspace, updated, id) WHERE deleted = ''`,
	`CREATE INDEX IF NOT EXISTS idx_items_size_files ON items (workspace, size) WHERE type = 'file' AND deleted = ''`,
	`CREATE INDEX IF NOT EXISTS idx_tasks_assignee ON tasks (workspace, assignee, completed)`,
	`CREATE INDEX IF NOT EXISTS idx_tasks_updated ON tasks (workspace, updated, id)`,
}

func init() {
	m.Register(RunSmartFolders, nil)
}

// RunSmartFolders applies migration 020; it is idempotent (the test runs it twice).
func RunSmartFolders(app core.App) error {
	if err := addItemSelectValues(app, "smart"); err != nil {
		return err
	}
	if err := createItemTags(app); err != nil {
		return err
	}
	for _, sql := range smartIndexStatements {
		if _, err := app.DB().NewQuery(sql).Execute(); err != nil {
			return fmt.Errorf("smart folder index: %w", err)
		}
	}
	return nil
}

// addItemSelectValues adds a value to the `type` and `system` selects of items.
func addItemSelectValues(app core.App, value string) error {
	c, err := app.FindCollectionByNameOrId("items")
	if err != nil {
		return err
	}
	changed := false
	for _, name := range []string{"type", "system"} {
		field, ok := c.Fields.GetByName(name).(*core.SelectField)
		if !ok {
			return fmt.Errorf("items.%s is not a select", name)
		}
		if !slices.Contains(field.Values, value) {
			field.Values = append(field.Values, value)
			changed = true
		}
	}
	if !changed {
		return nil
	}
	return app.Save(c)
}

func createItemTags(app core.App) error {
	if _, err := app.FindCollectionByNameOrId("item_tags"); err == nil {
		return nil
	}
	workspaces, err := app.FindCollectionByNameOrId("workspaces")
	if err != nil {
		return err
	}
	items, err := app.FindCollectionByNameOrId("items")
	if err != nil {
		return err
	}
	c := core.NewBaseCollection("item_tags")
	c.Fields.Add(
		&core.RelationField{Name: "workspace", CollectionId: workspaces.Id, Required: true, MaxSelect: 1, CascadeDelete: true},
		&core.RelationField{Name: "item", CollectionId: items.Id, Required: true, MaxSelect: 1, CascadeDelete: true},
		&core.TextField{Name: "tag", Required: true, Max: 200},
	)
	c.AddIndex("idx_item_tags_unique", true, "workspace, item, tag", "")
	c.AddIndex("idx_item_tags_tag", false, "workspace, tag, item", "")
	if err := app.Save(c); err != nil {
		return err
	}
	// One-off backfill. Items with unreadable or non-string tags are skipped; DISTINCT keeps the unique index happy
	// when a tag is listed twice.
	_, err = app.DB().NewQuery(`INSERT INTO item_tags (id, workspace, item, tag)
		SELECT substr(lower(hex(randomblob(8))), 1, 15), workspace, item, tag FROM (
			SELECT DISTINCT i.workspace AS workspace, i.id AS item, je.value AS tag
			FROM items i, json_each(CASE WHEN json_valid(i.tags) THEN i.tags ELSE '[]' END) je
			WHERE je.type = 'text' AND je.value != '' AND length(je.value) <= 200)`).Execute()
	if err != nil {
		return fmt.Errorf("backfill item_tags: %w", err)
	}
	return nil
}
