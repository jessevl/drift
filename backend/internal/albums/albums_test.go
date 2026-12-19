// @file albums_test.go
// @description The album endpoints over HTTP: bulk add and remove (idempotent, limited, workspace-checked), ordering with moveBefore, the three sorts and their cursors, trashed photos dropping out and returning, smart albums (evaluate through the engine, refuse edits), the cover, for-item, counts, copy and purge cleanup, document validation, and the query plans.
package albums_test

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tests"

	"drift/internal/albums"
	"drift/internal/items"
	"drift/internal/testutil"
	"drift/internal/workspaces"
)

type api struct {
	t             *testing.T
	s             *testutil.Server
	ws, otherWS   *core.Record
	member, other string
	album         string
	n             int
}

func newAPI(t *testing.T) *api {
	t.Helper()
	s := testutil.NewServer(t, func(app *tests.TestApp) {
		workspaces.RegisterHooks(app)
		items.RegisterHooks(app)
		app.OnServe().BindFunc(func(se *core.ServeEvent) error {
			albums.RegisterRoutes(se.Router)
			items.RegisterRoutes(se.Router)
			return se.Next()
		})
	})
	member := testutil.CreateUser(t, s.App, "m@example.com")
	other := testutil.CreateUser(t, s.App, "o@example.com")
	a := &api{t: t, s: s, member: testutil.Token(t, member), other: testutil.Token(t, other)}
	a.ws = testutil.CreateWorkspace(t, s.App, member, "Team")
	a.otherWS = testutil.CreateWorkspace(t, s.App, other, "Elsewhere")
	a.album = a.newAlbum(a.ws, "Lisbon", `{"version":1,"kind":"manual","sort":"manual"}`)
	return a
}

func (a *api) newAlbum(ws *core.Record, name, doc string) string {
	a.t.Helper()
	it := testutil.CreateItem(a.t, a.s.App, ws, "", name, "album")
	if _, err := a.s.App.DB().NewQuery("UPDATE items SET doc = {:d} WHERE id = {:id}").Bind(dbx.Params{"d": doc, "id": it.Id}).Execute(); err != nil {
		a.t.Fatal(err)
	}
	return it.Id
}

func (a *api) photo(ws *core.Record, taken string) string {
	a.t.Helper()
	a.n++
	it := testutil.CreateItem(a.t, a.s.App, ws, "", fmt.Sprintf("p%04d.jpg", a.n), "file")
	if _, err := a.s.App.DB().NewQuery("UPDATE items SET mime = 'image/jpeg', takenAt = {:t}, thumbHash = 'x' WHERE id = {:id}").Bind(dbx.Params{"t": taken, "id": it.Id}).Execute(); err != nil {
		a.t.Fatal(err)
	}
	return it.Id
}

func (a *api) call(method, url, token, body string) (int, map[string]any) {
	a.t.Helper()
	rec := a.s.Do(testutil.Request{Method: method, URL: url, Token: token, Body: body})
	var out map[string]any
	_ = json.Unmarshal(rec.Body.Bytes(), &out)
	return rec.Code, out
}

func (a *api) edit(body string) (int, map[string]any) {
	return a.call("POST", "/api/albums/"+a.album+"/items", a.member, body)
}

func (a *api) ids(url string) ([]string, string) {
	a.t.Helper()
	code, body := a.call("GET", url, a.member, "")
	if code != http.StatusOK {
		a.t.Fatalf("%s: %d %v", url, code, body)
	}
	var ids []string
	for _, it := range body["items"].([]any) {
		ids = append(ids, it.(map[string]any)["id"].(string))
	}
	next, _ := body["nextCursor"].(string)
	return ids, next
}

func jsonIDs(ids ...string) string {
	b, _ := json.Marshal(ids)
	return string(b)
}

func same(t *testing.T, got, want []string) {
	t.Helper()
	if strings.Join(got, ",") != strings.Join(want, ",") {
		t.Errorf("got %v, want %v", got, want)
	}
}

