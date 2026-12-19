// @file state.go
// @description The signed-in user's own state per item: star, last opened, and the Recent and Starred listings.
// Used by: internal/server (through RegisterRoutes). Contracts are documented in docs/api/home.md.
//
// State lives in `user_item_state`, never on `items`, so starring or opening an item raises no realtime event for other
// people. Listings return the same row shape as folder listings (no document), in the order the list calls for.
// A page inside a page folder is shown as the folder (the drive never shows subpages), and trashed or hidden items
// never appear.
package items

import (
	"net/http"
	"strconv"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/workspaces"
)

// Listing limits of the /api/me endpoints.
const (
	defaultMeLimit = 20
	maxMeLimit     = 100
)

type stateBody struct {
	Starred *bool `json:"starred"`
	// Offline marks a file or folder to be kept on the user's devices. Only files and folders can be marked:
	// native items are synced anyway.
	Offline *bool `json:"offline"`
	// Opened records that the user just opened the item (lastOpened = now).
	Opened bool `json:"opened"`
}

// StateRow is the user's state for one item.
type StateRow struct {
	Item       string `json:"item"`
	Starred    bool   `json:"starred"`
	Offline    bool   `json:"offline"`
	LastOpened string `json:"lastOpened"`
}

func setItemState(e *core.RequestEvent) error {
	r, err := memberOfItem(e, e.Request.PathValue("id"))
	if err != nil {
		return err
	}
	if !r.live() {
		return errNotFound("Item not found")
	}
	var body stateBody
	if err := e.BindBody(&body); err != nil {
		return errInvalid("Invalid request body")
	}
	if body.Starred == nil && body.Offline == nil && !body.Opened {
		return errInvalid("Nothing to change")
	}
	if body.Offline != nil && *body.Offline && (r.isNative() || r.isPageFolder()) {
		return errInvalid("Only files and folders can be made available offline")
	}

	stamp := dbTime(now())
	params := dbx.Params{"id": newID(), "now": stamp, "user": e.Auth.Id, "item": r.ID, "starred": 0, "offline": 0, "opened": ""}
	set := "updated = {:now}"
	if body.Starred != nil {
		params["starred"] = boolInt(*body.Starred)
		set += ", starred = excluded.starred"
	}
	if body.Offline != nil {
		params["offline"] = boolInt(*body.Offline)
		set += ", offline = excluded.offline"
	}
	if body.Opened {
		params["opened"] = stamp
		set += ", lastOpened = excluded.lastOpened"
	}
	_, err = e.App.DB().NewQuery(`INSERT INTO user_item_state (id, created, updated, user, item, starred, offline, lastOpened)
		VALUES ({:id}, {:now}, {:now}, {:user}, {:item}, {:starred}, {:offline}, {:opened})
		ON CONFLICT (user, item) DO UPDATE SET ` + set).Bind(params).Execute()
	if err != nil {
		return err
	}
	if body.Starred != nil {
		MediaChanged(r.Workspace) // favourites feed the Photos summary
	}

	var out StateRow
	err = e.App.DB().NewQuery(`SELECT item, starred, offline, COALESCE(lastOpened, '') AS lastOpened FROM user_item_state WHERE user = {:user} AND item = {:item}`).
		Bind(dbx.Params{"user": e.Auth.Id, "item": r.ID}).One(&out)
	if err != nil {
		return err
	}
	return e.JSON(http.StatusOK, out)
}

func boolInt(b bool) int {
	if b {
		return 1
	}
	return 0
}

// StateItem is a listed item with the user's last-opened time.
type StateItem struct {
	ListItem
	LastOpened string `json:"lastOpened"`
	// Location is the folder path the item lives in ("" for the workspace root).
	Location string `json:"location"`
}

