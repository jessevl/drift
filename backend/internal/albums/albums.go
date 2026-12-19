// @file albums.go
// @description The album endpoints: a page of an album's photos (manual: `album_items` joined to `items`; smart: the smart-folder engine), bulk add, remove and reorder, the cover, "in which albums is this photo", and counts for the albums list. Every endpoint is one call over id lists, never one request per photo.
// Used by: internal/server (RegisterRoutes). Contracts are in docs/api/albums.md.
//
// Membership of a manual album is `album_items` (`UNIQUE (album, item)`, `INDEX (album, order, item)`,
// `INDEX (workspace, item)`). It is read through these endpoints only; it is never synced. A trashed photo drops out of
// the view (the join filters `deleted = ”`) and returns on restore, because its membership row is kept. A manual album's
// count is not stored: it is read from the index with a cap, so there is nothing to keep consistent. Purging a photo or an
// album removes its rows (items.deleteWhere); copying an album copies them (items.copyAlbumItems).
package albums

import (
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/apis"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"

	"drift/internal/albumdoc"
	"drift/internal/items"
	"drift/internal/smart/engine"
	"drift/internal/types"
	"drift/internal/workspaces"
)

// Limits.
const (
	MaxIDsPerRequest = 5000
	DefaultPage      = 120
	MaxPage          = 500
	// ManualCountCap and SmartCountCap bound the counts of the albums list.
	ManualCountCap = 10_000
	SmartCountCap  = 1_000
	// gap is the distance between neighbours in `order`; reordering takes the middle, so nothing is renumbered.
	gap = 1024.0
	// minGap triggers a renumbering when repeated moves squeeze two neighbours together.
	minGap = 1e-6
)

// RegisterRoutes binds the album endpoints.
func RegisterRoutes(r *router.Router[*core.RequestEvent]) {
	auth := apis.RequireAuth("users")
	r.GET("/api/albums/for-item", forItem).Bind(auth)
	r.GET("/api/albums/counts", counts).Bind(auth)
	r.GET("/api/albums/{id}/items", pageItems).Bind(auth)
	r.POST("/api/albums/{id}/items", editItems).Bind(auth)
	r.POST("/api/albums/{id}/cover", setCover).Bind(auth)
}

type album struct {
	ID        string
	Workspace string
	Name      string
	Doc       albumdoc.Doc
}

// load finds a live album and checks the caller belongs to its workspace.
func load(e *core.RequestEvent, id string) (album, error) {
	var row struct {
		ID        string `db:"id"`
		Workspace string `db:"workspace"`
		Name      string `db:"name"`
		Type      string `db:"type"`
		Deleted   string `db:"deleted"`
		Doc       string `db:"doc"`
	}
	err := e.App.DB().NewQuery("SELECT id, workspace, name, type, deleted, COALESCE(doc, '') AS doc FROM items WHERE id = {:id}").
		Bind(dbx.Params{"id": id}).One(&row)
	if errors.Is(err, sql.ErrNoRows) || (err == nil && (row.Type != types.TypeAlbum || row.Deleted != "")) {
		return album{}, e.NotFoundError("Album not found", nil)
	}
	if err != nil {
		return album{}, err
	}
	if _, err := workspaces.RequireMember(e, row.Workspace, workspaces.RoleMember); err != nil {
		return album{}, err
	}
	doc, err := albumdoc.Parse([]byte(row.Doc))
	if err != nil {
		return album{}, e.InternalServerError("", fmt.Errorf("album %s: %w", id, err))
	}
	return album{ID: row.ID, Workspace: row.Workspace, Name: row.Name, Doc: doc}, nil
}

// meta is what the album view needs besides the photos: the kind, the sort and cover, and a smart album's rules.
func (a album) meta() map[string]any {
	m := map[string]any{"id": a.ID, "kind": a.Doc.Kind, "sort": a.Doc.Sort, "cover": a.Doc.Cover}
	if len(a.Doc.Rules) > 0 {
		m["rules"] = a.Doc.Rules
	}
	return m
}

// mediaCondition is a photo or video that can be a member (a live file of the workspace).
const mediaCondition = "workspace = {:ws} AND type = 'file' AND (mime LIKE 'image/%' OR mime LIKE 'video/%') AND deleted = ''"