func TestAddAndRemoveAreIdempotentAndCounted(t *testing.T) {
	a := newAPI(t)
	p1, p2, p3 := a.photo(a.ws, "2026-01-01 10:00:00.000Z"), a.photo(a.ws, "2026-01-02 10:00:00.000Z"), a.photo(a.ws, "2026-01-03 10:00:00.000Z")
	code, out := a.edit(`{"add":` + jsonIDs(p1, p2, p3, p1) + `}`)
	if code != 200 || out["added"].(float64) != 3 || out["count"].(float64) != 3 {
		t.Fatalf("add: %d %v", code, out)
	}
	_, out = a.edit(`{"add":` + jsonIDs(p1, p2) + `}`)
	if out["added"].(float64) != 0 || out["count"].(float64) != 3 {
		t.Errorf("adding twice must do nothing: %v", out)
	}
	_, out = a.edit(`{"remove":` + jsonIDs(p2, "nope") + `}`)
	if out["removed"].(float64) != 1 || out["count"].(float64) != 2 {
		t.Errorf("remove: %v", out)
	}
	same(t, firstOf(a.ids("/api/albums/"+a.album+"/items")), []string{p1, p3})
}

func firstOf(ids []string, _ string) []string { return ids }

func TestAddSkipsOtherWorkspacesTrashAndNonMedia(t *testing.T) {
	a := newAPI(t)
	mine := a.photo(a.ws, "2026-01-01 10:00:00.000Z")
	foreign := a.photo(a.otherWS, "2026-01-01 10:00:00.000Z")
	trashed := a.photo(a.ws, "2026-01-02 10:00:00.000Z")
	_, _ = a.s.App.DB().NewQuery("UPDATE items SET deleted = '2026-02-01 00:00:00.000Z' WHERE id = {:i}").Bind(dbx.Params{"i": trashed}).Execute()
	doc := testutil.CreateItem(t, a.s.App, a.ws, "", "notes.txt", "file")
	_, out := a.edit(`{"add":` + jsonIDs(mine, foreign, trashed, doc.Id) + `}`)
	if out["added"].(float64) != 1 {
		t.Errorf("only the live photo of this workspace counts: %v", out)
	}
	if code, _ := a.call("POST", "/api/albums/"+a.album+"/items", a.other, `{"add":[]}`); code != http.StatusForbidden {
		t.Errorf("a member of another workspace: %d", code)
	}
	if code, _ := a.call("GET", "/api/albums/"+a.album+"/items", "", ""); code != http.StatusUnauthorized {
		t.Errorf("anonymous: %d", code)
	}
}

func TestAtMost5000IdsPerRequest(t *testing.T) {
	a := newAPI(t)
	ids := make([]string, 5001)
	for i := range ids {
		ids[i] = fmt.Sprintf("id%05d", i)
	}
	if code, _ := a.edit(`{"add":` + jsonIDs(ids...) + `}`); code != http.StatusBadRequest {
		t.Errorf("5001 ids: %d", code)
	}
	if code, _ := a.edit(`{"add":` + jsonIDs(ids[:5000]...) + `}`); code != http.StatusOK {
		t.Errorf("5000 unknown ids are skipped, not refused: %d", code)
	}
}

func TestManualOrderAndMoveBefore(t *testing.T) {
	a := newAPI(t)
	var p []string
	for i := 0; i < 5; i++ {
		p = append(p, a.photo(a.ws, fmt.Sprintf("2026-01-0%d 10:00:00.000Z", i+1)))
	}
	a.edit(`{"add":` + jsonIDs(p...) + `}`)
	same(t, firstOf(a.ids("/api/albums/"+a.album+"/items")), p) // sort=manual from the document

	a.edit(`{"moveBefore":{"id":"` + p[4] + `","before":"` + p[1] + `"}}`)
	same(t, firstOf(a.ids("/api/albums/"+a.album+"/items")), []string{p[0], p[4], p[1], p[2], p[3]})
	a.edit(`{"moveBefore":{"id":"` + p[2] + `","before":"` + p[0] + `"}}`) // to the front
	same(t, firstOf(a.ids("/api/albums/"+a.album+"/items")), []string{p[2], p[0], p[4], p[1], p[3]})
	a.edit(`{"moveBefore":{"id":"` + p[2] + `","before":""}}`) // to the end
	same(t, firstOf(a.ids("/api/albums/"+a.album+"/items")), []string{p[0], p[4], p[1], p[3], p[2]})
	if code, _ := a.edit(`{"moveBefore":{"id":"` + p[0] + `","before":"nope"}}`); code != http.StatusBadRequest {
		t.Errorf("moving before a non-member: %d", code)
	}

	// Squeezing one photo between the same two neighbours again and again renumbers instead of losing the order.
	for i := 0; i < 60; i++ {
		a.edit(`{"moveBefore":{"id":"` + p[3] + `","before":"` + p[1] + `"}}`)
		a.edit(`{"moveBefore":{"id":"` + p[1] + `","before":"` + p[3] + `"}}`)
	}
	got := firstOf(a.ids("/api/albums/" + a.album + "/items"))
	if len(got) != 5 {
		t.Errorf("lost photos: %v", got)
	}
}