// meQuery reads the workspace and limit every /api/me listing takes, and checks membership.
func meQuery(e *core.RequestEvent) (workspace string, limit int, err error) {
	q := e.Request.URL.Query()
	workspace = q.Get("workspace")
	if _, err = workspaces.RequireMember(e, workspace, workspaces.RoleMember); err != nil {
		return "", 0, err
	}
	limit = defaultMeLimit
	if s := q.Get("limit"); s != "" {
		n, convErr := strconv.Atoi(s)
		if convErr != nil || n < 1 {
			return "", 0, errInvalid("Invalid limit")
		}
		limit = min(n, maxMeLimit)
	}
	return workspace, limit, nil
}

// stateListing runs a query that selects (shown, lastOpened) in display order and returns the items in that order.
// The query must produce the id to show (see shownID) and bind {:user}, {:ws} and {:limit}.
func stateListing(e *core.RequestEvent, query string, limit int, workspace string) error {
	var rows []struct {
		Shown      string `db:"shown"`
		LastOpened string `db:"lastOpened"`
	}
	// Twice the limit: substituting page folders for their pages can merge rows.
	err := e.App.DB().NewQuery(query).Bind(dbx.Params{"user": e.Auth.Id, "ws": workspace, "limit": limit * 2}).All(&rows)
	if err != nil {
		return err
	}
	ids := make([]string, 0, len(rows))
	opened := make(map[string]string, len(rows))
	for _, row := range rows {
		if _, dup := opened[row.Shown]; dup {
			continue
		}
		opened[row.Shown] = row.LastOpened
		ids = append(ids, row.Shown)
		if len(ids) == limit {
			break
		}
	}
	list, err := listItemsByID(e.App.DB(), ids)
	if err != nil {
		return err
	}
	paths := make([]string, len(list))
	for i, it := range list {
		paths[i] = it.Path
	}
	names, err := folderNames(e.App.DB(), paths)
	if err != nil {
		return err
	}
	out := make([]StateItem, len(list))
	for i, it := range list {
		out[i] = StateItem{ListItem: it, LastOpened: opened[it.ID], Location: locationOf(it.Path, names)}
	}
	return e.JSON(http.StatusOK, map[string]any{"items": out})
}

// shownID is the SQL expression for the item a listing shows: the page folder for a page inside one.
const shownID = "CASE WHEN p.id IS NOT NULL AND p.`index` != '' THEN p.id ELSE i.id END"

const stateJoin = ` FROM user_item_state s
	JOIN items i ON i.id = s.item
	LEFT JOIN items p ON p.id = i.parent`

const stateWhere = ` WHERE s.user = {:user} AND i.workspace = {:ws} AND i.deleted = '' AND i.hidden = 0`

// shownIDs maps item ids to the ids a listing shows for them (a page inside a page folder shows as the folder).
func shownIDs(db dbx.Builder, ids []string) (map[string]string, error) {
	out := make(map[string]string, len(ids))
	if len(ids) == 0 {
		return out, nil
	}
	in, params := inClause("i.id", ids)
	var rows []struct {
		ID    string `db:"id"`
		Shown string `db:"shown"`
	}
	err := db.NewQuery("SELECT i.id AS id, " + shownID + " AS shown FROM items i LEFT JOIN items p ON p.id = i.parent WHERE " + in).Bind(params).All(&rows)
	if err != nil {
		return nil, err
	}
	for _, r := range rows {
		out[r.ID] = r.Shown
	}
	return out, nil
}

func recentItems(e *core.RequestEvent) error {
	ws, limit, err := meQuery(e)
	if err != nil {
		return err
	}
	return stateListing(e, `SELECT `+shownID+` AS shown, COALESCE(s.lastOpened, '') AS lastOpened`+stateJoin+stateWhere+
		` AND s.lastOpened != '' ORDER BY s.lastOpened DESC LIMIT {:limit}`, limit, ws)
}

func starredItems(e *core.RequestEvent) error {
	ws, limit, err := meQuery(e)
	if err != nil {
		return err
	}
	return stateListing(e, `SELECT `+shownID+` AS shown, COALESCE(s.lastOpened, '') AS lastOpened`+stateJoin+stateWhere+
		` AND s.starred = 1 ORDER BY s.updated DESC, s.rowid DESC LIMIT {:limit}`, limit, ws)
}
