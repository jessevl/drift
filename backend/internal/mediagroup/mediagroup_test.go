// @file mediagroup_test.go
// @description Tests live-photo and burst pairing: the video of a live photo is hidden when its still arrives, in either order, and the month counters move by a delta each time; a burst shows exactly one member and keeps a chosen cover; leaving a group restores the member.
package mediagroup_test

import (
	"encoding/json"
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/mediagroup"
	"drift/internal/testutil"
)

type env struct {
	t   *testing.T
	app core.App
	ws  *core.Record
}

func newEnv(t *testing.T) *env {
	app := testutil.NewApp(t)
	user := testutil.CreateUser(t, app, "a@example.com")
	return &env{t: t, app: app, ws: testutil.CreateWorkspace(t, app, user, "Team")}
}

// photo creates a media file with its extracted group key already in meta (what the extract job leaves).
func (e *env) photo(name, mime, taken string, group map[string]any) string {
	e.t.Helper()
	rec := testutil.CreateItem(e.t, e.app, e.ws, "", name, "file")
	meta := map[string]any{"gx": 1}
	if group != nil {
		meta["group"] = group
	}
	raw, _ := json.Marshal(meta)
	if _, err := e.app.DB().NewQuery("UPDATE items SET mime = {:m}, takenAt = {:t}, size = 100, meta = {:meta} WHERE id = {:id}").
		Bind(dbx.Params{"m": mime, "t": taken, "meta": string(raw), "id": rec.Id}).Execute(); err != nil {
		e.t.Fatal(err)
	}
	return rec.Id
}

func (e *env) sync(id string) {
	e.t.Helper()
	if _, err := mediagroup.Sync(e.app, id); err != nil {
		e.t.Fatal(err)
	}
}

func (e *env) hidden(id string) bool {
	var h int
	if err := e.app.DB().NewQuery("SELECT timelineHidden FROM items WHERE id = {:id}").Bind(dbx.Params{"id": id}).Row(&h); err != nil {
		e.t.Fatal(err)
	}
	return h == 1
}

func (e *env) counted(class string) int {
	var n int
	err := e.app.DB().NewQuery("SELECT COALESCE(SUM(n), 0) FROM media_months WHERE workspace = {:ws} AND cls = {:c}").Bind(dbx.Params{"ws": e.ws.Id, "c": class}).Row(&n)
	if err != nil {
		e.t.Fatal(err)
	}
	return n
}

var live = map[string]any{"kind": "live", "key": "UUID-1"}

func TestLivePhotoPairsInEitherOrder(t *testing.T) {
	for _, order := range []string{"still first", "video first"} {
		e := newEnv(t)
		still := e.photo("IMG_1.HEIC", "image/heic", "2026-06-01 10:00:00.000Z", live)
		video := e.photo("IMG_1.MOV", "video/quicktime", "2026-06-01 10:00:00.000Z", live)
		if e.counted("photo") != 1 || e.counted("video") != 1 {
			t.Fatalf("%s: counters before pairing: %d photos %d videos", order, e.counted("photo"), e.counted("video"))
		}
		first, second := still, video
		if order == "video first" {
			first, second = video, still
		}
		e.sync(first)
		if e.hidden(still) || e.hidden(video) {
			t.Fatalf("%s: a lone member was hidden", order)
		}
		e.sync(second)
		if e.hidden(still) || !e.hidden(video) {
			t.Fatalf("%s: still hidden=%v video hidden=%v", order, e.hidden(still), e.hidden(video))
		}
		if e.counted("photo") != 1 || e.counted("video") != 0 {
			t.Errorf("%s: after pairing %d photos %d videos, want 1 and 0", order, e.counted("photo"), e.counted("video"))
		}
		e.sync(second) // idempotent
		if e.counted("video") != 0 {
			t.Errorf("%s: a second sync moved the counters", order)
		}
		// Losing the key (a new version without it) brings the video back.
		if _, err := e.app.DB().NewQuery("UPDATE items SET meta = json_remove(meta, '$.group') WHERE id = {:id}").Bind(dbx.Params{"id": video}).Execute(); err != nil {
			t.Fatal(err)
		}
		e.sync(video)
		if e.hidden(video) || e.counted("video") != 1 {
			t.Errorf("%s: video hidden=%v after leaving, %d videos counted", order, e.hidden(video), e.counted("video"))
		}
	}
}

func TestBurstShowsOneMemberAndKeepsTheChosenCover(t *testing.T) {
	e := newEnv(t)
	frame := func(n string, cover bool) string {
		return e.photo("f"+n+".jpg", "image/jpeg", "2026-06-01 10:00:0"+n+".000Z", map[string]any{"kind": "burst", "key": "B1", "cover": cover})
	}
	a, b, c := frame("1", false), frame("2", false), frame("3", false)
	for _, id := range []string{a, b, c} {
		e.sync(id)
	}
	shown := 0
	for _, id := range []string{a, b, c} {
		if !e.hidden(id) {
			shown++
		}
	}
	if shown != 1 || e.hidden(a) {
		t.Fatalf("%d members shown, first hidden=%v; want only the first shown", shown, e.hidden(a))
	}
	if e.counted("photo") != 1 {
		t.Errorf("%d photos counted for one burst", e.counted("photo"))
	}
	if err := mediagroup.MakeCover(e.app, c); err != nil {
		t.Fatal(err)
	}
	if !e.hidden(a) || e.hidden(c) || e.counted("photo") != 1 {
		t.Errorf("after Make cover: a hidden=%v c hidden=%v photos=%d", e.hidden(a), e.hidden(c), e.counted("photo"))
	}
	e.sync(a) // a later sync keeps the choice
	if e.hidden(c) {
		t.Error("a sync took the chosen cover away")
	}
	// A frame the camera named as the cover wins when it arrives later.
	d := frame("4", true)
	e.sync(d)
	if e.hidden(d) || !e.hidden(c) {
		t.Errorf("camera cover d hidden=%v, c hidden=%v", e.hidden(d), e.hidden(c))
	}
}
