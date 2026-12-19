// @file smart_test.go
// @description Tests that the drive seeder tags about 5 % of the items, keeps item_tags equal to the tags column, and seeds three tasks per task list with due dates and assignees.
package seed_test

import (
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/seed"
	"drift/internal/testutil"
)

func TestSeedDriveTagsItemsAndSeedsTasks(t *testing.T) {
	app := newApp(t)
	user := testutil.CreateUser(t, app, "tags@example.com")
	ws := personalWorkspace(t, app, user)
	if _, err := seed.SeedDrive(app, seed.DriveOptions{Workspace: ws, Items: 3000, WideFolder: 400, BigSubtree: 700, Depth: 4, Seed: 7}, nil); err != nil {
		t.Fatal(err)
	}
	scalar := func(sql string) int {
		var n int
		if err := app.DB().NewQuery(sql).Bind(dbx.Params{"ws": ws}).Row(&n); err != nil {
			t.Fatal(err)
		}
		return n
	}
	tagged := scalar("SELECT COUNT(*) FROM items WHERE workspace = {:ws} AND tags LIKE '[%'")
	if tagged < 3000/25 || tagged > 3000/15 {
		t.Errorf("%d tagged items out of 3000, want about 5 %%", tagged)
	}
	// item_tags equals what json_each reads from the tags column.
	want := scalar("SELECT COUNT(*) FROM (SELECT DISTINCT i.id, je.value FROM items i, json_each(i.tags) je WHERE i.workspace = {:ws} AND i.tags LIKE '[%')")
	if got := scalar("SELECT COUNT(*) FROM item_tags WHERE workspace = {:ws}"); got != want || want < tagged {
		t.Errorf("item_tags has %d rows, tags hold %d", got, want)
	}
	if distinct := scalar("SELECT COUNT(DISTINCT tag) FROM item_tags WHERE workspace = {:ws}"); distinct < 3 || distinct > len(seed.SeedTags) {
		t.Errorf("%d distinct tags", distinct)
	}
	lists := scalar("SELECT COUNT(*) FROM items WHERE workspace = {:ws} AND type = 'tasks' AND name LIKE '% list %.dtasks'")
	tasks := scalar("SELECT COUNT(*) FROM tasks WHERE workspace = {:ws} AND title LIKE 'Task % of %'")
	if lists == 0 || tasks != 3*lists {
		t.Errorf("%d task lists and %d tasks", lists, tasks)
	}
	if assigned := scalar("SELECT COUNT(*) FROM tasks WHERE workspace = {:ws} AND title LIKE 'Task % of %' AND assignee != ''"); assigned == 0 || assigned == tasks {
		t.Errorf("%d of %d tasks assigned", assigned, tasks)
	}
	if due := scalar("SELECT COUNT(*) FROM tasks WHERE workspace = {:ws} AND title LIKE 'Task % of %' AND dueDate != ''"); due != tasks {
		t.Errorf("%d of %d tasks have a due date", due, tasks)
	}
}