func TestSortsAndCursors(t *testing.T) {
	a := newAPI(t)
	var p []string
	for i := 0; i < 7; i++ {
		p = append(p, a.photo(a.ws, fmt.Sprintf("2026-01-%02d 10:00:00.000Z", 10-i))) // later photos are older
	}
	a.edit(`{"add":` + jsonIDs(p...) + `}`)
	collect := func(sort string) []string {
		var all []string
		cursor := ""
		for pages := 0; pages < 10; pages++ {
			ids, next := a.ids("/api/albums/" + a.album + "/items?limit=3&sort=" + sort + "&cursor=" + cursor)
			all = append(all, ids...)
			if next == "" {
				break
			}
			cursor = next
		}
		return all
	}
	same(t, collect("taken"), p) // newest capture first
	// An album past the threshold takes the other path (the media index walk); the pages are the same.
	was := albums.TakenWalkMembers
	albums.TakenWalkMembers = 2
	same(t, collect("taken"), p)
	// Members older than the walk's window: newer photos that are not members fill it, the page falls back to sorting.
	for i := 0; i < 6; i++ {
		a.photo(a.ws, fmt.Sprintf("2026-02-%02d 10:00:00.000Z", i+1))
	}
	window := albums.TakenWalkWindow
	albums.TakenWalkWindow = 3
	same(t, collect("taken"), p)
	albums.TakenWalkWindow = window
	albums.TakenWalkMembers = was
	rev := make([]string, len(p))
	for i, id := range p {
		rev[len(p)-1-i] = id
	}
	same(t, collect("added"), rev) // last added first
	same(t, collect("manual"), p)
	if code, _ := a.call("GET", "/api/albums/"+a.album+"/items?sort=bogus", a.member, ""); code != http.StatusBadRequest {
		t.Errorf("bad sort: %d", code)
	}
	if code, _ := a.call("GET", "/api/albums/"+a.album+"/items?cursor=!!", a.member, ""); code != http.StatusBadRequest {
		t.Errorf("bad cursor: %d", code)
	}
}

func TestTrashedPhotosDropOutAndReturnOnRestore(t *testing.T) {
	a := newAPI(t)
	p1, p2 := a.photo(a.ws, "2026-01-01 10:00:00.000Z"), a.photo(a.ws, "2026-01-02 10:00:00.000Z")
	a.edit(`{"add":` + jsonIDs(p1, p2) + `}`)
	_, _ = a.s.App.DB().NewQuery("UPDATE items SET deleted = '2026-02-01 00:00:00.000Z' WHERE id = {:i}").Bind(dbx.Params{"i": p1}).Execute()
	same(t, firstOf(a.ids("/api/albums/"+a.album+"/items")), []string{p2})
	_, body := a.call("GET", "/api/albums/counts?workspace="+a.ws.Id, a.member, "")
	if body["counts"].(map[string]any)[a.album].(map[string]any)["count"].(float64) != 1 {
		t.Errorf("counts: %v", body)
	}
	_, _ = a.s.App.DB().NewQuery("UPDATE items SET deleted = '' WHERE id = {:i}").Bind(dbx.Params{"i": p1}).Execute()
	same(t, firstOf(a.ids("/api/albums/"+a.album+"/items")), []string{p1, p2})
}

