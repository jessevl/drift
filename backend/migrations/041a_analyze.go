// @file 041a_analyze.go
// @description Migration 041a: the perceptual hash of a photo (`items.phash`), its band table `media_phash`, and the "not duplicates" pairs `dupe_dismissed`.
// Used by: internal/analyze (writes the hash and the bands), internal/items (similar-photo groups). Idempotent; there is no down migration.
//
// `phash` is the 64-bit DCT hash stored as a signed INTEGER (NULL until the analyze job has read the photo). A column
// added with plain SQL because PocketBase number fields cannot say "unknown". `media_phash` splits the hash into five
// bands so a lookup is an index seek instead of a scan: two hashes within Hamming distance 4 differ in at most four
// bits, so by the pigeonhole principle at least one of five bands is identical (four 16-bit bands would only
// guarantee this up to distance 3, and "same photo" accepts 4). Bands are 13, 13, 13, 13 and 12 bits wide.
// `dupe_dismissed` holds pairs the user marked as not duplicates, ordered (a < b).
package migrations

import (
	"fmt"

	"ganigeorgiev.com/pocketbase/pocketbase/core"

	m "ganigeorgiev.com/pocketbase/pocketbase/migrations"
)

func init() {
	m.Register(RunAnalyze, nil)
}

// RunAnalyze applies migration 041a; it is idempotent (the test runs it twice).
func RunAnalyze(app core.App) error {
	db := app.DB()
	var has int
	if err := db.NewQuery("SELECT COUNT(*) FROM pragma_table_xinfo('items') WHERE name = 'phash'").Row(&has); err != nil {
		return err
	}
	if has == 0 {
		if _, err := db.NewQuery("ALTER TABLE items ADD COLUMN phash INTEGER").Execute(); err != nil {
			return fmt.Errorf("add items.phash: %w", err)
		}
	}
	for _, s := range []string{
		`CREATE TABLE IF NOT EXISTS media_phash (
			workspace TEXT NOT NULL,
			band      INTEGER NOT NULL,
			value     INTEGER NOT NULL,
			item      TEXT NOT NULL,
			PRIMARY KEY (item, band)
		) WITHOUT ROWID`,
		`CREATE INDEX IF NOT EXISTS idx_media_phash_band ON media_phash (workspace, band, value)`,
		// A purged item leaves no bands behind. Trashed items keep theirs: they are filtered when a group is verified.
		`DROP TRIGGER IF EXISTS media_phash_ad`,
		`CREATE TRIGGER media_phash_ad AFTER DELETE ON items WHEN OLD.phash IS NOT NULL BEGIN
			DELETE FROM media_phash WHERE item = OLD.id;
		END`,
		`CREATE TABLE IF NOT EXISTS dupe_dismissed (
			workspace TEXT NOT NULL,
			a         TEXT NOT NULL,
			b         TEXT NOT NULL,
			PRIMARY KEY (workspace, a, b)
		) WITHOUT ROWID`,
	} {
		if _, err := db.NewQuery(s).Execute(); err != nil {
			return fmt.Errorf("analyze schema: %w", err)
		}
	}
	return nil
}
