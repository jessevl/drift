// @file task_times_test.go
// @description Migration 031b: tasks gain dueTime and durationMinutes once when the migration runs twice, and existing rows read as untimed.
package migrations_test

import (
	"testing"

	"drift/internal/testutil"
	"drift/migrations"
)

func TestTaskTimesMigration(t *testing.T) {
	app := testutil.NewApp(t)
	tasks, err := app.FindCollectionByNameOrId("tasks")
	if err != nil {
		t.Fatal(err)
	}
	tasks.Fields.RemoveByName("dueTime")
	tasks.Fields.RemoveByName("durationMinutes")
	if err := app.Save(tasks); err != nil {
		t.Fatal(err)
	}
	if _, err := app.DB().NewQuery(`INSERT INTO tasks (id, workspace, list, title, created, updated) VALUES ('taskaaaaaaaaaaa', 'w', 'l', 'Old', '2026-10-01 10:00:00.000Z', '2026-10-01 10:00:00.000Z')`).Execute(); err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 2; i++ {
		if err := migrations.RunTaskTimes(app); err != nil {
			t.Fatal(err)
		}
	}
	tasks, _ = app.FindCollectionByNameOrId("tasks")
	if tasks.Fields.GetByName("dueTime") == nil || tasks.Fields.GetByName("durationMinutes") == nil {
		t.Fatal("fields missing after the migration")
	}
	var time, length string
	if err := app.DB().NewQuery("SELECT COALESCE(dueTime, 'none'), durationMinutes FROM tasks WHERE id = 'taskaaaaaaaaaaa'").Row(&time, &length); err != nil {
		t.Fatal(err)
	}
	if time != "none" && time != "null" || length != "0" {
		t.Errorf("an old row reads %q, %q; want untimed and no length", time, length)
	}
}
