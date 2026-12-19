// @file routes.go
// @description GET /api/items/{id}/activity and GET /api/workspaces/{id}/activity, plus the daily prune job.
// Used by: internal/server (RegisterRoutes), cmd wiring (RegisterJobs).
//
// Both endpoints need a workspace member (403 otherwise) and page backwards in time with a keyset cursor
// (created, id), so a deep page costs the same as the first. Contracts are in docs/api/home.md.
package activity

import (
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"sort"
	"strconv"
	"strings"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/apis"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"

	"drift/internal/jobs"
	"drift/internal/workspaces"
)

const (
	defaultLimit = 30
	maxLimit     = 100
)

// RegisterRoutes binds the activity endpoints.
func RegisterRoutes(r *router.Router[*core.RequestEvent]) {
	auth := apis.RequireAuth("users")
	r.GET("/api/items/{id}/activity", itemActivity).Bind(auth)
	r.GET("/api/workspaces/{id}/activity", workspaceActivity).Bind(auth)
}

// RegisterJobs schedules the daily prune of old entries.
func RegisterJobs(app core.App) {
	jobs.Every(app, "drift_activity_prune", "50 3 * * *", func() error {
		_, err := Prune(app, now())
		return err
	})
}

// Entry is an activity row as the endpoints return it.
type Entry struct {
	ID        string          `json:"id"`
	Item      string          `json:"item"`
	Actor     string          `json:"actor"`
	ActorName string          `json:"actorName"`
	Action    string          `json:"action"`
	Data      json.RawMessage `json:"data"`
	Created   string          `json:"created"`
}

// Page is one page of entries, newest first.
type Page struct {
	Items      []Entry `json:"items"`
	NextCursor *string `json:"nextCursor"`
}

// versionRows are the item's own versions as "new version" entries. An upload of many files is one combined activity row that
// belongs to the folder, so the file's own feed would miss it; the version list has every one. A version an item-level
// "versioned" entry already covers (same second, same person) is left out.
func versionRows(e *core.RequestEvent, item string, q url.Values, params dbx.Params, have []entryRow, limit int) ([]entryRow, error) {
	if a := q.Get("action"); a != "" && !strings.Contains(","+a+",", ","+Versioned+",") {
		return nil, nil
	}
	if q.Get("actor") != "" {
		return nil, nil
	}
	var name string
	if err := e.App.DB().NewQuery("SELECT name FROM items WHERE id = {:id} AND type = 'file'").Bind(dbx.Params{"id": item}).Row(&name); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, nil
		}
		return nil, err
	}
	where := "v.item = {:item} AND v.created > (SELECT MIN(created) FROM file_versions WHERE item = {:item})"
	args := dbx.Params{"item": item, "limit": limit + 1}
	if cc, ok := params["cc"]; ok {
		where += " AND (v.created < {:cc} OR (v.created = {:cc} AND v.id < {:ci}))"
		args["cc"], args["ci"] = cc, params["ci"]
	}
	var versions []struct {
		ID        string `db:"id"`
		Created   string `db:"created"`
		CreatedBy string `db:"createdBy"`
		ActorName string `db:"actorName"`
	}
	err := e.App.DB().NewQuery(`SELECT v.id, v.created, COALESCE(v.createdBy, '') AS createdBy, COALESCE(u.name, '') AS actorName
		FROM file_versions v LEFT JOIN users u ON u.id = v.createdBy WHERE ` + where + ` ORDER BY v.created DESC, v.id DESC LIMIT {:limit}`).Bind(args).All(&versions)
	if err != nil {
		return nil, err
	}
	data, _ := json.Marshal(Data{Name: name, Type: "file", Count: 1, Names: []string{name}})
	var out []entryRow
	for _, v := range versions {
		covered := false
		for _, r := range have {
			if r.Action == Versioned && r.Item == item && r.Actor == v.CreatedBy && sameSecond(r.Created, v.Created) {
				covered = true
				break
			}
		}
		if !covered {
			out = append(out, entryRow{ID: v.ID, Item: item, Actor: v.CreatedBy, ActorName: v.ActorName, Action: Versioned, Data: string(data), Created: v.Created})
		}
	}
	return out, nil
}

// sameSecond reports whether two stored times are within two seconds of each other.
func sameSecond(a, b string) bool {
	const layout = "2006-01-02 15:04:05.000Z"
	ta, err1 := time.Parse(layout, a)
	tb, err2 := time.Parse(layout, b)
	if err1 != nil || err2 != nil {
		return false
	}
	d := ta.Sub(tb)
	return d < 2*time.Second && d > -2*time.Second
}

type entryRow struct {
	ID        string `db:"id"`
	Item      string `db:"item"`
	Actor     string `db:"actor"`
	ActorName string `db:"actorName"`
	Action    string `db:"action"`
	Data      string `db:"data"`
	Created   string `db:"created"`
}

