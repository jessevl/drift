// @file byid.go
// @description Results for items found another way (search by meaning or by picture, internal/compass): the same row shape as a name or content hit, with folder names and thumbnails, for items of the workspace that are neither trashed nor hidden, in the order asked.
// Used by: internal/compass (GET /api/compass/search).
package search

import (
	"fmt"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

// ItemsByID loads the results for ids in the workspace, in the order of ids; trashed, hidden and unknown ids are left out.
func ItemsByID(app core.App, workspace string, ids []string) ([]ItemResult, error) {
	if len(ids) == 0 {
		return []ItemResult{}, nil
	}
	args := make([]any, len(ids))
	for i, id := range ids {
		args[i] = id
	}
	var rows []ItemResult
	err := app.DB().Select(resultColumns).From("items i").
		Where(dbx.And(dbx.In("i.id", args...), dbx.HashExp{"i.workspace": workspace, "i.deleted": "", "i.hidden": 0})).All(&rows)
	if err != nil {
		return nil, fmt.Errorf("load results: %w", err)
	}
	at := make(map[string]int, len(ids))
	for i, id := range ids {
		at[id] = i
	}
	out := make([]ItemResult, len(ids))
	found := make([]bool, len(ids))
	for _, r := range rows {
		out[at[r.ID]], found[at[r.ID]] = r, true
	}
	kept := out[:0]
	for i := range out {
		if found[i] {
			kept = append(kept, out[i])
		}
	}
	if err := addFolderNames(app, kept); err != nil {
		return nil, err
	}
	return kept, nil
}
