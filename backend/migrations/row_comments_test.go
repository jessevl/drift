// @file row_comments_test.go
// @description Migration 044f: the comment and notification tables exist after the migration runs twice, and the thread, the comment counts, the inbox, the unread count and the purges seek their indexes.
package migrations_test

import (
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/testutil"
	"drift/migrations"
)

func TestRowCommentsMigration(t *testing.T) {
	app := testutil.NewApp(t)
	for i := 0; i < 2; i++ {
		if err := migrations.RunRowComments(app); err != nil {
			t.Fatal(err)
		}
	}
	exec := func(q string) {
		t.Helper()
		if _, err := app.DB().NewQuery(q).Execute(); err != nil {
			t.Fatal(err)
		}
	}
	exec(`INSERT INTO base_row_comments (id, workspace, base, row, author, body, created, updated) VALUES ('c1', 'w1', 'b1', 'r1', 'u1', 'Hi', '2026-01-01', '2026-01-01')`)
	exec(`INSERT INTO notifications (id, user, workspace, kind, base, row, created) VALUES ('n1', 'u2', 'w1', 'mention', 'b1', 'r1', '2026-01-01')`)

	plans := map[string]string{
		"SELECT id FROM base_row_comments WHERE base = {:b} AND row = {:r} ORDER BY created":                 "idx_base_row_comments_row",
		"SELECT row, COUNT(*) FROM base_row_comments WHERE base = {:b} AND resolved = '' GROUP BY row":       "idx_base_row_comments_row",
		"SELECT id FROM notifications WHERE user = {:u} AND workspace = {:w} ORDER BY created DESC LIMIT 50": "idx_notifications_user",
		"SELECT COUNT(*) FROM notifications WHERE user = {:u} AND workspace = {:w} AND read = ''":            "idx_notifications_unread",
		"DELETE FROM notifications WHERE base = {:b} AND base != ''":                                         "idx_notifications_base",
	}
	params := dbx.Params{"b": "b1", "r": "r1", "u": "u2", "w": "w1"}
	for q, index := range plans {
		plan := testutil.ExplainPlan(t, app, q, params)
		if !strings.Contains(plan, index) || strings.Contains(plan, "TEMP B-TREE FOR ORDER") {
			t.Errorf("%s\ndoes not seek %s:\n%s", q, index, plan)
		}
	}
}
