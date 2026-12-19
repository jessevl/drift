// @file counts_test.go
// @description GET /api/albums/counts sizes: bytes and videos of manual and smart albums, a trashed member left out, capped albums (counts and sums stop at the cap), and the query plan of the manual figures (idx_album_items_unique).
package albums_test

import (
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/albums"
	"drift/internal/testutil"
)

func (a *api) sized(id, mime string, size int) {
	a.t.Helper()
	if _, err := a.s.App.DB().NewQuery("UPDATE items SET mime = {:m}, size = {:s} WHERE id = {:i}").Bind(dbx.Params{"m": mime, "s": size, "i": id}).Execute(); err != nil {
		a.t.Fatal(err)
	}
}

func (a *api) figures(album string) map[string]any {
	a.t.Helper()
	code, body := a.call("GET", "/api/albums/counts?workspace="+a.ws.Id+"&ids="+album, a.member, "")
	if code != 200 {
		a.t.Fatalf("counts: %d %v", code, body)
	}
	return body["counts"].(map[string]any)[album].(map[string]any)
}

func TestManualAlbumFiguresHaveBytesAndVideos(t *testing.T) {
	a := newAPI(t)
	p1, p2, p3 := a.photo(a.ws, "2026-01-01 10:00:00.000Z"), a.photo(a.ws, "2026-01-02 10:00:00.000Z"), a.photo(a.ws, "2026-01-03 10:00:00.000Z")
	a.sized(p1, "image/jpeg", 1000)
	a.sized(p2, "video/mp4", 5000)
	a.sized(p3, "image/jpeg", 200)
	a.edit(`{"add":` + jsonIDs(p1, p2, p3) + `}`)
	f := a.figures(a.album)
	if f["count"].(float64) != 3 || f["bytes"].(float64) != 6200 || f["videos"].(float64) != 1 || f["capped"].(bool) {
		t.Errorf("figures = %v", f)
	}
	// A trashed member is left out of all three figures.
	_, _ = a.s.App.DB().NewQuery("UPDATE items SET deleted = '2026-02-01 00:00:00.000Z' WHERE id = {:i}").Bind(dbx.Params{"i": p2}).Execute()
	f = a.figures(a.album)
	if f["count"].(float64) != 2 || f["bytes"].(float64) != 1200 || f["videos"].(float64) != 0 {
		t.Errorf("with a trashed video: %v", f)
	}
	// An empty album is zeros, not absent.
	empty := a.newAlbum(a.ws, "Empty", `{"version":1,"kind":"manual","sort":"manual"}`)
	f = a.figures(empty)
	if f["count"].(float64) != 0 || f["bytes"].(float64) != 0 || f["videos"].(float64) != 0 {
		t.Errorf("empty = %v", f)
	}
}

func TestSmartAlbumFiguresHaveBytesAndVideos(t *testing.T) {
	a := newAPI(t)
	img, clip, gone, other := a.photo(a.ws, "2026-01-01 10:00:00.000Z"), a.photo(a.ws, "2026-01-02 10:00:00.000Z"), a.photo(a.ws, "2026-01-03 10:00:00.000Z"), a.photo(a.ws, "2026-01-04 10:00:00.000Z")
	for id, v := range map[string]struct {
		name, mime string
		size       int
	}{img: {"beach1.jpg", "image/jpeg", 1000}, clip: {"beach2.mp4", "video/mp4", 5000}, gone: {"beach3.jpg", "image/jpeg", 700}, other: {"city.jpg", "image/jpeg", 40}} {
		if _, err := a.s.App.DB().NewQuery("UPDATE items SET name = {:n}, mime = {:m}, size = {:s} WHERE id = {:i}").Bind(dbx.Params{"n": v.name, "m": v.mime, "s": v.size, "i": id}).Execute(); err != nil {
			t.Fatal(err)
		}
	}
	_, _ = a.s.App.DB().NewQuery("UPDATE items SET deleted = '2026-02-01 00:00:00.000Z' WHERE id = {:i}").Bind(dbx.Params{"i": gone}).Execute()
	smart := a.newAlbum(a.ws, "Beach", smartDoc("beach"))
	f := a.figures(smart)
	if f["count"].(float64) != 2 || f["bytes"].(float64) != 6000 || f["videos"].(float64) != 1 || f["capped"].(bool) {
		t.Errorf("smart figures = %v", f)
	}
}

