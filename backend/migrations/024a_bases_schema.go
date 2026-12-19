// @file 024a_bases_schema.go
// @description Migration 024a: bases. Adds `base_rows` (the records of a `.dbase`), `base_row_events` (cell history), the `base_links` junction (relations, page and item links, attachments), the `base` item type, the `bases` system folder value and the `baseindex` job type.
// Used by: internal/bases (rows, query, sync endpoints), internal/items (counters, purge, copy). Idempotent; there is no down migration.
//
// Rows are server-managed: no access rules, so no client reads or writes them through the generic record API; the
// bases endpoints are the only door. `workspace` and `base` are plain text, not relations, so purging a base is one
// chunked DELETE instead of a PocketBase cascade that would load every row. `search` is the lower-cased text of a row's
// text cells (searched with an `instr` scan of one base's rows instead of an FTS table: no per-row index to
// maintain or to delete from, and 100k rows scan in tens of milliseconds). `bytes` is the length of `data`, so the
// base's size counter changes by exact deltas.
package migrations

import (
	"fmt"
	"slices"

	"ganigeorgiev.com/pocketbase/pocketbase/core"

	m "ganigeorgiev.com/pocketbase/pocketbase/migrations"
)

func init() {
	m.Register(RunBasesSchema, nil)
}

// RunBasesSchema applies migration 024a; it is idempotent (the test runs it twice).
func RunBasesSchema(app core.App) error {
	if err := addSelectValues(app, "items", "type", "base"); err != nil {
		return err
	}
	if err := addSelectValues(app, "items", "system", "bases"); err != nil {
		return err
	}
	if err := addSelectValues(app, "jobs", "type", "baseindex"); err != nil {
		return err
	}
	if err := addActivityActions(app, "base_import"); err != nil {
		return err
	}
	if _, err := app.FindCollectionByNameOrId("base_rows"); err == nil {
		return nil
	}

	rows := core.NewBaseCollection("base_rows")
	rows.Fields.Add(
		&core.AutodateField{Name: "created", OnCreate: true},
		&core.AutodateField{Name: "updated", OnCreate: true, OnUpdate: true},
		&core.TextField{Name: "workspace", Required: true, Max: 15},
		&core.TextField{Name: "base", Required: true, Max: 15},
		// Fractional index (base62, ASCII order): an insert between two rows writes one row.
		&core.TextField{Name: "order", Required: true, Max: 64},
		&core.JSONField{Name: "data", MaxSize: 200_000},
		&core.JSONField{Name: "calc", MaxSize: 200_000},
		&core.JSONField{Name: "hlc", MaxSize: 400_000},
		&core.TextField{Name: "parentRow", Max: 15},
		&core.NumberField{Name: "seq", OnlyInt: true},
		&core.NumberField{Name: "bytes", OnlyInt: true},
		&core.TextField{Name: "search", Max: 20_000},
		// '' or the ISO time of the soft delete; trashed rows are purged after 30 days.
		&core.TextField{Name: "deleted", Max: 40},
		&core.TextField{Name: "createdBy", Max: 15},
		&core.TextField{Name: "updatedBy", Max: 15},
	)
	// Written exactly as the query planner must see them (docs/api/bases.md).
	rows.AddIndex("idx_base_rows_order", false, "base, `order`, id", "deleted = ''")
	rows.AddIndex("idx_base_rows_updated", false, "base, updated, id", "")
	rows.AddIndex("idx_base_rows_parent", false, "base, parentRow, `order`", "parentRow != ''")
	rows.AddIndex("idx_base_rows_ws", false, "workspace", "")
	rows.AddIndex("idx_base_rows_trash", false, "deleted", "deleted != ''") // the daily purge of trashed rows
	if err := app.Save(rows); err != nil {
		return fmt.Errorf("create base_rows: %w", err)
	}

	events := core.NewBaseCollection("base_row_events")
	events.Fields.Add(
		&core.AutodateField{Name: "created", OnCreate: true},
		&core.TextField{Name: "base", Required: true, Max: 15},
		&core.TextField{Name: "row", Required: true, Max: 15},
		&core.TextField{Name: "actor", Max: 15},
		&core.TextField{Name: "field", Max: 40},
		&core.JSONField{Name: "before", MaxSize: 20_000},
		&core.JSONField{Name: "after", MaxSize: 20_000},
	)
	events.AddIndex("idx_base_row_events_row", false, "base, row, created", "")
	if err := app.Save(events); err != nil {
		return fmt.Errorf("create base_row_events: %w", err)
	}

	// base_links has a composite key and no `id`, so it is plain SQL (like the items name index). kind: 'r' relation
	// (target is a row id), 'i' page or item link (target is an item id), 'a' attachment (target is a blob sha256).
	for _, stmt := range []string{
		`CREATE TABLE IF NOT EXISTS base_links (base TEXT NOT NULL, field TEXT NOT NULL, source TEXT NOT NULL, target TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'r', PRIMARY KEY (base, field, source, target)) WITHOUT ROWID`,
		`CREATE INDEX IF NOT EXISTS idx_base_links_target ON base_links (target, field)`,
		`CREATE INDEX IF NOT EXISTS idx_base_links_source ON base_links (source)`,
	} {
		if _, err := app.DB().NewQuery(stmt).Execute(); err != nil {
			return fmt.Errorf("create base_links: %w", err)
		}
	}
	return nil
}

// addSelectValues appends values to a select field of a collection when they are missing.
func addSelectValues(app core.App, collection, field string, values ...string) error {
	c, err := app.FindCollectionByNameOrId(collection)
	if err != nil {
		return err
	}
	sel, ok := c.Fields.GetByName(field).(*core.SelectField)
	if !ok {
		return nil
	}
	changed := false
	for _, v := range values {
		if !slices.Contains(sel.Values, v) {
			sel.Values = append(sel.Values, v)
			changed = true
		}
	}
	if !changed {
		return nil
	}
	return app.Save(c)
}