// --- page ----------------------------------------------------------------------------------------------------------------

type cursor struct {
	Key string `json:"k"`
	ID  string `json:"i"`
}

func decodeCursor(s string) (cursor, error) {
	var c cursor
	if s == "" {
		return c, nil
	}
	raw, err := base64.RawURLEncoding.DecodeString(s)
	if err != nil || json.Unmarshal(raw, &c) != nil || c.ID == "" {
		return c, fmt.Errorf("invalid cursor")
	}
	return c, nil
}

func (c cursor) encode() string {
	raw, _ := json.Marshal(c)
	return base64.RawURLEncoding.EncodeToString(raw)
}

func pageItems(e *core.RequestEvent) error {
	a, err := load(e, e.Request.PathValue("id"))
	if err != nil {
		return err
	}
	q := e.Request.URL.Query()
	limit := DefaultPage
	if v := q.Get("limit"); v != "" {
		n, err := strconv.Atoi(v)
		if err != nil || n < 1 {
			return e.BadRequestError("limit must be a positive number", nil)
		}
		limit = min(n, MaxPage)
	}
	if a.Doc.Kind == albumdoc.KindSmart {
		return smartPage(e, a, q.Get("cursor"), limit)
	}
	sortBy := q.Get("sort")
	if sortBy == "" {
		sortBy = a.Doc.Sort
	}
	ids, next, err := manualPage(e.App, a, sortBy, q.Get("cursor"), limit)
	if err != nil {
		if strings.Contains(err.Error(), "invalid") {
			return e.BadRequestError(err.Error(), nil)
		}
		return err
	}
	tiles, err := items.TilesByID(e.App, ids)
	if err != nil {
		return err
	}
	return e.JSON(http.StatusOK, map[string]any{"items": tiles, "nextCursor": next, "kind": a.Doc.Kind, "album": a.meta()})
}

// manualPage reads one keyset page. "manual" walks (album, order, item) up and "added" walks it down, both straight off
// the index; "taken" joins the members to their photos and sorts by capture time.
func manualPage(app core.App, a album, sortBy, cur string, limit int) ([]string, *string, error) {
	c, err := decodeCursor(cur)
	if err != nil {
		return nil, nil, err
	}
	params := dbx.Params{"album": a.ID, "limit": limit + 1}
	var query string
	var rows []struct {
		ID string `db:"id"`
		K  any    `db:"k"`
	}
	have := false // rows already holds a full page (the walk found one)
	switch sortBy {
	case albumdoc.SortManual, albumdoc.SortAdded:
		dir, cmp := "ASC", ">"
		if sortBy == albumdoc.SortAdded {
			dir, cmp = "DESC", "<"
		}
		where := "a.album = {:album}"
		if c.ID != "" {
			key, perr := strconv.ParseFloat(c.Key, 64)
			if perr != nil {
				return nil, nil, fmt.Errorf("invalid cursor")
			}
			where += " AND (a.`order`, a.item) " + cmp + " ({:key}, {:after})"
			params["key"], params["after"] = key, c.ID
		}
		query = "SELECT a.item AS id, a.`order` AS k FROM album_items a JOIN items i ON i.id = a.item WHERE " + where +
			" AND i.deleted = '' ORDER BY a.`order` " + dir + ", a.item " + dir + " LIMIT {:limit}"
	case albumdoc.SortTaken, "":
		// A big album walks the workspace's media index newest first and keeps the members (it stops after one page);
		// a small one is cheaper the other way round: join its few members to their photos and sort them.
		big, berr := hasMoreMembers(app, a.ID, TakenWalkMembers)
		if berr != nil {
			return nil, nil, berr
		}
		var where string
		if c.ID != "" {
			where = " AND (i.takenLocal, i.id) < ({:key}, {:after})"
			params["key"], params["after"] = c.Key, c.ID
		}
		sorted := "SELECT i.id AS id, i.takenLocal AS k FROM album_items a JOIN items i ON i.id = a.item WHERE a.album = {:album}" + where +
			" AND i.deleted = '' ORDER BY i.takenLocal DESC, i.id DESC LIMIT {:limit}"
		query = sorted
		if big {
			// The predicates repeat the partial index idx_items_media_local verbatim, so SQLite can use it. The walk looks at
			// the newest TakenWalkWindow photos after the cursor only: when the members are older than that (an album
			// of old photos in a workspace of newer ones), a short page means "not found yet" and the members are
			// sorted instead, which costs the same whatever their dates are.
			params["ws"] = a.Workspace
			params["window"] = TakenWalkWindow
			walk := "SELECT w.id AS id, w.k AS k FROM (SELECT i.id AS id, i.takenLocal AS k FROM items i WHERE i.workspace = {:ws} AND i.type = 'file' AND (i.mime LIKE 'image/%' OR i.mime LIKE 'video/%') AND i.deleted = ''" + where +
				" ORDER BY i.takenLocal DESC, i.id DESC LIMIT {:window}) w WHERE EXISTS (SELECT 1 FROM album_items a WHERE a.album = {:album} AND a.item = w.id) ORDER BY w.k DESC, w.id DESC LIMIT {:limit}"
			if err := app.DB().NewQuery(walk).Bind(params).All(&rows); err != nil {
				return nil, nil, err
			}
			have = len(rows) == limit+1
		}
	default:
		return nil, nil, fmt.Errorf("invalid sort: use taken, added or manual")
	}
	if !have {
		rows = rows[:0]
		if err := app.DB().NewQuery(query).Bind(params).All(&rows); err != nil {
			return nil, nil, err
		}
	}
	var next *string
	if len(rows) > limit {
		rows = rows[:limit]
		last := rows[len(rows)-1]
		s := cursor{Key: keyString(last.K), ID: last.ID}.encode()
		next = &s
	}
	ids := make([]string, len(rows))
	for i, r := range rows {
		ids[i] = r.ID
	}
	return ids, next, nil
}