func smartDoc(contains string) string {
	rules := `{"version":1,"show":["photo"],"scope":{"kind":"workspace"},"root":{"op":"all","rules":[{"field":"name","op":"contains","value":"` + contains + `"}]},` +
		`"display":{"view":"grid","groupBy":"none","sortBy":"taken","sortDir":"desc"},"placement":{"sidebar":false,"rail":false,"home":false,"today":false,"badge":"quiet"}}`
	return `{"version":1,"kind":"smart","rules":` + rules + `}`
}

// bulk inserts n photos named <prefix>N.jpg of size bytes each in the workspace, and returns their ids' prefix.
func (a *api) bulk(prefix string, n, size int) {
	a.t.Helper()
	_, err := a.s.App.DB().NewQuery(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < {:n})
		INSERT INTO items (id, created, updated, workspace, type, parent, name, path, ` + "`order`" + `, size, mime, currentVersion, doc, docText, excerpt, nativeCount, lazyCount, deleted, deletedRoot, hidden)
		SELECT {:prefix} || i, '2026-01-01 00:00:00.000Z', '2026-01-01 00:00:00.000Z', {:ws}, 'file', '', {:prefix} || i || '.jpg', {:prefix} || i || '.jpg', 0, {:size}, 'image/jpeg', '', '', '', '', 0, 0, '', '', 0 FROM n`).
		Bind(dbx.Params{"n": n, "prefix": prefix, "ws": a.ws.Id, "size": size}).Execute()
	if err != nil {
		a.t.Fatal(err)
	}
}

func TestCappedAlbumFiguresStopAtTheCap(t *testing.T) {
	a := newAPI(t)
	// A smart album over 1,050 photos reads 1,000 of them: the figures are lower bounds, like the count.
	a.bulk("cap", albums.SmartCountCap+50, 10)
	f := a.figures(a.newAlbum(a.ws, "Cap", smartDoc("cap")))
	if f["count"].(float64) != albums.SmartCountCap || !f["capped"].(bool) || f["bytes"].(float64) != float64(albums.SmartCountCap*10) {
		t.Errorf("capped smart album = %v", f)
	}
	// A manual album of cap+1 members counts cap, and the extra one stays out of the sums.
	a.bulk("man", albums.ManualCountCap+1, 3)
	if _, err := a.s.App.DB().NewQuery("INSERT INTO album_items (workspace, album, item, `order`, created) SELECT workspace, {:a}, id, 0, created FROM items WHERE name LIKE 'man%'").
		Bind(dbx.Params{"a": a.album}).Execute(); err != nil {
		t.Fatal(err)
	}
	f = a.figures(a.album)
	if f["count"].(float64) != albums.ManualCountCap || !f["capped"].(bool) || f["bytes"].(float64) != float64(albums.ManualCountCap*3) {
		t.Errorf("capped manual album = %v", f)
	}
}

func TestAlbumFiguresQueryPlan(t *testing.T) {
	a := newAPI(t)
	plan := testutil.ExplainPlan(t, a.s.App, `SELECT COUNT(*) AS n, COALESCE(SUM(CASE WHEN rn <= {:cap} THEN size END), 0), COALESCE(SUM(CASE WHEN rn <= {:cap} THEN video END), 0)
		FROM (SELECT i.size AS size, i.mime LIKE 'video/%' AS video, ROW_NUMBER() OVER (ORDER BY a.item) AS rn
			FROM album_items a JOIN items i ON i.id = a.item WHERE a.album = {:album} AND i.deleted = '' ORDER BY a.item LIMIT {:limit})`,
		dbx.Params{"album": "a", "cap": albums.ManualCountCap, "limit": albums.ManualCountCap + 1})
	if !strings.Contains(plan, "idx_album_items_unique") || !strings.Contains(plan, "album=?") || strings.Contains(plan, "SCAN album_items") || strings.Contains(plan, "SCAN a") {
		t.Errorf("expected a seek on idx_album_items_unique:\n%s", plan)
	}
}
