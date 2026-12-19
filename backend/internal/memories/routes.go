// @file routes.go
// @description The memories endpoints: the cards (top 8, ETagged), a memory's photos (story order for Highlights), hiding a memory for the signed-in user, and a manual refresh.
// Used by: internal/server (RegisterRoutes). Contracts are in docs/api/memories.md.
package memories

import (
	"crypto/sha256"
	"drift/internal/photoscope"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/apis"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/router"

	"drift/internal/items"
	"drift/internal/workspaces"
)

// maxCards is how many memories the cards endpoint returns.
const maxCards = 8

// maxAllCards bounds the "See all" page.
const maxAllCards = 100

// Page sizes of GET /api/memories/{id}/items.
const (
	defaultPage = 120
	maxPage     = 500
)

var (
	revisions sync.Map // workspace -> *atomic.Uint64: moves when memories are written or hidden
	bootNonce = strconv.FormatInt(time.Now().UnixNano(), 36)
)

func bumpRevision(workspace string) {
	c, _ := revisions.LoadOrStore(workspace, new(atomic.Uint64))
	c.(*atomic.Uint64).Add(1)
}

func revision(workspace string) uint64 {
	if c, ok := revisions.Load(workspace); ok {
		return c.(*atomic.Uint64).Load()
	}
	return 0
}

// Now is the clock of the endpoints and the job; tests replace it.
var Now = time.Now

// RegisterRoutes binds the memories endpoints.
func RegisterRoutes(r *router.Router[*core.RequestEvent]) {
	auth := apis.RequireAuth("users")
	r.GET("/api/memories", listMemories).Bind(auth)
	r.POST("/api/memories/refresh", refreshMemories).Bind(auth)
	r.GET("/api/memories/{id}/items", memoryItems).Bind(auth)
	r.POST("/api/memories/{id}/hide", hideMemory).Bind(auth)
	r.POST("/api/memories/{id}/save-album", saveAlbum).Bind(auth)
}

// Card is a memory as the Photos view draws it.
type Card struct {
	ID        string          `json:"id"`
	Kind      string          `json:"kind"`
	Kicker    string          `json:"kicker"`
	Title     string          `json:"title"`
	Cover     *items.ListItem `json:"cover,omitempty"`
	ItemCount int             `json:"itemCount"`
	StartAt   string          `json:"startAt"`
	EndAt     string          `json:"endAt"`
}

type row struct {
	ID        string  `db:"id"`
	Workspace string  `db:"workspace"`
	Kind      string  `db:"kind"`
	Key       string  `db:"key"`
	Kicker    string  `db:"kicker"`
	Title     string  `db:"title"`
	Cover     string  `db:"cover"`
	ItemCount int     `db:"itemCount"`
	StartAt   string  `db:"startAt"`
	EndAt     string  `db:"endAt"`
	Score     float64 `db:"score"`
	Hidden    string  `db:"hidden"`
	Rules     string  `db:"rules"`
}

func (r row) card() Card {
	return Card{ID: r.ID, Kind: r.Kind, Kicker: r.Kicker, Title: r.Title, ItemCount: r.ItemCount, StartAt: r.StartAt, EndAt: r.EndAt}
}

// visibleCards picks the memories a user sees: not hidden, with a live cover, the On this day of the viewer's today only ("MM-DD"), best first with
// no two neighbours of one kind when another kind is available.
func visibleCards(app core.App, workspace, user string, today string, limit int) ([]row, error) {
	var rows []row
	err := app.DB().NewQuery(`SELECT m.id AS id, m.workspace AS workspace, m.kind AS kind, m.key AS key, m.kicker AS kicker, m.title AS title,
			m.cover AS cover, m.itemCount AS itemCount, m.startAt AS startAt, m.endAt AS endAt, m.score AS score,
			COALESCE(m.hiddenBy, '') AS hidden, COALESCE(m.rules, '') AS rules
		FROM memories m JOIN items i ON i.id = m.cover AND i.deleted = '' AND ` + photoscope.Condition("i") + ` WHERE m.workspace = {:ws}
		ORDER BY m.score DESC, m.key`).Bind(dbx.Params{"ws": workspace}).All(&rows)
	if err != nil {
		return nil, fmt.Errorf("list memories: %w", err)
	}
	rest := rows[:0]
	for _, r := range rows {
		var hidden []string
		_ = json.Unmarshal([]byte(r.Hidden), &hidden)
		if slices.Contains(hidden, user) {
			continue
		}
		if r.Kind == KindOnThisDay {
			var rules Rules
			if json.Unmarshal([]byte(r.Rules), &rules) != nil || rules.Day != today {
				continue
			}
		}
		rest = append(rest, r)
	}
	var out []row
	for len(rest) > 0 && len(out) < limit {
		pick := 0
		if len(out) > 0 {
			for i, c := range rest {
				if c.Kind != out[len(out)-1].Kind {
					pick = i
					break
				}
			}
		}
		out = append(out, rest[pick])
		rest = slices.Delete(rest, pick, pick+1)
	}
	return out, nil
}