// TakenWalkMembers (a variable so tests reach both paths) is the size from which a "taken" page walks the media index instead of sorting the members. Below
// it the sort touches a few thousand rows; above it the walk finds a page after about 120 x (photos / members) probes.
var TakenWalkMembers = 5000

// TakenWalkWindow (a variable so tests reach the fallback) is how many photos (newest first, after the cursor) a "taken" page of a big album looks at before it
// gives up on the walk. A page of 120 members needs about 120 x (photos / members) probes when the members are spread
// over the library, so 40,000 covers a 1 % album.
var TakenWalkWindow = 40_000

// hasMoreMembers reports whether the album has more than n members, reading at most n+1 index entries.
func hasMoreMembers(app core.App, album string, n int) (bool, error) {
	var count int
	err := app.DB().NewQuery("SELECT COUNT(*) FROM (SELECT 1 FROM album_items WHERE album = {:album} LIMIT {:cap})").
		Bind(dbx.Params{"album": album, "cap": n + 1}).Row(&count)
	return count > n, err
}

func keyString(v any) string {
	switch t := v.(type) {
	case float64:
		return strconv.FormatFloat(t, 'g', -1, 64)
	case int64:
		return strconv.FormatInt(t, 10)
	case string:
		return t
	case []byte:
		return string(t)
	}
	return fmt.Sprint(v)
}

func smartPage(e *core.RequestEvent, a album, cur string, limit int) error {
	rules, err := a.Doc.SmartDoc()
	if err != nil {
		return e.BadRequestError(err.Error(), nil)
	}
	ctx := engine.NewContext(e.App, a.Workspace, e.Auth.Id, time.Now())
	res, err := engine.Evaluate(ctx, rules, cur, limit, false)
	if err != nil {
		if strings.Contains(err.Error(), "invalid cursor") {
			return e.BadRequestError("Invalid cursor", nil)
		}
		return err
	}
	ids := make([]string, 0, len(res.Rows))
	for _, r := range res.Rows {
		if r.Item != nil {
			ids = append(ids, r.Item.ID)
		}
	}
	tiles, err := items.TilesByID(e.App, ids)
	if err != nil {
		return err
	}
	var next *string
	if res.NextCursor != "" {
		next = &res.NextCursor
	}
	return e.JSON(http.StatusOK, map[string]any{"items": tiles, "nextCursor": next, "kind": a.Doc.Kind, "album": a.meta(), "partial": res.Partial})
}