func TestSmartAlbumEvaluatesAndRefusesEdits(t *testing.T) {
	a := newAPI(t)
	beach := a.photo(a.ws, "2026-01-01 10:00:00.000Z")
	_, _ = a.s.App.DB().NewQuery("UPDATE items SET name = 'beach.jpg' WHERE id = {:i}").Bind(dbx.Params{"i": beach}).Execute()
	a.photo(a.ws, "2026-01-02 10:00:00.000Z")
	rules := `{"version":1,"show":["photo"],"scope":{"kind":"workspace"},"root":{"op":"all","rules":[{"field":"name","op":"contains","value":"beach"}]},` +
		`"display":{"view":"grid","groupBy":"none","sortBy":"taken","sortDir":"desc"},"placement":{"sidebar":false,"rail":false,"home":false,"today":false,"badge":"quiet"}}`
	smartAlbum := a.newAlbum(a.ws, "Beach", `{"version":1,"kind":"smart","rules":`+rules+`}`)
	code, body := a.call("GET", "/api/albums/"+smartAlbum+"/items", a.member, "")
	if code != 200 || len(body["items"].([]any)) != 1 || body["items"].([]any)[0].(map[string]any)["id"] != beach || body["kind"] != "smart" {
		t.Fatalf("smart album: %d %v", code, body)
	}
	if code, _ := a.call("POST", "/api/albums/"+smartAlbum+"/items", a.member, `{"add":["x"]}`); code != http.StatusBadRequest {
		t.Errorf("a smart album refuses manual edits: %d", code)
	}
	_, body = a.call("GET", "/api/albums/counts?workspace="+a.ws.Id+"&ids="+smartAlbum, a.member, "")
	if body["counts"].(map[string]any)[smartAlbum].(map[string]any)["count"].(float64) != 1 {
		t.Errorf("smart count: %v", body)
	}
}

func TestCoverMustBeAMember(t *testing.T) {
	a := newAPI(t)
	in, out := a.photo(a.ws, "2026-01-01 10:00:00.000Z"), a.photo(a.ws, "2026-01-02 10:00:00.000Z")
	a.edit(`{"add":` + jsonIDs(in) + `}`)
	if code, _ := a.call("POST", "/api/albums/"+a.album+"/cover", a.member, `{"item":"`+out+`"}`); code != http.StatusBadRequest {
		t.Errorf("a non-member cover: %d", code)
	}
	if code, _ := a.call("POST", "/api/albums/"+a.album+"/cover", a.member, `{"item":"`+in+`"}`); code != http.StatusOK {
		t.Fatalf("cover: %d", code)
	}
	var doc string
	_ = a.s.App.DB().NewQuery("SELECT doc FROM items WHERE id = {:i}").Bind(dbx.Params{"i": a.album}).Row(&doc)
	if !strings.Contains(doc, `"cover":"`+in+`"`) {
		t.Errorf("doc = %s", doc)
	}
}

func TestForItemListsLiveAlbums(t *testing.T) {
	a := newAPI(t)
	p := a.photo(a.ws, "2026-01-01 10:00:00.000Z")
	second := a.newAlbum(a.ws, "Trip", `{"version":1,"kind":"manual","sort":"taken"}`)
	a.edit(`{"add":` + jsonIDs(p) + `}`)
	a.call("POST", "/api/albums/"+second+"/items", a.member, `{"add":`+jsonIDs(p)+`}`)
	_, body := a.call("GET", "/api/albums/for-item?item="+p, a.member, "")
	if len(body["albums"].([]any)) != 2 {
		t.Errorf("for-item: %v", body)
	}
	_, _ = a.s.App.DB().NewQuery("UPDATE items SET deleted = '2026-02-01 00:00:00.000Z' WHERE id = {:i}").Bind(dbx.Params{"i": second}).Execute()
	_, body = a.call("GET", "/api/albums/for-item?item="+p, a.member, "")
	if len(body["albums"].([]any)) != 1 {
		t.Errorf("a trashed album is not listed: %v", body)
	}
	if code, _ := a.call("GET", "/api/albums/for-item?item="+p, a.other, ""); code != http.StatusForbidden {
		t.Errorf("outsider: %d", code)
	}
}

func rows(a *api, where string, params dbx.Params) int {
	var n int
	if err := a.s.App.DB().NewQuery("SELECT COUNT(*) FROM album_items WHERE " + where).Bind(params).Row(&n); err != nil {
		a.t.Fatal(err)
	}
	return n
}

