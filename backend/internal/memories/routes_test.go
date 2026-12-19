// @file routes_test.go
// @description The memories endpoints: cards (top 8, no neighbours of one kind, hidden per user, trashed covers skipped, only today's On this day), the ETag and its 304, a memory's photos paged in order and in story order, hide, refresh, and membership.
package memories_test

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"testing"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tests"

	"drift/internal/items"
	"drift/internal/memories"
	"drift/internal/testutil"
	"drift/internal/workspaces"
)

type api struct {
	t        *testing.T
	s        *testutil.Server
	ws       *core.Record
	owner    string
	other    string // a second member
	outsider string
	n        int
}

func newAPI(t *testing.T) *api {
	t.Helper()
	was := memories.Now
	memories.Now = func() time.Time { return now }
	t.Cleanup(func() { memories.Now = was })
	s := testutil.NewServer(t, func(app *tests.TestApp) {
		workspaces.RegisterHooks(app)
		items.RegisterHooks(app)
		app.OnServe().BindFunc(func(se *core.ServeEvent) error {
			memories.RegisterRoutes(se.Router)
			return se.Next()
		})
	})
	owner := testutil.CreateUser(t, s.App, "owner@example.com")
	other := testutil.CreateUser(t, s.App, "other@example.com")
	outsider := testutil.CreateUser(t, s.App, "out@example.com")
	ws := testutil.CreateWorkspace(t, s.App, owner, "Team")
	testutil.AddMember(t, s.App, ws, other, "member")
	return &api{t: t, s: s, ws: ws, owner: testutil.Token(t, owner), other: testutil.Token(t, other), outsider: testutil.Token(t, outsider)}
}

func (a *api) photo(taken string, lat, lon float64) string {
	a.t.Helper()
	a.n++
	item := testutil.CreateItem(a.t, a.s.App, a.ws, "", fmt.Sprintf("p%04d.jpg", a.n), "file")
	if _, err := a.s.App.DB().NewQuery("UPDATE items SET mime = 'image/jpeg', takenAt = {:t}, lat = {:lat}, lon = {:lon}, thumbHash = {:h}, meta = '{}' WHERE id = {:id}").
		Bind(dbx.Params{"t": taken, "lat": lat, "lon": lon, "h": fmt.Sprintf("h%04d", a.n), "id": item.Id}).Execute(); err != nil {
		a.t.Fatal(err)
	}
	return item.Id
}

// seed makes a workspace with three On this day years, a trip and four months of highlights.
func (a *api) seed() {
	for y := 2023; y <= 2025; y++ {
		for i := 0; i < 3; i++ {
			a.photo(at(fmt.Sprintf("%d-%s", y, todayMD()), 9+i), 0, 0)
		}
	}
	for i := 0; i < 25; i++ {
		a.photo(at(fmt.Sprintf("2026-%02d-%02d", 1+i%8, 1+i), 10), 52.37, 4.90)
	}
	for i := 0; i < 12; i++ {
		a.photo(at(fmt.Sprintf("2026-05-%02d", 9+i/4), 10+i%4), 48.86, 2.35)
	}
	for _, m := range []int{6, 7, 8, 9} {
		for i := 0; i < 41; i++ {
			a.photo(at(fmt.Sprintf("2026-%02d-%02d", m, 1+i%27), 8+i%10), 0, 0)
		}
	}
	if err := memories.Generate(a.s.App, a.ws.Id, now); err != nil {
		a.t.Fatal(err)
	}
}

func todayMD() string { return now.Format("01-02") }

func (a *api) get(url, token string) (int, map[string]any, http.Header) {
	rec := a.s.Do(testutil.Request{Method: "GET", URL: url, Token: token})
	var out map[string]any
	_ = json.Unmarshal(rec.Body.Bytes(), &out)
	return rec.Code, out, rec.Header()
}

func (a *api) cards(token string) []map[string]any {
	a.t.Helper()
	code, body, _ := a.get("/api/memories?workspace="+a.ws.Id, token)
	if code != http.StatusOK {
		a.t.Fatalf("GET /api/memories: %d", code)
	}
	var out []map[string]any
	for _, c := range body["memories"].([]any) {
		out = append(out, c.(map[string]any))
	}
	return out
}

func TestCardsAreTopEightWithoutNeighboursOfOneKind(t *testing.T) {
	a := newAPI(t)
	a.seed()
	cards := a.cards(a.owner)
	if len(cards) != 8 {
		t.Fatalf("%d cards, want 8 (3 on this day + 1 trip + 4 highlights)", len(cards))
	}
	kinds := map[string]int{}
	for i, c := range cards {
		kinds[c["kind"].(string)]++
		if i > 0 && c["kind"] == cards[i-1]["kind"] {
			t.Errorf("cards %d and %d are both %v", i-1, i, c["kind"])
		}
		cover := c["cover"].(map[string]any)
		if cover["id"] == "" || cover["thumbHash"] == "" {
			t.Errorf("card without a cover tile: %v", c)
		}
	}
	if kinds["on-this-day"] != 3 || kinds["trip"] != 1 || kinds["highlights"] != 4 {
		t.Errorf("kinds = %v", kinds)
	}
}

