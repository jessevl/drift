// @file 044a_bases_perf.go
// @description Migration 044a: `base_index_usage` (what each hot and chart index of a base is used for, kept across restarts), `base_rows_fts` rebuilt with the base id as a column so a row search matches one base's rows only, and text hot indexes rebuilt without case.
// Used by: the migration runner, internal/bases (indexlife.go, query.go). Idempotent; there is no down migration.
//
// `base_index_usage` has a composite key and no `id`, so it is plain SQL (like base_links): target is a field id or
// `~<chart spec>`, state is ” (counting uses), queued, built or failed.
//
// The row search used one trigram index over every base's rows, so a common word pulled the matching row ids of all
// bases before the base filter kept one base's. With the base id as a second FTS column the query matches
// `base : "<id>" AND search : "<text>"`, and FTS seeks both phrases together. The table is rebuilt only while it lacks
// the column. Its triggers follow `base` too.
//
// Text hot indexes made before this migration compare with case; the text sort and the "is" filter compare without it,
// so those indexes served neither. They are dropped; the next uses queue them again in the new form.
package migrations

import (
	"fmt"
	"regexp"
	"strings"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	m "ganigeorgiev.com/pocketbase/pocketbase/migrations"
)

func init() {
	m.Register(RunBasesPerf, nil)
}

var baseRowsFTSBaseTriggers = []string{
	`CREATE TRIGGER IF NOT EXISTS base_rows_fts_ai AFTER INSERT ON base_rows
	WHEN NEW.search IS NOT NULL AND NEW.search != '' BEGIN
		INSERT INTO base_rows_fts(rowid, base, search) VALUES (NEW.rowid, NEW.base, NEW.search);
	END`,
	`CREATE TRIGGER IF NOT EXISTS base_rows_fts_ad AFTER DELETE ON base_rows
	WHEN OLD.search IS NOT NULL AND OLD.search != '' BEGIN
		INSERT INTO base_rows_fts(base_rows_fts, rowid, base, search) VALUES ('delete', OLD.rowid, OLD.base, OLD.search);
	END`,
	`CREATE TRIGGER IF NOT EXISTS base_rows_fts_au AFTER UPDATE OF search, base ON base_rows
	WHEN OLD.search IS NOT NEW.search OR OLD.base IS NOT NEW.base BEGIN
		INSERT INTO base_rows_fts(base_rows_fts, rowid, base, search) SELECT 'delete', OLD.rowid, OLD.base, OLD.search WHERE OLD.search IS NOT NULL AND OLD.search != '';
		INSERT INTO base_rows_fts(rowid, base, search) SELECT NEW.rowid, NEW.base, NEW.search WHERE NEW.search IS NOT NULL AND NEW.search != '';
	END`,
}

var hotIndexNamePattern = regexp.MustCompile(`^idx_br_([a-z0-9]{15})_([A-Za-z0-9_]{1,40})$`)

// RunBasesPerf applies migration 044a; it is idempotent (the test runs it twice).
func RunBasesPerf(app core.App) error {
	db := app.DB()
	if _, err := db.NewQuery(`CREATE TABLE IF NOT EXISTS base_index_usage (
		base     TEXT NOT NULL,
		target   TEXT NOT NULL,
		uses     INTEGER NOT NULL DEFAULT 0,
		lastUsed TEXT NOT NULL DEFAULT '',
		state    TEXT NOT NULL DEFAULT '',
		attempts INTEGER NOT NULL DEFAULT 0,
		changed  TEXT NOT NULL DEFAULT '',
		PRIMARY KEY (base, target)) WITHOUT ROWID`).Execute(); err != nil {
		return fmt.Errorf("create base_index_usage: %w", err)
	}

	var hasBase int
	if err := db.NewQuery("SELECT COUNT(*) FROM pragma_table_xinfo('base_rows_fts') WHERE name = 'base'").Row(&hasBase); err != nil {
		return err
	}
	if hasBase == 0 {
		for _, stmt := range []string{
			"DROP TRIGGER IF EXISTS base_rows_fts_ai", "DROP TRIGGER IF EXISTS base_rows_fts_ad", "DROP TRIGGER IF EXISTS base_rows_fts_au",
			"DROP TABLE IF EXISTS base_rows_fts",
			`CREATE VIRTUAL TABLE base_rows_fts USING fts5(base, search, content='base_rows', content_rowid='rowid', tokenize='trigram')`,
			`INSERT INTO base_rows_fts(base_rows_fts) VALUES ('rebuild')`,
		} {
			if _, err := db.NewQuery(stmt).Execute(); err != nil {
				return fmt.Errorf("rebuild base_rows_fts: %w", err)
			}
		}
	}
	for _, stmt := range baseRowsFTSBaseTriggers {
		if _, err := db.NewQuery(stmt).Execute(); err != nil {
			return fmt.Errorf("base_rows_fts trigger: %w", err)
		}
	}

	var indexes []struct {
		Name string `db:"name"`
		SQL  string `db:"sql"`
	}
	if err := db.NewQuery("SELECT name, COALESCE(sql, '') AS sql FROM sqlite_master WHERE type = 'index' AND name LIKE 'idx_br_%'").All(&indexes); err != nil {
		return err
	}
	for _, ix := range indexes {
		parts := hotIndexNamePattern.FindStringSubmatch(ix.Name)
		if parts == nil || strings.Contains(ix.SQL, "COLLATE NOCASE") {
			continue
		}
		var fieldType string
		_ = db.NewQuery("SELECT COALESCE(json_extract(doc, {:p}), '') FROM items WHERE id = {:b}").
			Bind(dbx.Params{"p": `$.fields."` + parts[2] + `".type`, "b": parts[1]}).Row(&fieldType)
		switch fieldType {
		case "text", "longText", "url", "email", "phone":
			if _, err := db.NewQuery("DROP INDEX IF EXISTS " + ix.Name).Execute(); err != nil {
				return fmt.Errorf("drop the text index %s: %w", ix.Name, err)
			}
		}
	}
	return nil
}
