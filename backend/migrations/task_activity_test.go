// @file task_activity_test.go
// @description Migrations 016 and 068a: the activity action select gains the task actions (068a: task_priority) and the item index gains `id`, also when a migration runs twice.
package migrations_test

import (
	"slices"
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/testutil"
	"drift/migrations"
)

func TestTaskActivityMigration(t *testing.T) {
	app := testutil.NewApp(t)
	for i := 0; i < 2; i++ {
		if err := migrations.RunTaskActivity(app); err != nil {
			t.Fatal(err)
		}
	}
	c, err := app.FindCollectionByNameOrId("activity")
	if err != nil {
		t.Fatal(err)
	}
	action, ok := c.Fields.GetByName("action").(*core.SelectField)
	if !ok {
		t.Fatal("activity.action is not a select")
	}
	for _, want := range []string{"task_created", "task_completed", "task_reopened", "task_moved", "task_due", "task_assigned", "task_deleted"} {
		if !slices.Contains(action.Values, want) {
			t.Errorf("action %s is missing", want)
		}
	}
	n := 0
	for _, idx := range c.Indexes {
		if strings.Contains(idx, "idx_activity_item") {
			n++
			if !strings.Contains(idx, ", id)") {
				t.Errorf("index has no id column: %s", idx)
			}
		}
	}
	if n != 1 {
		t.Errorf("%d idx_activity_item indexes, want 1", n)
	}
}

func TestTaskPriorityActivityMigration(t *testing.T) {
	app := testutil.NewApp(t)
	for i := 0; i < 2; i++ {
		if err := migrations.RunTaskPriorityActivity(app); err != nil {
			t.Fatal(err)
		}
	}
	c, err := app.FindCollectionByNameOrId("activity")
	if err != nil {
		t.Fatal(err)
	}
	action, ok := c.Fields.GetByName("action").(*core.SelectField)
	if !ok {
		t.Fatal("activity.action is not a select")
	}
	if n := len(slices.DeleteFunc(slices.Clone(action.Values), func(v string) bool { return v != "task_priority" })); n != 1 {
		t.Errorf("task_priority is in the select %d times, want 1", n)
	}
}
