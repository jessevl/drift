// @file listing_counts.go
// @description Per-type counts of a folder's listing (the numbers on the tab pills) and the trash listing.
// Used by: GET /api/folders/{id}/counts and GET /api/trash (listing_routes.go).
//
// Counts follow the listing's rule: a page folder counts as a page (it is listed as `Budget.dpages`), never as a
// folder, and its subpages are not counted because they are not in the folder. A tab pill never counts its own
// selection, so `types` is ignored here and the other filters apply.
package items

import (
	"encoding/base64"
	"encoding/json"
	"strconv"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

// Counts maps a listed type (folder, page, tasks, whiteboard, sheet, file) and "all" to a number of children.
type Counts map[string]int

// CountChildren counts the live, visible children of a folder that pass the filters, by listed type.
func CountChildren(app core.App, p ListParams) (Counts, error) {
	p.Types = nil
	where, params := whereOf(p)
	var rows []struct {
		Type string `db:"t"`
		N    int    `db:"n"`
	}
	err := app.DB().NewQuery("SELECT CASE WHEN type = 'folder' AND `index` != '' THEN 'page' ELSE type END AS t, COUNT(*) AS n FROM items WHERE " +
		where + " GROUP BY t").Bind(params).All(&rows)
	if err != nil {
		return nil, err
	}
	counts := Counts{"all": 0}
	for _, r := range rows {
		counts[r.Type] += r.N
		counts["all"] += r.N
	}
	return counts, nil
}

// TrashItem is a trash root as the Trash view lists it.
type TrashItem struct {
	ListItem
	Deleted string `db:"deleted" json:"deleted"`
	// Location is the folder path the item was deleted from ("" for the workspace root), names joined with " / ".
	Location string `db:"-" json:"location"`
	// LocationID is the folder it will return to, "" for the root.
	LocationID string `db:"-" json:"locationId"`
	// DeletedBy is the user who last changed the item (the one who deleted it) and DeletedByName their name.
	DeletedBy     string `db:"-" json:"deletedBy"`
	DeletedByName string `db:"-" json:"deletedByName"`
}

// TrashPage is one page of the trash listing.
type TrashPage struct {
	Items      []TrashItem `json:"items"`
	NextCursor *string     `json:"nextCursor"`
}

// ListTrash returns the roots of a workspace's trash: the items the user deleted themselves, not what went with a
// parent. A trashed page folder is one page row; its pages are in it. dir is "desc" (newest delete first, the default)
// or "asc" (deleted longest ago first, so what expires soonest leads and a client needs only the first page). Both
// directions walk idx_items_trash_roots without a sort pass.
func ListTrash(app core.App, workspace, cursor, limit, dir string) (*TrashPage, error) {
	if dir != "" && dir != "asc" && dir != "desc" {
		return nil, errInvalid("dir must be asc or desc")
	}
	op, order := "<", "DESC"
	if dir == "asc" {
		op, order = ">", "ASC"
	}
	n := DefaultListLimit
	if limit != "" {
		v, err := strconv.Atoi(limit)
		if err != nil || v < 1 {
			return nil, errInvalid("limit must be a positive number")
		}
		n = min(v, MaxListLimit)
	}
	// Hidden roots are copies that are still being staged (copystage.go).
	where := "workspace = {:ws} AND deleted != '' AND deletedRoot = id AND hidden = 0"
	params := dbx.Params{"ws": workspace, "limit": n + 1}
	if cursor != "" {
		raw, err := base64.RawURLEncoding.DecodeString(cursor)
		var c cursorData
		if err != nil || json.Unmarshal(raw, &c) != nil || c.ID == "" || c.Key == "" {
			return nil, errInvalid("Invalid cursor")
		}
		where += " AND (deleted, id) " + op + " ({:key}, {:after})"
		params["key"], params["after"] = c.Key, c.ID
	}
	var rows []TrashItem
	err := app.DB().NewQuery("SELECT " + listColumns + ", deleted FROM items WHERE " + where +
		" ORDER BY deleted " + order + ", id " + order + " LIMIT {:limit}").Bind(params).All(&rows)
	if err != nil {
		return nil, err
	}
	if err := describeTrash(app.DB(), rows[:min(len(rows), n)]); err != nil {
		return nil, err
	}
	page := &TrashPage{Items: rows}
	if len(rows) > n {
		page.Items = rows[:n]
		last := page.Items[n-1]
		raw, _ := json.Marshal(cursorData{Key: last.Deleted, ID: last.ID})
		next := base64.RawURLEncoding.EncodeToString(raw)
		page.NextCursor = &next
	}
	if page.Items == nil {
		page.Items = []TrashItem{}
	}
	return page, nil
}

// describeTrash adds where each root came from and who deleted it, with one query for the folder names and one for the people.
func describeTrash(db dbx.Builder, rows []TrashItem) error {
	paths := make([]string, len(rows))
	people := map[string]bool{}
	for i, r := range rows {
		paths[i] = r.Path
		if r.UpdatedBy != "" {
			people[r.UpdatedBy] = true
		}
	}
	names, err := folderNames(db, paths)
	if err != nil {
		return err
	}
	userNames := map[string]string{}
	if len(people) > 0 {
		ids := make([]string, 0, len(people))
		for id := range people {
			ids = append(ids, id)
		}
		in, params := inClause("id", ids)
		var users []struct {
			ID   string `db:"id"`
			Name string `db:"name"`
		}
		if err := db.NewQuery("SELECT id, name FROM users WHERE " + in).Bind(params).All(&users); err != nil {
			return err
		}
		for _, u := range users {
			userNames[u.ID] = u.Name
		}
	}
	for i := range rows {
		rows[i].Location = locationOf(rows[i].Path, names)
		rows[i].LocationID = rows[i].Parent
		rows[i].DeletedBy = rows[i].UpdatedBy
		rows[i].DeletedByName = userNames[rows[i].UpdatedBy]
	}
	return nil
}