func listMemories(e *core.RequestEvent) error {
	workspace := e.Request.URL.Query().Get("workspace")
	if _, err := workspaces.RequireMember(e, workspace, workspaces.RoleMember); err != nil {
		return err
	}
	now := Now().UTC()
	// The viewer's today decides which On this day card shows; generation made one per server day around it.
	zone := ViewerLocation(e.Auth, e.Request)
	today := mmdd(now.In(zone))
	limit := maxCards
	if e.Request.URL.Query().Get("all") == "1" {
		limit = maxAllCards
	}
	sum := sha256.Sum256([]byte(strings.Join([]string{workspace, e.Auth.Id, bootNonce, strconv.Itoa(limit), now.In(zone).Format("2006-01-02"),
		fmt.Sprint(revision(workspace), items.MediaRevision(workspace), items.Epoch())}, "|")))
	etag := `"` + hex.EncodeToString(sum[:12]) + `"`
	h := e.Response.Header()
	h.Set("ETag", etag)
	h.Set("Cache-Control", "private, no-cache")
	if strings.Contains(e.Request.Header.Get("If-None-Match"), etag) {
		return e.NoContent(http.StatusNotModified)
	}
	rows, err := visibleCards(e.App, workspace, e.Auth.Id, today, limit)
	if err != nil {
		return err
	}
	ids := make([]string, len(rows))
	for i, r := range rows {
		ids[i] = r.Cover
	}
	covers, err := items.TilesByID(e.App, ids)
	if err != nil {
		return err
	}
	byID := make(map[string]items.ListItem, len(covers))
	for _, c := range covers {
		byID[c.ID] = c
	}
	cards := make([]Card, 0, len(rows))
	for _, r := range rows {
		card := r.card()
		if c, ok := byID[r.Cover]; ok {
			card.Cover = &c
		}
		cards = append(cards, card)
	}
	return e.JSON(http.StatusOK, map[string]any{"memories": cards})
}

// refreshMemories regenerates a workspace's memories now (the nightly job does this by itself; this is for the tests and for a member who just imported photos).
func refreshMemories(e *core.RequestEvent) error {
	workspace := e.Request.URL.Query().Get("workspace")
	if _, err := workspaces.RequireMember(e, workspace, workspaces.RoleMember); err != nil {
		return err
	}
	if err := Generate(e.App, workspace, Now()); err != nil {
		return err
	}
	var n int
	if err := e.App.DB().NewQuery("SELECT COUNT(*) FROM memories WHERE workspace = {:ws}").Bind(dbx.Params{"ws": workspace}).Row(&n); err != nil {
		return err
	}
	return e.JSON(http.StatusOK, map[string]any{"memories": n})
}

// memoryOf loads a memory and checks that the caller belongs to its workspace.
func memoryOf(e *core.RequestEvent) (*core.Record, error) {
	rec, err := e.App.FindRecordById("memories", e.Request.PathValue("id"))
	if err != nil {
		return nil, e.NotFoundError("Memory not found", nil)
	}
	if _, err := workspaces.RequireMember(e, rec.GetString("workspace"), workspaces.RoleMember); err != nil {
		return nil, err
	}
	return rec, nil
}

func hideMemory(e *core.RequestEvent) error {
	rec, err := memoryOf(e)
	if err != nil {
		return err
	}
	err = e.App.RunInTransaction(func(tx core.App) error {
		fresh, err := tx.FindRecordById("memories", rec.Id)
		if err != nil {
			return err
		}
		var hidden []string
		_ = fresh.UnmarshalJSONField("hiddenBy", &hidden)
		if slices.Contains(hidden, e.Auth.Id) {
			return nil
		}
		fresh.Set("hiddenBy", append(hidden, e.Auth.Id))
		return tx.Save(fresh)
	})
	if err != nil {
		return err
	}
	bumpRevision(rec.GetString("workspace"))
	return e.NoContent(http.StatusNoContent)
}

