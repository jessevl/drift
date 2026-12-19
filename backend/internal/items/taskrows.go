// @file taskrows.go
// @description Tasks made from a base's record: the `{type: "row", id, base}` entries of a task's `linkedItems` are mirrored into `item_links` (source the task, target the row), so a record panel lists its tasks with one index range.
// Used by: registerTaskHooks; read by internal/bases (RowTasks).
//
// Like task tags, the mirror is rewritten after every create and update (a read by the task's id when nothing changed)
// and dropped when the task is deleted. A task is not an item, so `linkedFrom` (which joins items) never lists it as a
// backlink of anything.
package items

import (
	"encoding/json"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

// maxTaskRowLinks bounds how many records one task links to.
const maxTaskRowLinks = 20

// TaskRowTargets returns the row ids a task's linkedItems point at.
func TaskRowTargets(linked string) []string {
	var links []struct {
		Type string `json:"type"`
		ID   string `json:"id"`
	}
	if json.Unmarshal([]byte(linked), &links) != nil {
		return nil
	}
	seen := map[string]bool{}
	var out []string
	for _, l := range links {
		if l.Type == "row" && linkTargetPattern.MatchString(l.ID) && !seen[l.ID] && len(out) < maxTaskRowLinks {
			seen[l.ID] = true
			out = append(out, l.ID)
		}
	}
	return out
}

func registerTaskRowHooks(app core.App) {
	sync := func(e *core.RecordEvent) error {
		if err := e.Next(); err != nil {
			return err
		}
		return syncLinks(e.App, e.Record.Id, e.Record.GetString("workspace"), TaskRowTargets(e.Record.GetString("linkedItems")))
	}
	app.OnRecordAfterCreateSuccess("tasks").BindFunc(sync)
	app.OnRecordAfterUpdateSuccess("tasks").BindFunc(sync)
	app.OnRecordAfterDeleteSuccess("tasks").BindFunc(func(e *core.RecordEvent) error {
		if err := e.Next(); err != nil {
			return err
		}
		_, err := e.App.DB().NewQuery(`DELETE FROM item_links WHERE source = {:task}`).Bind(dbx.Params{"task": e.Record.Id}).Execute()
		return err
	})
}
