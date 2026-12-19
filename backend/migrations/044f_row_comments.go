// @file 044f_row_comments.go
// @description Migration 044f: `base_row_comments`, the comment thread of each record of a base, and `notifications`, the per-person inbox (mentions and replies in threads one takes part in).
// Used by: the migration runner, internal/bases (row comments, mentions), internal/notify (the inbox). Idempotent; there is no down migration.
//
// Both are plain tables written only by the server (like base_links): no client reads them through the generic record
// API. A comment's `body` is plain text in which a mention is a token `@[Name](user:<id>)` or `@[Title](item:<id>)`;
// `mentions` is the JSON list of the user ids it mentions. `resolved` is ” or the time the comment was resolved.
// Comments are keyed by (base, row) so a thread, the comment counts of a base and the purge of a base or of purged rows
// are all index ranges. A notification names what it is about by base, row, comment and item ids and keeps the title
// and excerpt it was created with, so the inbox lists without joining; `read` is ” or the time it was read.
package migrations

import (
	"fmt"

	"ganigeorgiev.com/pocketbase/pocketbase/core"

	m "ganigeorgiev.com/pocketbase/pocketbase/migrations"
)

func init() {
	m.Register(RunRowComments, nil)
}

// RunRowComments applies migration 044f; it is idempotent (the test runs it twice).
func RunRowComments(app core.App) error {
	for _, stmt := range []string{
		`CREATE TABLE IF NOT EXISTS base_row_comments (
			id         TEXT PRIMARY KEY NOT NULL,
			workspace  TEXT NOT NULL,
			base       TEXT NOT NULL,
			row        TEXT NOT NULL,
			author     TEXT NOT NULL,
			body       TEXT NOT NULL,
			mentions   TEXT NOT NULL DEFAULT '[]',
			resolved   TEXT NOT NULL DEFAULT '',
			resolvedBy TEXT NOT NULL DEFAULT '',
			edited     TEXT NOT NULL DEFAULT '',
			created    TEXT NOT NULL,
			updated    TEXT NOT NULL
		)`,
		// The thread of a row in order, the counts of a base (GROUP BY row) and the purges.
		`CREATE INDEX IF NOT EXISTS idx_base_row_comments_row ON base_row_comments (base, row, created)`,
		`CREATE TABLE IF NOT EXISTS notifications (
			id        TEXT PRIMARY KEY NOT NULL,
			user      TEXT NOT NULL,
			workspace TEXT NOT NULL,
			kind      TEXT NOT NULL,
			actor     TEXT NOT NULL DEFAULT '',
			base      TEXT NOT NULL DEFAULT '',
			row       TEXT NOT NULL DEFAULT '',
			comment   TEXT NOT NULL DEFAULT '',
			item      TEXT NOT NULL DEFAULT '',
			title     TEXT NOT NULL DEFAULT '',
			excerpt   TEXT NOT NULL DEFAULT '',
			read      TEXT NOT NULL DEFAULT '',
			created   TEXT NOT NULL
		)`,
		// The inbox of one person in one workspace, newest first.
		`CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications (user, workspace, created)`,
		// The unread count on the rail: only unread rows are in it.
		`CREATE INDEX IF NOT EXISTS idx_notifications_unread ON notifications (user, workspace) WHERE read = ''`,
		// Purging a base or its purged rows takes their notifications along.
		`CREATE INDEX IF NOT EXISTS idx_notifications_base ON notifications (base, row) WHERE base != ''`,
	} {
		if _, err := app.DB().NewQuery(stmt).Execute(); err != nil {
			return fmt.Errorf("create the comment and notification tables: %w", err)
		}
	}
	return nil
}