func itemActivity(e *core.RequestEvent) error {
	var ws string
	err := e.App.DB().NewQuery("SELECT workspace FROM items WHERE id = {:id}").Bind(dbx.Params{"id": e.Request.PathValue("id")}).Row(&ws)
	if errors.Is(err, sql.ErrNoRows) {
		return e.NotFoundError("Item not found", nil)
	}
	if err != nil {
		return e.InternalServerError("Failed to load the item", err)
	}
	if _, err := workspaces.RequireMember(e, ws, workspaces.RoleMember); err != nil {
		return err
	}
	return list(e, ws, e.Request.PathValue("id"))
}

func workspaceActivity(e *core.RequestEvent) error {
	ws := e.Request.PathValue("id")
	if _, err := workspaces.RequireMember(e, ws, workspaces.RoleMember); err != nil {
		return err
	}
	return list(e, ws, "")
}

// list reads one page for a workspace, or for one item when item is set.
func list(e *core.RequestEvent, ws, item string) error {
	q := e.Request.URL.Query()
	limit := defaultLimit
	if s := q.Get("limit"); s != "" {
		n, err := strconv.Atoi(s)
		if err != nil || n < 1 {
			return e.BadRequestError("Invalid limit", nil)
		}
		limit = min(n, maxLimit)
	}
	params := dbx.Params{"ws": ws, "limit": limit + 1}
	// Item ids are unique across workspaces, so an item's feed needs no workspace term (and then the item index is used).
	where := "a.workspace = {:ws}"
	if item != "" {
		where = "a.item = {:item}"
		params["item"] = item
	}
	// Filters of the workspace feed: what was done and by whom (comma-separated lists).
	for _, f := range []struct{ param, column string }{{"action", "a.action"}, {"actor", "a.actor"}} {
		var marks []string
		for n, v := range strings.Split(q.Get(f.param), ",") {
			if v = strings.TrimSpace(v); v != "" && len(v) <= 40 {
				key := f.param + strconv.Itoa(n)
				marks = append(marks, "{:"+key+"}")
				params[key] = v
			}
		}
		if len(marks) > 0 {
			where += " AND " + f.column + " IN (" + strings.Join(marks, ",") + ")"
		}
	}
	// One task's rows of a list's feed: the list's index is walked newest first and the page fills with this task's rows only.
	if task := strings.TrimSpace(q.Get("task")); task != "" {
		if len(task) > 40 {
			return e.BadRequestError("Invalid task", nil)
		}
		where += " AND json_extract(a.data, '$.task') = {:task}"
		params["task"] = task
	}
	if cursor := q.Get("cursor"); cursor != "" {
		raw, err := base64.RawURLEncoding.DecodeString(cursor)
		var c struct {
			Created string `json:"c"`
			ID      string `json:"i"`
		}
		if err != nil || json.Unmarshal(raw, &c) != nil || c.ID == "" {
			return e.BadRequestError("Invalid cursor", nil)
		}
		where += " AND (a.created < {:cc} OR (a.created = {:cc} AND a.id < {:ci}))"
		params["cc"], params["ci"] = c.Created, c.ID
	}

	var rows []entryRow
	err := e.App.DB().NewQuery(`SELECT a.id, a.item, a.actor, COALESCE(NULLIF(u.name, ''), json_extract(a.data, '$.by'), '') AS actorName, a.action, COALESCE(a.data, '') AS data, a.created
		FROM activity a LEFT JOIN users u ON u.id = a.actor
		WHERE ` + where + ` ORDER BY a.created DESC, a.id DESC LIMIT {:limit}`).Bind(params).All(&rows)
	if err != nil {
		return e.InternalServerError("Failed to load the activity", err)
	}

	if item != "" && q.Get("task") == "" {
		extra, err := versionRows(e, item, q, params, rows, limit)
		if err != nil {
			return e.InternalServerError("Failed to load the versions", err)
		}
		if len(extra) > 0 {
			rows = append(rows, extra...)
			sort.SliceStable(rows, func(i, j int) bool {
				if rows[i].Created != rows[j].Created {
					return rows[i].Created > rows[j].Created
				}
				return rows[i].ID > rows[j].ID
			})
			if len(rows) > limit+1 {
				rows = rows[:limit+1]
			}
		}
	}

	page := Page{Items: make([]Entry, 0, len(rows))}
	if len(rows) > limit {
		last := rows[limit-1]
		raw, _ := json.Marshal(map[string]string{"c": last.Created, "i": last.ID})
		next := base64.RawURLEncoding.EncodeToString(raw)
		page.NextCursor = &next
		rows = rows[:limit]
	}
	for _, row := range rows {
		data := json.RawMessage("null")
		if row.Data != "" {
			data = json.RawMessage(row.Data)
		}
		page.Items = append(page.Items, Entry{ID: row.ID, Item: row.Item, Actor: row.Actor, ActorName: row.ActorName, Action: row.Action, Data: data, Created: row.Created})
	}
	return e.JSON(http.StatusOK, page)
}
