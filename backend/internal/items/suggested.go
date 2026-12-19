// @file suggested.go
// @description "Jump back in": the items Home suggests, each with the reason and the time it is suggested for.
// Used by: GET /api/me/suggested.
//
// Five sources, all index-backed (the user's state rows, the activity log, the task due-date index, never a scan of the
// items table): task lists with tasks due today (`due_today`), items others added recently (`added_by`), items others
// edited after the user last opened them (`edited_by`), items the user edited (`you_edited`) and items the user opened
// (`you_opened`). An item shows once, under the first source above that names it; due-today lists come first, then the
// newest. A page inside a page folder is suggested as the folder.
package items

import (
	"net/http"
	"regexp"
	"sort"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

// Reasons a suggestion can carry. shared_by joins them when sharing exists.
const (
	ReasonDueToday  = "due_today"
	ReasonAddedBy   = "added_by"
	ReasonEditedBy  = "edited_by"
	ReasonYouEdited = "you_edited"
	ReasonYouOpened = "you_opened"
)

// addedWindowDays is how far back other people's additions are suggested.
const addedWindowDays = 14

var isoDate = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}$`)

// Suggestion is one tile of "Jump back in".
type Suggestion struct {
	Item      ListItem `json:"item"`
	Reason    string   `json:"reason"`
	At        string   `json:"at"`
	Actor     string   `json:"actor,omitempty"`
	ActorName string   `json:"actorName,omitempty"`
	// Count is the number of tasks due today (due_today only).
	Count int `json:"count,omitempty"`
}

type candidate struct {
	id        string
	reason    string
	at        string
	actor     string
	actorName string
	count     int
}

func suggestedItems(e *core.RequestEvent) error {
	ws, limit, err := meQuery(e)
	if err != nil {
		return err
	}
	today := e.Request.URL.Query().Get("today")
	if today != "" && !isoDate.MatchString(today) {
		return errInvalid("today must be a date like 2026-10-11")
	}
	db := e.App.DB()
	var found []candidate

	if today != "" {
		var due []struct {
			List  string `db:"list"`
			Count int    `db:"n"`
		}
		err := db.NewQuery(`SELECT t.list AS list, COUNT(*) AS n FROM tasks t INDEXED BY idx_tasks_dueDate JOIN items i ON i.id = t.list
			WHERE t.workspace = {:ws} AND t.dueDate = {:today} AND t.completed = 0 AND i.deleted = ''
			GROUP BY t.list ORDER BY n DESC LIMIT 5`).Bind(dbx.Params{"ws": ws, "today": today}).All(&due)
		if err != nil {
			return err
		}
		for _, d := range due {
			found = append(found, candidate{id: d.List, reason: ReasonDueToday, at: today, count: d.Count})
		}
	}

	// Other people's additions: the workspace's recent "created" entries. A burst belongs to its folder.
	var added []struct {
		Item      string `db:"item"`
		Actor     string `db:"actor"`
		ActorName string `db:"actorName"`
		Created   string `db:"created"`
	}
	err = db.NewQuery(`SELECT a.item, a.actor, COALESCE(u.name, '') AS actorName, a.created
		FROM activity a LEFT JOIN users u ON u.id = a.actor
		WHERE a.workspace = {:ws} AND a.action = 'created' AND a.created >= {:since} AND a.actor != {:user} AND a.item != ''
		ORDER BY a.created DESC LIMIT 30`).
		Bind(dbx.Params{"ws": ws, "user": e.Auth.Id, "since": dbTime(now().AddDate(0, 0, -addedWindowDays))}).All(&added)
	if err != nil {
		return err
	}
	for _, a := range added {
		found = append(found, candidate{id: a.Item, reason: ReasonAddedBy, at: a.Created, actor: a.Actor, actorName: a.ActorName})
	}

	// The user's own recent items: edited by someone else since (edited_by), edited by the user, or just opened.
	var mine []struct {
		Shown      string `db:"shown"`
		LastOpened string `db:"lastOpened"`
		Updated    string `db:"updated"`
		UpdatedBy  string `db:"updatedBy"`
		ActorName  string `db:"actorName"`
	}
	err = db.NewQuery(`SELECT ` + shownID + ` AS shown, s.lastOpened AS lastOpened, i.updated AS updated, i.updatedBy AS updatedBy, COALESCE(u.name, '') AS actorName` +
		stateJoin + ` LEFT JOIN users u ON u.id = i.updatedBy` + stateWhere + ` AND s.lastOpened != '' ORDER BY s.lastOpened DESC LIMIT 40`).Bind(dbx.Params{"user": e.Auth.Id, "ws": ws}).All(&mine)
	if err != nil {
		return err
	}
	for _, m := range mine {
		switch {
		case m.Updated > m.LastOpened && m.UpdatedBy != "" && m.UpdatedBy != e.Auth.Id:
			found = append(found, candidate{id: m.Shown, reason: ReasonEditedBy, at: m.Updated, actor: m.UpdatedBy, actorName: m.ActorName})
		case m.Updated > m.LastOpened && m.UpdatedBy == e.Auth.Id:
			found = append(found, candidate{id: m.Shown, reason: ReasonYouEdited, at: m.Updated})
		default:
			found = append(found, candidate{id: m.Shown, reason: ReasonYouOpened, at: m.LastOpened})
		}
	}

	// The first source that names an item wins, in the order above (found is already in that order).
	ids := make([]string, 0, len(found))
	for _, c := range found {
		ids = append(ids, c.id)
	}
	shown, err := shownIDs(db, ids)
	if err != nil {
		return err
	}
	for i := range found {
		if s, ok := shown[found[i].id]; ok {
			found[i].id = s
		}
	}
	for i, c := range found {
		ids[i] = c.id
	}
	live, err := liveDisplayItems(db, ws, ids)
	if err != nil {
		return err
	}
	seen := map[string]bool{}
	var picked []candidate
	for _, c := range found {
		if _, ok := live[c.id]; !ok || seen[c.id] {
			continue
		}
		seen[c.id] = true
		picked = append(picked, c)
	}
	sort.SliceStable(picked, func(i, j int) bool {
		di, dj := picked[i].reason == ReasonDueToday, picked[j].reason == ReasonDueToday
		if di != dj {
			return di
		}
		return picked[i].at > picked[j].at
	})
	if len(picked) > limit {
		picked = picked[:limit]
	}
	out := make([]Suggestion, len(picked))
	for i, c := range picked {
		out[i] = Suggestion{Item: live[c.id], Reason: c.reason, At: c.at, Actor: c.actor, ActorName: c.actorName, Count: c.count}
	}
	return e.JSON(http.StatusOK, map[string]any{"items": out})
}

// liveDisplayItems loads the items that are live, visible and in the workspace, keyed by id.
func liveDisplayItems(db dbx.Builder, ws string, ids []string) (map[string]ListItem, error) {
	out := map[string]ListItem{}
	if len(ids) == 0 {
		return out, nil
	}
	list, err := listItemsByID(db, ids)
	if err != nil {
		return nil, err
	}
	in, params := inClause("id", ids)
	params["ws"] = ws
	var ok []string
	if err := db.NewQuery("SELECT id FROM items WHERE " + in + " AND workspace = {:ws} AND deleted = '' AND hidden = 0").Bind(params).Column(&ok); err != nil {
		return nil, err
	}
	live := make(map[string]bool, len(ok))
	for _, id := range ok {
		live[id] = true
	}
	for _, it := range list {
		if live[it.ID] {
			out[it.ID] = it
		}
	}
	return out, nil
}