func TestCopyDuplicatesRowsAndPurgeCleansUp(t *testing.T) {
	a := newAPI(t)
	p1, p2 := a.photo(a.ws, "2026-01-01 10:00:00.000Z"), a.photo(a.ws, "2026-01-02 10:00:00.000Z")
	a.edit(`{"add":` + jsonIDs(p1, p2) + `}`)
	user := a.userID("m@example.com")
	created, err := items.Copy(a.s.App, user, []string{a.album}, "")
	if err != nil || len(created) != 1 {
		t.Fatalf("copy: %v %v", created, err)
	}
	if n := rows(a, "album = {:a}", dbx.Params{"a": created[0]}); n != 2 {
		t.Errorf("the copy holds %d rows, want 2", n)
	}
	if n := rows(a, "album = {:a}", dbx.Params{"a": a.album}); n != 2 {
		t.Errorf("the original lost rows: %d", n)
	}

	// Trash the original album and purge it: its rows go, the copy and the photos stay.
	if code, _ := a.call("DELETE", "/api/items/"+a.album, a.member, ""); code >= 300 {
		t.Fatalf("trash the album: %d", code)
	}
	if _, err := items.PurgeExpired(a.s.App, "2999-01-01 00:00:00.000Z"); err != nil {
		t.Fatal(err)
	}
	if n := rows(a, "album = {:a}", dbx.Params{"a": a.album}); n != 0 {
		t.Errorf("purged album still has %d rows", n)
	}
	if n := rows(a, "album = {:a}", dbx.Params{"a": created[0]}); n != 2 {
		t.Errorf("the copy lost rows: %d", n)
	}
	// Purging a photo removes it from every album.
	if code, _ := a.call("DELETE", "/api/items/"+p1, a.member, ""); code >= 300 {
		t.Fatalf("trash the photo: %d", code)
	}
	if _, err := items.PurgeExpired(a.s.App, "2999-01-01 00:00:00.000Z"); err != nil {
		t.Fatal(err)
	}
	if n := rows(a, "item = {:i}", dbx.Params{"i": p1}); n != 0 {
		t.Errorf("a purged photo is still in %d albums", n)
	}
}

func (a *api) userID(email string) string {
	var id string
	_ = a.s.App.DB().NewQuery("SELECT id FROM users WHERE email = {:e}").Bind(dbx.Params{"e": email}).Row(&id)
	return id
}

func TestAlbumDocumentIsValidatedAndPublicLinksRefused(t *testing.T) {
	a := newAPI(t)
	create := func(doc string) int {
		code, _ := a.call("POST", "/api/collections/items/records", a.member,
			`{"workspace":"`+a.ws.Id+`","type":"album","name":"X.dalbum","parent":"","doc":`+doc+`}`)
		return code
	}
	if code := create(`{"version":1,"kind":"manual","sort":"taken"}`); code != http.StatusOK {
		t.Errorf("a manual album: %d", code)
	}
	for _, bad := range []string{
		`{"version":1,"kind":"manual","sort":"sideways"}`,
		`{"version":2,"kind":"manual","sort":"taken"}`,
		`{"version":1,"kind":"smart"}`,
		`{"version":1,"kind":"manual","sort":"taken","rules":{}}`,
		`{"version":1,"kind":"manual","sort":"taken","extra":1}`,
	} {
		if code := create(bad); code != http.StatusBadRequest {
			t.Errorf("%s: %d", bad, code)
		}
	}
	// A smart album shows photos only.
	notPhotos := `{"version":1,"kind":"smart","rules":{"version":1,"show":["task"],"scope":{"kind":"workspace"},"root":{"op":"all","rules":[]},"display":{"view":"list","groupBy":"none","sortBy":"modified","sortDir":"desc"},"placement":{"sidebar":false,"rail":false,"home":false,"today":false,"badge":"quiet"}}}`
	if code := create(notPhotos); code != http.StatusBadRequest {
		t.Errorf("a smart album that shows tasks: %d", code)
	}
}

