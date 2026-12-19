// @file tags.go
// @description The tag index: keeps `item_tags` equal to the tags of each item, and prepares smart-folder documents (validation and the rule sentence).
// Used by: the create and update hooks, copy, the seeders (SyncItemTags).
//
// `item_tags` (workspace, item, tag) is server-only. Smart folders ask "which items carry this tag" through it because
// json_each over `items.tags` cannot use an index at 1M items. Trash, restore and move do not touch it: readers join
// `items` and filter on `deleted = ”`, and an item's path is not part of the index. Rows go with their item.
package items

import (
	"encoding/json"
	"slices"
	"strings"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/smart"
)

const maxTagRunes = 200

// tagsOf reads the tag names of a JSON tags column: strings only, trimmed, without duplicates.
func tagsOf(raw string) []string {
	raw = strings.TrimSpace(raw)
	if raw == "" || raw == "null" {
		return nil
	}
	var all []any
	if json.Unmarshal([]byte(raw), &all) != nil {
		return nil
	}
	var out []string
	for _, v := range all {
		s, ok := v.(string)
		s = strings.TrimSpace(s)
		if !ok || s == "" || len([]rune(s)) > maxTagRunes || slices.Contains(out, s) {
			continue
		}
		out = append(out, s)
	}
	return out
}

// SyncItemTags makes the item's item_tags rows match the JSON tags column. Run it inside the transaction of the write.
func SyncItemTags(tx core.App, id, workspace, tagsJSON string) error {
	want := tagsOf(tagsJSON)
	var have []string
	if err := tx.DB().NewQuery(`SELECT tag FROM item_tags WHERE item = {:item}`).Bind(dbx.Params{"item": id}).Column(&have); err != nil {
		return err
	}
	for _, tag := range have {
		if slices.Contains(want, tag) {
			continue
		}
		if _, err := tx.DB().NewQuery(`DELETE FROM item_tags WHERE item = {:item} AND tag = {:tag}`).
			Bind(dbx.Params{"item": id, "tag": tag}).Execute(); err != nil {
			return err
		}
	}
	for _, tag := range want {
		if slices.Contains(have, tag) {
			continue
		}
		if _, err := tx.DB().NewQuery(`INSERT INTO item_tags (id, workspace, item, tag) VALUES ({:id}, {:workspace}, {:item}, {:tag})`).
			Bind(dbx.Params{"id": newIDString(), "workspace": workspace, "item": id, "tag": tag}).Execute(); err != nil {
			return err
		}
	}
	return nil
}

// syncCopiedTags indexes the tags of freshly copied rows (copies are inserted with SQL, so no hook ran for them).
func syncCopiedTags(tx core.App, workspace string, ids []string) error {
	for _, id := range ids {
		var tags string
		if err := tx.DB().NewQuery(`SELECT COALESCE(tags, '') FROM items WHERE id = {:id}`).Bind(dbx.Params{"id": id}).Row(&tags); err != nil {
			return err
		}
		if err := SyncItemTags(tx, id, workspace, tags); err != nil {
			return err
		}
	}
	return nil
}

// prepareSmart validates the rule document of a smart folder and writes its rule sentence as the excerpt.
// A bad document is a 400 and nothing is saved.
func prepareSmart(tx core.App, rec *core.Record) error {
	doc, err := smart.ParseString(docString(rec))
	if err != nil {
		return errInvalid("%v", err)
	}
	workspace := rec.GetString("workspace")
	names := smart.Names{
		Folder: func(id string) string {
			var name string
			// Folders, and the bases a records smart folder names (shown without their extension).
			err := tx.DB().NewQuery(`SELECT name FROM items WHERE id = {:id} AND workspace = {:ws} AND type IN ('folder', 'base') AND deleted = ''`).
				Bind(dbx.Params{"id": id, "ws": workspace}).Row(&name)
			if err != nil {
				return ""
			}
			return strings.TrimSuffix(name, ".dbase")
		},
		User: func(id string) string {
			var name string
			if err := tx.DB().NewQuery(`SELECT name FROM users WHERE id = {:id}`).Bind(dbx.Params{"id": id}).Row(&name); err != nil {
				return ""
			}
			return name
		},
	}
	rec.Set("excerpt", smart.Sentence(doc, names))
	return nil
}
