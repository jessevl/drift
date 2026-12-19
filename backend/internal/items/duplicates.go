// @file duplicates.go
// @description The duplicate finder: files that share one content hash, grouped, largest first, and the "keep one" action.
// Used by: GET /api/duplicates, POST /api/duplicates/keep (routes.go) and the Duplicates view.
//
// Blobs are content-addressed, so two files with the same bytes point at the same blob row. Only blobs with more than one
// reference can be duplicated (`refCount > 1`, the partial index idx_blobs_shared); the references are then checked
// against the live files whose current version is the blob, because old versions and page images count too.
package items

import (
	"encoding/base64"
	"encoding/json"
	"strconv"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

// DuplicateGroup is a set of live files with identical content.
type DuplicateGroup struct {
	Blob   string  `json:"blob"`
	SHA256 string  `json:"sha256"`
	Size   float64 `json:"size"`
	Count  int     `json:"count"`
	// Suggested is the copy to keep: a favourite or one in albums, else the earliest upload.
	Suggested string     `json:"suggested"`
	Items     []ListItem `json:"items"`
}

// DuplicatePage is one page of groups.
type DuplicatePage struct {
	Groups     []DuplicateGroup `json:"groups"`
	NextCursor *string          `json:"nextCursor"`
}

// Limits of the duplicate finder.
const (
	defaultDuplicateGroups = 25
	groupPreviewItems      = 6
	maxGroupItems          = 1000
)

// ListDuplicates returns groups of identical files, biggest files first (they free the most space). With `blob` it
// returns that one group with all its items (up to 1,000).
func ListDuplicates(app core.App, workspace, blob, cursor, limit string) (*DuplicatePage, error) {
	if blob != "" {
		g, err := duplicateGroup(app, workspace, blob, maxGroupItems)
		if err != nil || g == nil {
			return &DuplicatePage{Groups: []DuplicateGroup{}}, err
		}
		return &DuplicatePage{Groups: []DuplicateGroup{*g}}, nil
	}
	n := defaultDuplicateGroups
	if limit != "" {
		v, err := strconv.Atoi(limit)
		if err != nil || v < 1 {
			return nil, errInvalid("limit must be a positive number")
		}
		n = min(v, 100)
	}
	var after *cursorData
	if cursor != "" {
		raw, err := base64.RawURLEncoding.DecodeString(cursor)
		var c cursorData
		if err != nil || json.Unmarshal(raw, &c) != nil || c.ID == "" {
			return nil, errInvalid("Invalid cursor")
		}
		after = &c
	}

	page := &DuplicatePage{Groups: []DuplicateGroup{}}
	// A shared blob may have no second live file (old versions, page images), so candidates are read in batches until the page is full.
	for batch := 0; batch < 20 && len(page.Groups) < n; batch++ {
		where := "workspace = {:ws} AND refCount > 1"
		params := dbx.Params{"ws": workspace, "limit": n * 2}
		if after != nil {
			size, err := strconv.ParseFloat(after.Key, 64)
			if err != nil {
				return nil, errInvalid("Invalid cursor")
			}
			where += " AND (size, id) < ({:size}, {:after})"
			params["size"], params["after"] = size, after.ID
		}
		var candidates []struct {
			ID   string  `db:"id"`
			Size float64 `db:"size"`
		}
		if err := app.DB().NewQuery("SELECT id, size FROM blobs WHERE " + where + " ORDER BY size DESC, id DESC LIMIT {:limit}").
			Bind(params).All(&candidates); err != nil {
			return nil, err
		}
		for i, c := range candidates {
			after = &cursorData{Key: strconv.FormatFloat(c.Size, 'f', -1, 64), ID: c.ID}
			g, err := duplicateGroup(app, workspace, c.ID, groupPreviewItems)
			if err != nil {
				return nil, err
			}
			if g != nil {
				page.Groups = append(page.Groups, *g)
			}
			if len(page.Groups) == n {
				if i < len(candidates)-1 || len(candidates) == n*2 {
					raw, _ := json.Marshal(after)
					next := base64.RawURLEncoding.EncodeToString(raw)
					page.NextCursor = &next
				}
				return page, nil
			}
		}
		if len(candidates) < n*2 {
			return page, nil // the blobs are used up
		}
	}
	if after != nil {
		raw, _ := json.Marshal(after)
		next := base64.RawURLEncoding.EncodeToString(raw)
		page.NextCursor = &next
	}
	return page, nil
}

// duplicateGroup reads the live files whose current version is the blob; nil when fewer than two.
func duplicateGroup(app core.App, workspace, blob string, limit int) (*DuplicateGroup, error) {
	const from = `FROM file_versions v JOIN items i ON i.id = v.item AND i.currentVersion = v.id
		WHERE v.blob = {:blob} AND i.workspace = {:ws} AND i.type = 'file' AND i.deleted = '' AND i.hidden = 0`
	params := dbx.Params{"blob": blob, "ws": workspace}
	var count struct {
		N int `db:"n"`
	}
	if err := app.DB().NewQuery("SELECT COUNT(*) AS n " + from).Bind(params).One(&count); err != nil {
		return nil, err
	}
	if count.N < 2 {
		return nil, nil
	}
	g := &DuplicateGroup{Blob: blob, Count: count.N}
	var meta struct {
		SHA256 string  `db:"sha256"`
		Size   float64 `db:"size"`
	}
	if err := app.DB().NewQuery("SELECT sha256, size FROM blobs WHERE id = {:blob}").Bind(params).One(&meta); err != nil {
		return nil, err
	}
	g.SHA256, g.Size = meta.SHA256, meta.Size
	params["limit"] = limit
	var ids []string
	if err := app.DB().NewQuery("SELECT i.id " + from + " ORDER BY i.created, i.id LIMIT {:limit}").Bind(params).Column(&ids); err != nil {
		return nil, err
	}
	var suggested []string
	if err := app.DB().NewQuery("SELECT i.id " + from + ` ORDER BY (EXISTS (SELECT 1 FROM user_item_state s WHERE s.item = i.id AND s.starred = 1)
		OR EXISTS (SELECT 1 FROM album_items a WHERE a.item = i.id)) DESC, i.created, i.id LIMIT 1`).Bind(dbx.Params{"blob": blob, "ws": workspace}).Column(&suggested); err != nil {
		return nil, err
	}
	if len(suggested) == 1 {
		g.Suggested = suggested[0]
		if !contains(ids, g.Suggested) && len(ids) > 0 {
			ids[len(ids)-1] = g.Suggested // the preview always shows the suggested copy
		}
	}
	var err error
	g.Items, err = listItemsByIDShaped(app.DB(), ids, ShapeTiles)
	return g, err
}

func idsOfOthers(others []struct {
	ID     string `db:"id"`
	Parent string `db:"parent"`
}) []string {
	ids := make([]string, len(others))
	for i, o := range others {
		ids[i] = o.ID
	}
	return ids
}

// KeepOne moves every other live file with the same content as `keep` to the trash and returns their ids. It is the
// "keep this one" action of the duplicate finder; one request, however large the group.
func KeepOne(app core.App, keep string) (workspace string, trashed []string, parents []string, err error) {
	r, err := loadRow(app.DB(), keep)
	if err != nil {
		return "", nil, nil, err
	}
	if !r.live() || r.Type != "file" {
		return "", nil, nil, errInvalid("Only a live file can be kept")
	}
	var others []struct {
		ID     string `db:"id"`
		Parent string `db:"parent"`
	}
	err = app.DB().NewQuery(`SELECT i.id, i.parent FROM file_versions k
		JOIN items me ON me.id = k.item AND me.currentVersion = k.id
		JOIN file_versions v ON v.blob = k.blob
		JOIN items i ON i.id = v.item AND i.currentVersion = v.id
		WHERE me.id = {:keep} AND i.id != me.id AND i.workspace = me.workspace AND i.type = 'file' AND i.deleted = '' AND i.hidden = 0
		LIMIT {:max}`).Bind(dbx.Params{"keep": keep, "max": maxGroupItems}).All(&others)
	if err != nil {
		return "", nil, nil, err
	}
	if err := moveMemberships(app, keep, idsOfOthers(others)); err != nil {
		return "", nil, nil, err
	}
	for _, o := range others {
		if _, err := SoftDelete(app, o.ID); err != nil {
			return "", nil, nil, err
		}
		trashed = append(trashed, o.ID)
		parents = append(parents, o.Parent)
	}
	return r.Workspace, trashed, parents, nil
}
