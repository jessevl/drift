// @file 023b_memories.go
// @description Migration 023b: the `memories` collection (generated cards: On this day, Trips, Highlights) and the expression index `idx_items_media_md` behind On this day.
// Used by: internal/memories. Idempotent; there is no down migration.
//
// `memories` is server-only (no access rules): clients read it through GET /api/memories, which applies `hiddenBy` and
// the cover check. Nothing about a memory's photos is stored: `rules` describes them and is evaluated on demand.
// `idx_items_media_md` is keyed by the month and day of `takenAt` (`substr(takenAt, 6, 5)` = "MM-DD"), so "this day in
// earlier years" is a handful of seeks. Queries repeat the expression and the partial condition verbatim.
package migrations

import (
	"strings"

	"ganigeorgiev.com/pocketbase/pocketbase/core"

	m "ganigeorgiev.com/pocketbase/pocketbase/migrations"
)

func init() {
	m.Register(RunMemories, nil)
}

// MediaMDCondition is the WHERE of idx_items_media_md (the same as idx_items_media).
const MediaMDCondition = "type = 'file' AND (mime LIKE 'image/%' OR mime LIKE 'video/%') AND deleted = ''"

// RunMemories applies migration 023b; it is idempotent (the test runs it twice).
func RunMemories(app core.App) error {
	items, err := app.FindCollectionByNameOrId("items")
	if err != nil {
		return err
	}
	if !strings.Contains(items.GetIndex("idx_items_media_md"), "media_md") {
		items.AddIndex("idx_items_media_md", false, "workspace, substr(takenAt, 6, 5), takenAt", MediaMDCondition)
		if err := app.Save(items); err != nil {
			return err
		}
	}
	if _, err := app.FindCollectionByNameOrId("memories"); err == nil {
		return nil
	}
	workspaces, err := app.FindCollectionByNameOrId("workspaces")
	if err != nil {
		return err
	}
	c := core.NewBaseCollection("memories")
	c.Fields.Add(
		&core.AutodateField{Name: "created", OnCreate: true},
		&core.RelationField{Name: "workspace", CollectionId: workspaces.Id, Required: true, MaxSelect: 1, CascadeDelete: true},
		&core.SelectField{Name: "kind", Required: true, MaxSelect: 1, Values: []string{"on-this-day", "trip", "highlights"}},
		&core.TextField{Name: "key", Required: true, Max: 100},
		&core.TextField{Name: "title", Max: 200},
		&core.TextField{Name: "kicker", Max: 60},
		&core.TextField{Name: "startAt", Max: 30},
		&core.TextField{Name: "endAt", Max: 30},
		&core.JSONField{Name: "rules", MaxSize: 16 * 1024},
		// No cascade: a purged cover leaves the row, which the endpoint skips and the next run regenerates.
		&core.RelationField{Name: "cover", CollectionId: items.Id, MaxSelect: 1},
		&core.NumberField{Name: "itemCount", OnlyInt: true},
		&core.NumberField{Name: "score"},
		&core.JSONField{Name: "hiddenBy", MaxSize: 64 * 1024},
	)
	c.AddIndex("idx_memories_key", true, "workspace, key", "")
	return app.Save(c)
}
