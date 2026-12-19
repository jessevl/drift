// @file tasktags_test.go
// @description Tests that task_tags follows the tag string of a task through create, update, delete, copy and the purge of its list.
package items

import (
	"reflect"
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/types"
)

func TestTaskTagsOfSplitsAndTrims(t *testing.T) {
	got := TaskTagsOf(" tax, home ,, tax,my tag ")
	if want := []string{"tax", "home", "my tag"}; !reflect.DeepEqual(got, want) {
		t.Errorf("TaskTagsOf = %v, want %v", got, want)
	}
	if len(TaskTagsOf("")) != 0 || len(TaskTagsOf(" , ")) != 0 {
		t.Error("an empty tag string has no tags")
	}
}

func TestTaskTagsFollowTheTask(t *testing.T) {
	w := newWorld(t)
	list := w.add("", "Chores.dtasks", types.TypeTasks)
	tagsOf := func(task string) []string {
		t.Helper()
		var tags []string
		if err := w.app.DB().NewQuery("SELECT tag FROM task_tags WHERE task = {:t} ORDER BY tag").Bind(dbx.Params{"t": task}).Column(&tags); err != nil {
			t.Fatal(err)
		}
		return tags
	}
	task := core.NewRecord(mustCollection(t, w, "tasks"))
	task.Set("workspace", w.ws.Id)
	task.Set("list", list.Id)
	task.Set("title", "Pay")
	task.Set("tag", "tax, home")
	if err := w.app.Save(task); err != nil {
		t.Fatal(err)
	}
	if got := tagsOf(task.Id); !reflect.DeepEqual(got, []string{"home", "tax"}) {
		t.Errorf("after create: %v", got)
	}

	task.Set("tag", "home, work")
	if err := w.app.Save(task); err != nil {
		t.Fatal(err)
	}
	if got := tagsOf(task.Id); !reflect.DeepEqual(got, []string{"home", "work"}) {
		t.Errorf("after update: %v", got)
	}

	copies, err := Copy(w.app, w.ws.Id, []string{list.Id}, "")
	if err != nil || len(copies) != 1 {
		t.Fatalf("copy: %v %v", copies, err)
	}
	var copied string
	if err := w.app.DB().NewQuery("SELECT id FROM tasks WHERE list = {:l}").Bind(dbx.Params{"l": copies[0]}).Row(&copied); err != nil {
		t.Fatal(err)
	}
	if got := tagsOf(copied); !reflect.DeepEqual(got, []string{"home", "work"}) {
		t.Errorf("the copy of the task: %v", got)
	}

	if err := w.app.Delete(task); err != nil {
		t.Fatal(err)
	}
	if got := tagsOf(task.Id); len(got) != 0 {
		t.Errorf("after delete: %v", got)
	}

	if _, err := SoftDelete(w.app, copies[0]); err != nil {
		t.Fatal(err)
	}
	if err := PurgeRoot(w.app, copies[0]); err != nil {
		t.Fatal(err)
	}
	if got := tagsOf(copied); len(got) != 0 {
		t.Errorf("after the purge of the list: %v", got)
	}
}