func TestQueryPlansUseTheAlbumIndexes(t *testing.T) {
	a := newAPI(t)
	params := dbx.Params{"album": "a", "ws": "w", "item": "i", "key": 1.0, "after": "x", "limit": 121}
	check := func(name, query, index, seek string) {
		plan := testutil.ExplainPlan(t, a.s.App, query, params)
		if !strings.Contains(plan, index) || !strings.Contains(plan, seek) {
			t.Errorf("%s: expected %s with %s:\n%s", name, index, seek, plan)
		}
		if strings.Contains(plan, "SCAN album_items") {
			t.Errorf("%s: scans album_items:\n%s", name, plan)
		}
	}
	check("a manual page", "SELECT a.item FROM album_items a JOIN items i ON i.id = a.item WHERE a.album = {:album} AND (a.`order`, a.item) > ({:key}, {:after}) AND i.deleted = '' ORDER BY a.`order`, a.item LIMIT {:limit}",
		"idx_album_items_order", "album=?")
	check("for-item", "SELECT a.album FROM album_items a WHERE a.workspace = {:ws} AND a.item = {:item}", "idx_album_items_item", "workspace=?")
	check("membership", "SELECT 1 FROM album_items WHERE album = {:album} AND item = {:item}", "idx_album_items_unique", "album=?")
	// A big album's "taken" page walks the media index in order and probes the membership: no sort pass, no album scan.
	big := testutil.ExplainPlan(t, a.s.App, "SELECT i.id AS id, i.takenLocal AS k FROM items i WHERE i.workspace = {:ws} AND i.type = 'file' AND (i.mime LIKE 'image/%' OR i.mime LIKE 'video/%') AND i.deleted = '' AND (i.takenLocal, i.id) < ({:key}, {:after}) AND EXISTS (SELECT 1 FROM album_items a WHERE a.album = {:album} AND a.item = i.id) ORDER BY i.takenLocal DESC, i.id DESC LIMIT {:limit}", params)
	if !strings.Contains(big, "idx_items_media_local") || strings.Contains(big, "TEMP B-TREE") {
		t.Errorf("the taken page of a big album uses idx_items_media_local with no sort:\n%s", big)
	}
	plan := testutil.ExplainPlan(t, a.s.App, "SELECT a.item FROM album_items a JOIN items i ON i.id = a.item WHERE a.album = {:album} AND i.deleted = '' ORDER BY a.`order`, a.item LIMIT {:limit}", params)
	if strings.Contains(plan, "TEMP B-TREE") {
		t.Errorf("the manual page needs no sort:\n%s", plan)
	}
}

// The map can be limited to an album: a manual one by its members, a smart one by what its rules match.
func TestMapLimitedToAnAlbum(t *testing.T) {
	a := newAPI(t)
	items.AlbumScope = albums.GeoScope
	t.Cleanup(func() { items.AlbumScope = nil })
	in, out := a.photo(a.ws, "2026-01-01 10:00:00.000Z"), a.photo(a.ws, "2026-01-02 10:00:00.000Z")
	for i, id := range []string{in, out} {
		if _, err := a.s.App.DB().NewQuery("UPDATE items SET lat = {:lat}, lon = -9.1 WHERE id = {:id}").Bind(dbx.Params{"lat": 38.7 + float64(i)*0.5, "id": id}).Execute(); err != nil {
			t.Fatal(err)
		}
	}
	a.edit(`{"add":` + jsonIDs(in) + `}`)
	total := func(album string) float64 {
		code, body := a.call("GET", "/api/media/geo?workspace="+a.ws.Id+"&zoom=2&album="+album, a.member, "")
		if code != http.StatusOK {
			t.Fatalf("geo %s: %d %v", album, code, body)
		}
		return body["total"].(float64)
	}
	if n := total(a.album); n != 1 {
		t.Errorf("manual album: %v photos on the map", n)
	}
	if code, _ := a.call("GET", "/api/media/geo?workspace="+a.ws.Id+"&album="+a.album, a.other, ""); code != http.StatusForbidden {
		t.Errorf("outsider: %d", code)
	}
	if code, _ := a.call("GET", "/api/media/geo?workspace="+a.ws.Id+"&album=nope", a.member, ""); code != http.StatusNotFound {
		t.Errorf("unknown album: %d", code)
	}
	if _, err := a.s.App.DB().NewQuery("UPDATE items SET name = 'lisbon.jpg' WHERE id = {:i}").Bind(dbx.Params{"i": out}).Execute(); err != nil {
		t.Fatal(err)
	}
	rules := `{"version":1,"show":["photo"],"scope":{"kind":"workspace"},"root":{"op":"all","rules":[{"field":"name","op":"contains","value":"lisbon"}]},` +
		`"display":{"view":"grid","groupBy":"none","sortBy":"taken","sortDir":"desc"},"placement":{"sidebar":false,"rail":false,"home":false,"today":false,"badge":"quiet"}}`
	smart := a.newAlbum(a.ws, "Named", `{"version":1,"kind":"smart","rules":`+rules+`}`)
	if n := total(smart); n != 1 {
		t.Errorf("smart album: %v photos on the map", n)
	}
}
