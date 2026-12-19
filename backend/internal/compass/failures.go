// @file failures.go
// @description Inputs Compass could not handle, kept in `ai_failures` per item and task (People's faces, the image and the text embeddings). A rejected input (400, 413, 422) fails for good at once; any other failure of one item (a model error, an answer that could not be read, a storage or database error) is tried again on later runs, at most MaxFailures times at the same stamp and model. Either way the run moves on to the next item, so one bad photo or page never stalls a workspace, and an item that failed for good is not sent again until it changes or the model does.
// Used by: embed.go (pictures, text), internal/faces (the scan), internal/items (the purge drops the rows).
package compass

import (
	"fmt"
	"strconv"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

// MaxFailures is how often an item may fail at the same stamp and model before the background runs leave it alone.
const MaxFailures = 3

// The tasks failures are kept for (the embedding tasks are named after their space).
const (
	TaskFaces = "faces"
	TaskImage = SpaceImage
	TaskText  = SpaceText
)

// RecordFailure counts a failure of one item's task at stamp (its version, or `updated` for text) with model. A
// rejection counts as final; a failure at another stamp or model starts the count again.
func RecordFailure(app core.App, workspace, item, task, stamp, model string, cause error) error {
	n := 1
	if Rejected(cause) {
		n = MaxFailures
	}
	msg := ""
	if cause != nil {
		msg = cause.Error()
		if len(msg) > 300 {
			msg = msg[:300]
		}
	}
	_, err := app.DB().NewQuery(`INSERT INTO ai_failures (item, task, workspace, stamp, model, attempts, error, updated)
		VALUES ({:item}, {:task}, {:ws}, {:stamp}, {:model}, {:n}, {:err}, {:now})
		ON CONFLICT(item, task) DO UPDATE SET workspace = excluded.workspace,
			attempts = CASE WHEN ai_failures.stamp = excluded.stamp AND ai_failures.model = excluded.model
				THEN MIN(ai_failures.attempts + excluded.attempts, {:max}) ELSE excluded.attempts END,
			stamp = excluded.stamp, model = excluded.model, error = excluded.error, updated = excluded.updated`).
		Bind(dbx.Params{"item": item, "task": task, "ws": workspace, "stamp": stamp, "model": model, "n": n, "err": msg, "max": MaxFailures,
			"now": time.Now().UTC().Format("2006-01-02 15:04:05.000Z")}).Execute()
	if err != nil {
		return fmt.Errorf("record the %s failure of %s: %w", task, item, err)
	}
	return nil
}

// ClearFailure forgets an item's failures of a task once it succeeded.
func ClearFailure(app core.App, item, task string) error {
	_, err := app.DB().NewQuery(`DELETE FROM ai_failures WHERE item = {:item} AND task = {:task}`).
		Bind(dbx.Params{"item": item, "task": task}).Execute()
	return err
}

// FailedFor is an SQL condition on `items` that holds when the item failed task for good at stamp and model (SQL
// expressions, such as `items.currentVersion` and `{:model}`). task is one of the constants above, never user input.
func FailedFor(task, stamp, model string) string {
	return `EXISTS (SELECT 1 FROM ai_failures x WHERE x.item = items.id AND x.task = '` + task + `' AND x.stamp = ` + stamp +
		` AND x.model = ` + model + ` AND x.attempts >= ` + strconv.Itoa(MaxFailures) + `)`
}