func TestOnlyTodaysOnThisDayIsShown(t *testing.T) {
	a := newAPI(t)
	a.seed()
	if _, err := a.s.App.DB().NewQuery(`UPDATE memories SET rules = json_set(rules, '$.day', '01-01') WHERE kind = 'on-this-day'`).Execute(); err != nil {
		t.Fatal(err)
	}
	for _, c := range a.cards(a.owner) {
		if c["kind"] == "on-this-day" {
			t.Errorf("a stale On this day card: %v", c)
		}
	}
}

func TestHideIsPerUserAndBumpsTheETag(t *testing.T) {
	a := newAPI(t)
	a.seed()
	first := a.cards(a.owner)
	id := first[0]["id"].(string)
	_, _, h := a.get("/api/memories?workspace="+a.ws.Id, a.owner)
	etag := h.Get("ETag")

	if rec := a.s.Do(testutil.Request{Method: "POST", URL: "/api/memories/" + id + "/hide", Token: a.owner}); rec.Code != http.StatusNoContent {
		t.Fatalf("hide: %d %s", rec.Code, rec.Body.String())
	}
	a.s.Do(testutil.Request{Method: "POST", URL: "/api/memories/" + id + "/hide", Token: a.owner}) // idempotent
	for _, c := range a.cards(a.owner) {
		if c["id"] == id {
			t.Error("the hidden memory is still listed for the user who hid it")
		}
	}
	seen := false
	for _, c := range a.cards(a.other) {
		seen = seen || c["id"] == id
	}
	if !seen {
		t.Error("another member lost the card")
	}
	var hidden string
	_ = a.s.App.DB().NewQuery("SELECT hiddenBy FROM memories WHERE id = {:i}").Bind(dbx.Params{"i": id}).Row(&hidden)
	if hidden != `["`+a.userID("owner@example.com")+`"]` {
		t.Errorf("hiddenBy = %s", hidden)
	}
	rec := a.s.Do(testutil.Request{Method: "GET", URL: "/api/memories?workspace=" + a.ws.Id, Token: a.owner, Headers: map[string]string{"If-None-Match": etag}})
	if rec.Code != http.StatusOK || rec.Header().Get("ETag") == etag {
		t.Errorf("the old validator must not match after hiding: %d", rec.Code)
	}
	etag = rec.Header().Get("ETag")
	rec = a.s.Do(testutil.Request{Method: "GET", URL: "/api/memories?workspace=" + a.ws.Id, Token: a.owner, Headers: map[string]string{"If-None-Match": etag}})
	if rec.Code != http.StatusNotModified {
		t.Errorf("matching validator: %d", rec.Code)
	}
}

func (a *api) userID(email string) string {
	var id string
	_ = a.s.App.DB().NewQuery("SELECT id FROM users WHERE email = {:e}").Bind(dbx.Params{"e": email}).Row(&id)
	return id
}

func TestTrashedCoverHidesTheMemory(t *testing.T) {
	a := newAPI(t)
	a.seed()
	cards := a.cards(a.owner)
	victim := cards[0]
	cover := victim["cover"].(map[string]any)["id"].(string)
	if _, err := a.s.App.DB().NewQuery("UPDATE items SET deleted = '2026-10-01 00:00:00.000Z' WHERE id = {:i}").Bind(dbx.Params{"i": cover}).Execute(); err != nil {
		t.Fatal(err)
	}
	for _, c := range a.cards(a.owner) {
		if c["id"] == victim["id"] {
			t.Error("a memory whose cover is in the trash is listed")
		}
	}
}

func TestMembershipIsRequired(t *testing.T) {
	a := newAPI(t)
	a.seed()
	id := a.cards(a.owner)[0]["id"].(string)
	for _, url := range []string{"/api/memories?workspace=" + a.ws.Id, "/api/memories/" + id + "/items"} {
		if code, _, _ := a.get(url, a.outsider); code != http.StatusForbidden {
			t.Errorf("%s as an outsider: %d", url, code)
		}
		if code, _, _ := a.get(url, ""); code != http.StatusUnauthorized {
			t.Errorf("%s anonymous: %d", url, code)
		}
	}
	if rec := a.s.Do(testutil.Request{Method: "POST", URL: "/api/memories/" + id + "/hide", Token: a.outsider}); rec.Code != http.StatusForbidden {
		t.Errorf("hide as an outsider: %d", rec.Code)
	}
	if code, _, _ := a.get("/api/memories/nope/items", a.owner); code != http.StatusNotFound {
		t.Errorf("unknown memory: %d", code)
	}
}

