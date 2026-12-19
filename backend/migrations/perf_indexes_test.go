// @file perf_indexes_test.go
// @description Migration 033a: idx_items_trash is gone, the trash roots index still serves the trash listing, and task_tags is created and backfilled from the tag strings of existing tasks.
package migrations_test

import (
	"sort"
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/testutil"
	"drift/migrations"
)

func TestPerfIndexesMigration(t *testing.T) {
	app := testutil.NewApp(t)
	owner := testutil.CreateUser(t, app, "owner@example.com")
	ws := testutil.CreateWorkspace(t, app, owner, "Team")
	list := testutil.CreateItem(t, app, ws, "", "Chores.dtasks", "tasks")
	insert := func(id, tag string) {
		t.Helper()
		if _, err := app.DB().NewQuery(`INSERT INTO tasks (id, workspace, list, title, tag, created, updated) VALUES ({:id}, {:ws}, {:list}, {:id}, {:tag}, '', '')`).
			Bind(dbx.Params{"id": id, "ws": ws.Id, "list": list.Id, "tag": tag}).Execute(); err != nil {
			t.Fatal(err)
		}
	}
	// Tasks written before the migration (raw SQL: no hook indexes them).
	if _, err := app.DB().NewQuery("DROP TABLE task_tags").Execute(); err != nil {
		t.Fatal(err)
	}
	insert("taskaaaaaaaaaa1", "tax, home")
	insert("taskaaaaaaaaaa2", " home ,, home,work ")
	insert("taskaaaaaaaaaa3", "")

	for i := 0; i < 2; i++ { // idempotent: the second run neither fails nor doubles the rows
		if err := migrations.RunPerfIndexes(app); err != nil {
			t.Fatal(err)
		}
	}

	var sqls string
	if err := app.DB().NewQuery("SELECT group_concat(name, ' ') FROM sqlite_master WHERE type = 'index' AND tbl_name = 'items'").Row(&sqls); err != nil {
		t.Fatal(err)
	}
	if strings.Contains(sqls+" ", "idx_items_trash ") {
		t.Errorf("idx_items_trash still exists: %s", sqls)
	}
	if !strings.Contains(sqls, "idx_items_trash_roots") {
		t.Errorf("idx_items_trash_roots is missing: %s", sqls)
	}
	plan := testutil.ExplainPlan(t, app, `SELECT id FROM items WHERE workspace={:ws} AND deleted != '' AND deletedRoot = id ORDER BY deleted DESC, id DESC LIMIT 50`, dbx.Params{"ws": ws.Id})
	if !strings.Contains(plan, "idx_items_trash_roots") || strings.Contains(plan, "TEMP B-TREE") {
		t.Errorf("the trash listing does not read idx_items_trash_roots in order:\n%s", plan)
	}

	var rows []struct {
		Task string `db:"task"`
		Tag  string `db:"tag"`
	}
	if err := app.DB().NewQuery("SELECT task, tag FROM task_tags").All(&rows); err != nil {
		t.Fatal(err)
	}
	var got []string
	for _, r := range rows {
		got = append(got, r.Task+":"+r.Tag)
	}
	sort.Strings(got)
	want := "taskaaaaaaaaaa1:home taskaaaaaaaaaa1:tax taskaaaaaaaaaa2:home taskaaaaaaaaaa2:work"
	if strings.Join(got, " ") != want {
		t.Errorf("task_tags = %v, want %s", got, want)
	}

	plan = testutil.ExplainPlan(t, app, `SELECT task FROM task_tags WHERE workspace={:ws} AND tag IN ('tax')`, dbx.Params{"ws": ws.Id})
	if !strings.Contains(plan, "idx_task_tags_tag") {
		t.Errorf("a tag lookup does not use idx_task_tags_tag:\n%s", plan)
	}
}