// --- cover ---------------------------------------------------------------------------------------------------------------

func setCover(e *core.RequestEvent) error {
	a, err := load(e, e.Request.PathValue("id"))
	if err != nil {
		return err
	}
	var body struct {
		Item string `json:"item"`
	}
	if err := e.BindBody(&body); err != nil || body.Item == "" {
		return e.BadRequestError("Send the photo to use as the cover", nil)
	}
	if a.Doc.Kind == albumdoc.KindManual {
		var n int
		if err := e.App.DB().NewQuery("SELECT COUNT(*) FROM album_items WHERE album = {:album} AND item = {:item}").Bind(dbx.Params{"album": a.ID, "item": body.Item}).Row(&n); err != nil {
			return err
		}
		if n == 0 {
			return e.BadRequestError("The cover must be a photo of the album", nil)
		}
	} else {
		var n int
		if err := e.App.DB().NewQuery("SELECT COUNT(*) FROM items WHERE id = {:id} AND " + mediaCondition).Bind(dbx.Params{"id": body.Item, "ws": a.Workspace}).Row(&n); err != nil || n == 0 {
			return e.BadRequestError("The cover must be a photo of this workspace", nil)
		}
	}
	rec, err := e.App.FindRecordById("items", a.ID)
	if err != nil {
		return err
	}
	doc := a.Doc
	doc.Cover = body.Item
	raw, _ := json.Marshal(doc)
	rec.Set("doc", string(raw))
	if err := e.App.Save(rec); err != nil {
		return err
	}
	return e.JSON(http.StatusOK, map[string]string{"cover": body.Item})
}

// --- for-item and counts -------------------------------------------------------------------------------------------------

func forItem(e *core.RequestEvent) error {
	item := e.Request.URL.Query().Get("item")
	var ws string
	if err := e.App.DB().NewQuery("SELECT workspace FROM items WHERE id = {:id}").Bind(dbx.Params{"id": item}).Row(&ws); err != nil {
		return e.NotFoundError("Photo not found", nil)
	}
	if _, err := workspaces.RequireMember(e, ws, workspaces.RoleMember); err != nil {
		return err
	}
	var ids []string
	err := e.App.DB().NewQuery("SELECT a.album FROM album_items a JOIN items i ON i.id = a.album WHERE a.workspace = {:ws} AND a.item = {:item} AND i.deleted = '' ORDER BY i.name COLLATE NOCASE LIMIT 100").
		Bind(dbx.Params{"ws": ws, "item": item}).Column(&ids)
	if err != nil {
		return err
	}
	tiles, err := items.TilesByID(e.App, ids)
	if err != nil {
		return err
	}
	return e.JSON(http.StatusOK, map[string]any{"albums": tiles})
}

// GeoScope resolves an album for the map (items.AlbumScope): a manual album limits by its membership rows, a smart album
// by the photos its rules match for the caller, at most SmartCountCap of them.
func GeoScope(e *core.RequestEvent, workspace, id string) (items.GeoScope, error) {
	a, err := load(e, id)
	if err != nil {
		return items.GeoScope{}, err
	}
	if a.Workspace != workspace {
		return items.GeoScope{}, e.NotFoundError("Album not found", nil)
	}
	if a.Doc.Kind != albumdoc.KindSmart {
		return items.GeoScope{Manual: true}, nil
	}
	rules, err := a.Doc.SmartDoc()
	if err != nil {
		return items.GeoScope{}, e.BadRequestError(err.Error(), nil)
	}
	scope := items.GeoScope{}
	cur := ""
	for len(scope.IDs) < SmartCountCap {
		res, err := engine.Evaluate(engine.NewContext(e.App, a.Workspace, e.Auth.Id, time.Now()), rules, cur, engine.MaxLimit, false)
		if err != nil {
			return items.GeoScope{}, err
		}
		for _, r := range res.Rows {
			if r.Item != nil {
				scope.IDs = append(scope.IDs, r.Item.ID)
			}
		}
		if res.NextCursor == "" {
			break
		}
		cur = res.NextCursor
	}
	return scope, nil
}
