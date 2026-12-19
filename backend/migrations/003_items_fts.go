// @file 003_items_fts.go
// @description Full-text search tables and the triggers that keep them in sync: items_fts, items_name_fts, tasks_fts.
// Based on planneer@a73f6b2:backend/migrations/001_initial_schema.go (FTS5 tables and triggers)
//
// All three are external-content FTS5 tables over the rowid of their source table. Live, visible rows only are
// indexed: soft-deleted (`deleted != ”`) and hidden (`hidden = 1`) items are removed, and restored items return.
// Update triggers fire only when an indexed or gating column actually changed, because PocketBase rewrites every
// column on each save and folder counters change constantly.
// Idempotent (IF NOT EXISTS); there is no down migration.
package migrations

import (
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	m "ganigeorgiev.com/pocketbase/pocketbase/migrations"
)

var itemsFTSStatements = []string{
	// Content search over names, document text and excerpts.
	`CREATE VIRTUAL TABLE IF NOT EXISTS items_fts USING fts5(
		name, docText, excerpt,
		content='items', content_rowid='rowid', tokenize='unicode61'
	)`,
	// Search as you type: the trigram tokenizer matches any substring ("voice" finds "Invoice-2026.pdf").
	`CREATE VIRTUAL TABLE IF NOT EXISTS items_name_fts USING fts5(
		name,
		content='items', content_rowid='rowid', tokenize='trigram'
	)`,
	`CREATE VIRTUAL TABLE IF NOT EXISTS tasks_fts USING fts5(
		title, description,
		content='tasks', content_rowid='rowid', tokenize='porter unicode61'
	)`,

	`CREATE TRIGGER IF NOT EXISTS items_fts_ai AFTER INSERT ON items
	WHEN NEW.deleted = '' AND NEW.hidden = 0 BEGIN
		INSERT INTO items_fts(rowid, name, docText, excerpt) VALUES (NEW.rowid, NEW.name, NEW.docText, NEW.excerpt);
		INSERT INTO items_name_fts(rowid, name) VALUES (NEW.rowid, NEW.name);
	END`,
	`CREATE TRIGGER IF NOT EXISTS items_fts_ad AFTER DELETE ON items
	WHEN OLD.deleted = '' AND OLD.hidden = 0 BEGIN
		INSERT INTO items_fts(items_fts, rowid, name, docText, excerpt) VALUES ('delete', OLD.rowid, OLD.name, OLD.docText, OLD.excerpt);
		INSERT INTO items_name_fts(items_name_fts, rowid, name) VALUES ('delete', OLD.rowid, OLD.name);
	END`,
	`CREATE TRIGGER IF NOT EXISTS items_fts_au AFTER UPDATE OF name, docText, excerpt, deleted, hidden ON items
	WHEN OLD.name IS NOT NEW.name OR OLD.docText IS NOT NEW.docText OR OLD.excerpt IS NOT NEW.excerpt
		OR OLD.deleted IS NOT NEW.deleted OR OLD.hidden IS NOT NEW.hidden BEGIN
		INSERT INTO items_fts(items_fts, rowid, name, docText, excerpt)
			SELECT 'delete', OLD.rowid, OLD.name, OLD.docText, OLD.excerpt WHERE OLD.deleted = '' AND OLD.hidden = 0;
		INSERT INTO items_name_fts(items_name_fts, rowid, name)
			SELECT 'delete', OLD.rowid, OLD.name WHERE OLD.deleted = '' AND OLD.hidden = 0;
		INSERT INTO items_fts(rowid, name, docText, excerpt)
			SELECT NEW.rowid, NEW.name, NEW.docText, NEW.excerpt WHERE NEW.deleted = '' AND NEW.hidden = 0;
		INSERT INTO items_name_fts(rowid, name)
			SELECT NEW.rowid, NEW.name WHERE NEW.deleted = '' AND NEW.hidden = 0;
	END`,

	`CREATE TRIGGER IF NOT EXISTS tasks_fts_ai AFTER INSERT ON tasks BEGIN
		INSERT INTO tasks_fts(rowid, title, description) VALUES (NEW.rowid, NEW.title, NEW.description);
	END`,
	`CREATE TRIGGER IF NOT EXISTS tasks_fts_ad AFTER DELETE ON tasks BEGIN
		INSERT INTO tasks_fts(tasks_fts, rowid, title, description) VALUES ('delete', OLD.rowid, OLD.title, OLD.description);
	END`,
	`CREATE TRIGGER IF NOT EXISTS tasks_fts_au AFTER UPDATE OF title, description ON tasks
	WHEN OLD.title IS NOT NEW.title OR OLD.description IS NOT NEW.description BEGIN
		INSERT INTO tasks_fts(tasks_fts, rowid, title, description) VALUES ('delete', OLD.rowid, OLD.title, OLD.description);
		INSERT INTO tasks_fts(rowid, title, description) VALUES (NEW.rowid, NEW.title, NEW.description);
	END`,
}

func init() {
	m.Register(func(app core.App) error {
		for _, stmt := range itemsFTSStatements {
			if _, err := app.DB().NewQuery(stmt).Execute(); err != nil {
				return err
			}
		}
		return nil
	}, nil)
}