// storyCache keeps the story order of Highlights memories (computing it reads a month of rows).
var storyCache = struct {
	sync.Mutex
	byKey map[string][]string
}{byKey: map[string][]string{}}

func storyOf(app core.App, rec *core.Record, rules Rules) ([]string, error) {
	workspace := rec.GetString("workspace")
	key := fmt.Sprint(rec.Id, "|", rec.GetInt("itemCount"), "|", items.MediaRevision(workspace))
	storyCache.Lock()
	ids, ok := storyCache.byKey[key]
	storyCache.Unlock()
	if ok {
		return ids, nil
	}
	fav, err := loadFavourites(app, workspace)
	if err != nil {
		return nil, err
	}
	if ids, err = rules.StoryIDs(app, workspace, fav); err != nil {
		return nil, err
	}
	storyCache.Lock()
	if len(storyCache.byKey) >= 64 {
		storyCache.byKey = map[string][]string{}
	}
	storyCache.byKey[key] = ids
	storyCache.Unlock()
	return ids, nil
}

// StoryOf returns the photos of a memory in the order its story shows them (the selection for Highlights, oldest first otherwise, at most 500).
func StoryOf(app core.App, id string) ([]string, error) {
	rec, err := app.FindRecordById("memories", id)
	if err != nil {
		return nil, err
	}
	var rules Rules
	if err := rec.UnmarshalJSONField("rules", &rules); err != nil {
		return nil, err
	}
	if rules.Order == "highlights" {
		return storyOf(app, rec, rules)
	}
	return rules.Page(app, rec.GetString("workspace"), "", "", maxPage)
}

// pageCursor is the position after which a chronological page continues.
type pageCursor struct{ Taken, ID string }

func memoryItems(e *core.RequestEvent) error {
	rec, err := memoryOf(e)
	if err != nil {
		return err
	}
	var rules Rules
	if err := rec.UnmarshalJSONField("rules", &rules); err != nil {
		return e.InternalServerError("", fmt.Errorf("memory %s has broken rules: %w", rec.Id, err))
	}
	q := e.Request.URL.Query()
	limit := defaultPage
	if v := q.Get("limit"); v != "" {
		n, err := strconv.Atoi(v)
		if err != nil || n < 1 {
			return e.BadRequestError("limit must be a positive number", nil)
		}
		limit = min(n, maxPage)
	}
	workspace := rec.GetString("workspace")

	var ids []string
	var next *string
	more := false
	if rules.Order == "highlights" {
		all, err := storyOf(e.App, rec, rules)
		if err != nil {
			return err
		}
		start := 0
		if c := q.Get("cursor"); c != "" {
			if start, err = strconv.Atoi(c); err != nil || start < 0 {
				return e.BadRequestError("Invalid cursor", nil)
			}
		}
		start = min(start, len(all))
		end := min(len(all), start+limit)
		ids = all[start:end]
		if end < len(all) {
			s := strconv.Itoa(end)
			next = &s
		}
	} else {
		var after pageCursor
		if c := q.Get("cursor"); c != "" {
			raw, err := base64.RawURLEncoding.DecodeString(c)
			if err != nil || json.Unmarshal(raw, &after) != nil || after.ID == "" {
				return e.BadRequestError("Invalid cursor", nil)
			}
		}
		page, err := rules.Page(e.App, workspace, after.Taken, after.ID, limit+1)
		if err != nil {
			return err
		}
		more = len(page) > limit
		if more {
			page = page[:limit]
		}
		ids = page
	}
	tiles, err := items.TilesByID(e.App, ids)
	if err != nil {
		return err
	}
	if more && len(tiles) > 0 {
		last := tiles[len(tiles)-1]
		raw, _ := json.Marshal(pageCursor{last.TakenLocal, last.ID})
		s := base64.RawURLEncoding.EncodeToString(raw)
		next = &s
	}
	card := Card{ID: rec.Id, Kind: rec.GetString("kind"), Kicker: rec.GetString("kicker"), Title: rec.GetString("title"),
		ItemCount: rec.GetInt("itemCount"), StartAt: rec.GetString("startAt"), EndAt: rec.GetString("endAt")}
	return e.JSON(http.StatusOK, map[string]any{"memory": card, "items": tiles, "nextCursor": next})
}
