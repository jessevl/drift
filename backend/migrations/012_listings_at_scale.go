// @file 012_listings_at_scale.go
// @description Schema for the large-folder views: a roots-only trash index, `id` in the media index, an index of shared blobs (duplicate finder), and `takenAt` for media that predate its extraction.
// Used by: the trash listing, GET /api/duplicates and GET /api/media. Idempotent; there is no down migration.
//
// Both indexes are partial, so they cost almost nothing to maintain: the trash index holds one entry per deleted
// item the user chose (not the 100,000 descendants that go with a folder, which keeps soft delete inside its budget),
// and the blob index holds only blobs that more than one reference points at.
package migrations

import (
	"fmt"
	"strings"

	"ganigeorgiev.com/pocketbase/pocketbase/core"

	m "ganigeorgiev.com/pocketbase/pocketbase/migrations"
)

func init() {
	m.Register(RunListingsAtScale, nil)
}

// RunListingsAtScale applies migration 012; it is idempotent (the test runs it twice).
func RunListingsAtScale(app core.App) error {
	items, err := app.FindCollectionByNameOrId("items")
	if err != nil {
		return err
	}
	// The media index gains `id`, the tie-breaker of the timeline's keyset order.
	reshape := !strings.Contains(items.GetIndex("idx_items_trash_roots"), "trash_roots") || !strings.Contains(items.GetIndex("idx_items_media"), "`id`")
	if reshape {
		items.RemoveIndex("idx_items_trash_roots")
		items.RemoveIndex("idx_items_media")
		items.AddIndex("idx_items_trash_roots", false, "workspace, deleted, id", "deleted != '' AND deletedRoot = id")
		items.AddIndex("idx_items_media", false, "workspace, takenAt, id", "type = 'file' AND (mime LIKE 'image/%' OR mime LIKE 'video/%') AND deleted = ''")
		if err := app.Save(items); err != nil {
			return fmt.Errorf("reshape the trash and media indexes: %w", err)
		}
	}
	blobs, err := app.FindCollectionByNameOrId("blobs")
	if err != nil {
		return err
	}
	if !strings.Contains(blobs.GetIndex("idx_blobs_shared"), "shared") {
		blobs.AddIndex("idx_blobs_shared", false, "workspace, size, id", "refCount > 1")
		if err := app.Save(blobs); err != nil {
			return fmt.Errorf("add the shared blobs index: %w", err)
		}
	}
	// Photos and videos that existed before the media timeline are dated by their upload until extraction runs.
	if _, err := app.DB().NewQuery(`UPDATE items SET takenAt = created
			WHERE (takenAt = '' OR takenAt IS NULL) AND type = 'file' AND (mime LIKE 'image/%' OR mime LIKE 'video/%')`).Execute(); err != nil {
		return fmt.Errorf("backfill takenAt: %w", err)
	}
	return nil
}