func TestMemoryItemsPageInOrderAndStoryOrder(t *testing.T) {
	a := newAPI(t)
	a.seed()
	var trip, highlights string
	for _, c := range a.cards(a.owner) {
		switch c["kind"] {
		case "trip":
			trip = c["id"].(string)
		case "highlights":
			if highlights == "" {
				highlights = c["id"].(string)
			}
		}
	}

	var got []string
	cursor := ""
	for pages := 0; pages < 5; pages++ {
		code, body, _ := a.get("/api/memories/"+trip+"/items?limit=5&cursor="+cursor, a.owner)
		if code != http.StatusOK {
			t.Fatalf("trip page: %d", code)
		}
		if body["memory"].(map[string]any)["title"] != "Paris, May 2026" {
			t.Errorf("memory header = %v", body["memory"])
		}
		prev := ""
		for _, it := range body["items"].([]any) {
			m := it.(map[string]any)
			got = append(got, m["id"].(string))
			if taken := m["takenAt"].(string); taken < prev {
				t.Errorf("not oldest first: %s after %s", taken, prev)
			} else {
				prev = taken
			}
		}
		next, _ := body["nextCursor"].(string)
		if next == "" {
			break
		}
		cursor = next
	}
	if len(got) != 12 {
		t.Errorf("paged %d photos of the trip, want 12", len(got))
	}
	seen := map[string]bool{}
	for _, id := range got {
		if seen[id] {
			t.Errorf("%s twice", id)
		}
		seen[id] = true
	}

	code, body, _ := a.get("/api/memories/"+highlights+"/items", a.owner)
	if code != http.StatusOK || len(body["items"].([]any)) < 20 {
		t.Errorf("story: %d, %d photos", code, len(body["items"].([]any)))
	}
	if code, _, _ := a.get("/api/memories/"+trip+"/items?cursor=!!!", a.owner); code != http.StatusBadRequest {
		t.Errorf("bad cursor: %d", code)
	}
}

func TestRefreshGeneratesNow(t *testing.T) {
	a := newAPI(t)
	for i := 0; i < 45; i++ {
		a.photo(at(fmt.Sprintf("2026-09-%02d", 1+i%27), 8+i%10), 0, 0)
	}
	if got := a.cards(a.owner); len(got) != 0 {
		t.Fatalf("before generation: %v", got)
	}
	rec := a.s.Do(testutil.Request{Method: "POST", URL: "/api/memories/refresh?workspace=" + a.ws.Id, Token: a.owner})
	if rec.Code != http.StatusOK {
		t.Fatalf("refresh: %d %s", rec.Code, rec.Body.String())
	}
	if got := a.cards(a.owner); len(got) != 1 || got[0]["title"] != "September 2026" {
		t.Errorf("after: %v", got)
	}
	if rec := a.s.Do(testutil.Request{Method: "POST", URL: "/api/memories/refresh?workspace=" + a.ws.Id, Token: a.outsider}); rec.Code != http.StatusForbidden {
		t.Errorf("outsider refresh: %d", rec.Code)
	}
}

func TestSaveAsAlbumSmartAndSnapshot(t *testing.T) {
	a := newAPI(t)
	a.seed()
	var trip string
	for _, c := range a.cards(a.owner) {
		if c["kind"] == "trip" {
			trip = c["id"].(string)
		}
	}
	call := func(body string) string {
		rec := a.s.Do(testutil.Request{Method: "POST", URL: "/api/memories/" + trip + "/save-album", Token: a.owner, Body: body})
		if rec.Code != http.StatusOK {
			t.Fatalf("save-album %s: %d %s", body, rec.Code, rec.Body.String())
		}
		var out map[string]string
		_ = json.Unmarshal(rec.Body.Bytes(), &out)
		return out["id"]
	}

	smartID := call(`{}`)
	var doc, name, itype string
	_ = a.s.App.DB().NewQuery("SELECT doc, name, type FROM items WHERE id = {:i}").Bind(dbx.Params{"i": smartID}).Row(&doc, &name, &itype)
	if itype != "album" || !strings.Contains(doc, `"kind":"smart"`) || !strings.Contains(doc, `"field":"place"`) || !strings.Contains(doc, `"field":"taken"`) {
		t.Errorf("smart album: %s %s %s", itype, name, doc)
	}
	if !strings.HasPrefix(name, "Trip · Paris, May 2026") {
		t.Errorf("name = %q", name)
	}

	snapID := call(`{"snapshot":true}`)
	var members int
	_ = a.s.App.DB().NewQuery("SELECT COUNT(*) FROM album_items WHERE album = {:a}").Bind(dbx.Params{"a": snapID}).Row(&members)
	if members != 12 {
		t.Errorf("the snapshot holds %d photos, want the trip's 12", members)
	}
	if rec := a.s.Do(testutil.Request{Method: "POST", URL: "/api/memories/" + trip + "/save-album", Token: a.outsider}); rec.Code != http.StatusForbidden {
		t.Errorf("outsider: %d", rec.Code)
	}
}
