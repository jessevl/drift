// @file media_months_test.go
// @description Tests the per-month photo counters (`media_months`, migration 022): every write path that moves a photo in or out of a month changes the counters by a delta, and after each one they equal a recount.
package items

import (
	"fmt"
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/types"
)

// recount computes what media_months must hold, straight from the items (a grouped scan, one class at a time).
func (w *world) recount() map[string]string {
	w.t.Helper()
	want := map[string]string{}
	classes := map[string]string{
		"photo":  "mime LIKE 'image/%'",
		"video":  "mime LIKE 'video/%'",
		"screen": "mime LIKE 'image/%' AND json_extract(meta, '$.screenshot') = 1",
	}
	for cls, cond := range classes {
		var rows []struct {
			Workspace string `db:"workspace"`
			Month     string `db:"month"`
			N         int    `db:"n"`
			Bytes     int64  `db:"bytes"`
		}
		base := "FROM items WHERE type = 'file' AND deleted = '' AND hidden = 0 AND (mime LIKE 'image/%' OR mime LIKE 'video/%') AND " + cond
		if err := w.app.DB().NewQuery("SELECT workspace, substr(takenAt, 1, 7) AS month, COUNT(*) AS n, SUM(size) AS bytes " + base + " GROUP BY workspace, month").All(&rows); err != nil {
			w.t.Fatal(err)
		}
		for _, r := range rows {
			var cover string
			if err := w.app.DB().NewQuery("SELECT id " + base + " AND workspace = {:ws} AND substr(takenAt, 1, 7) = {:m} ORDER BY takenAt DESC, id DESC LIMIT 1").
				Bind(dbx.Params{"ws": r.Workspace, "m": r.Month}).Row(&cover); err != nil {
				w.t.Fatal(err)
			}
			want[fmt.Sprintf("%s/%s", cls, r.Month)] = fmt.Sprintf("%d %d %s", r.N, r.Bytes, cover)
		}
	}
	return want
}

// counters reads media_months in the same shape as recount.
func (w *world) counters() map[string]string {
	w.t.Helper()
	var rows []struct {
		Cls   string `db:"cls"`
		Month string `db:"month"`
		N     int    `db:"n"`
		Bytes int64  `db:"bytes"`
		Cover string `db:"cover"`
	}
	if err := w.app.DB().NewQuery("SELECT cls, month, n, bytes, cover FROM media_months").All(&rows); err != nil {
		w.t.Fatal(err)
	}
	got := map[string]string{}
	for _, r := range rows {
		got[fmt.Sprintf("%s/%s", r.Cls, r.Month)] = fmt.Sprintf("%d %d %s", r.N, r.Bytes, r.Cover)
	}
	return got
}

// consistent fails when the counters differ from a recount.
func (w *world) consistent(step string) {
	w.t.Helper()
	want, got := w.recount(), w.counters()
	for k, v := range want {
		if got[k] != v {
			w.t.Errorf("%s: %s counter = %q, recount = %q", step, k, got[k], v)
		}
	}
	for k, v := range got {
		if _, ok := want[k]; !ok {
			w.t.Errorf("%s: %s counter %q has no photos behind it", step, k, v)
		}
	}
}

func (w *world) exec(sql string, params dbx.Params) {
	w.t.Helper()
	if _, err := w.app.DB().NewQuery(sql).Bind(params).Execute(); err != nil {
		w.t.Fatal(err)
	}
}

func TestMediaMonthCountersFollowEveryWritePath(t *testing.T) {
	w := newWorld(t)
	w.consistent("empty")

	// Create: through a record save, with the mime and date set by a later job write.
	a := w.media("", "a.jpg", "image/jpeg", "2026-08-03 10:00:00.000Z")
	b := w.media("", "b.jpg", "image/jpeg", "2026-08-09 10:00:00.000Z")
	c := w.media("", "c.jpg", "image/png", "2026-08-09 10:00:00.000Z") // a tie on the capture time with b
	v := w.media("", "v.mp4", "video/mp4", "2026-08-20 10:00:00.000Z")
	w.media("", "later.jpg", "image/jpeg", "2026-09-01 10:00:00.000Z")
	w.media("", "doc.pdf", "application/pdf", "2026-08-01 10:00:00.000Z")
	w.consistent("created")
	// Sizes that differ, so a wrong delta shows in the byte totals.
	w.exec("UPDATE items SET size = 1000 + (abs(random()) % 90000) WHERE type = 'file'", nil)
	w.consistent("sizes set")
	w.exec("UPDATE items SET size = size + 4096 WHERE id = {:id}", dbx.Params{"id": a})
	w.consistent("file replaced by a larger one")
	if got := w.counters(); len(got) != 3 || got["photo/2026-08"][:2] != "3 " {
		t.Fatalf("counters after creating = %v", got)
	}

	// The cover is the newest photo of the month, and a tie goes to the larger id.
	w.exec("UPDATE items SET takenAt = {:t} WHERE id = {:id}", dbx.Params{"t": "2026-08-09 10:00:00.000Z", "id": b})
	w.consistent("same date again")

	// Taken date change: moves the photo to another month; the cover of the old month falls back.
	w.exec("UPDATE items SET takenAt = {:t} WHERE id = {:id}", dbx.Params{"t": "2026-07-15 08:00:00.000Z", "id": b})
	w.consistent("date moved to July")
	w.exec("UPDATE items SET takenAt = {:t} WHERE id = {:id}", dbx.Params{"t": "2026-08-31 23:00:00.000Z", "id": a})
	w.consistent("older photo became the August cover")

	// Meta change: the screenshot mark adds and removes the photo from the screenshot class.
	w.exec(`UPDATE items SET meta = '{"screenshot":1}' WHERE id = {:id}`, dbx.Params{"id": c})
	w.consistent("marked as screenshot")
	w.exec(`UPDATE items SET meta = '{"width":10}' WHERE id = {:id}`, dbx.Params{"id": c})
	w.consistent("screenshot mark removed")
	w.exec(`UPDATE items SET meta = '{"screenshot":1}' WHERE id IN ({:a}, {:b})`, dbx.Params{"a": a, "b": b})
	w.consistent("two screenshots")

	// Mime change: an image that turns out to be a video.
	w.exec("UPDATE items SET mime = 'video/mp4' WHERE id = {:id}", dbx.Params{"id": c})
	w.consistent("image became video")

	// Hidden files (WebDAV junk) are not counted.
	w.exec("UPDATE items SET hidden = 1 WHERE id = {:id}", dbx.Params{"id": v})
	w.consistent("hidden")
	w.exec("UPDATE items SET hidden = 0 WHERE id = {:id}", dbx.Params{"id": v})
	w.consistent("unhidden")

	// Trash and restore of one photo, and of a folder holding photos (one statement marks the whole subtree).
	if _, err := SoftDelete(w.app, a); err != nil {
		t.Fatal(err)
	}
	w.consistent("photo trashed")
	if _, err := Restore(w.app, a); err != nil {
		t.Fatal(err)
	}
	w.consistent("photo restored")

	dir := w.add("", "Trip", types.TypeFolder).Id
	sub := w.add(dir, "Day 2", types.TypeFolder).Id
	for i := 0; i < 6; i++ {
		parent := dir
		if i%2 == 1 {
			parent = sub
		}
		w.media(parent, fmt.Sprintf("t%d.jpg", i), "image/jpeg", fmt.Sprintf("2026-08-%02d 12:00:00.000Z", 25+i%5))
	}
	w.consistent("folder filled")
	if _, err := SoftDelete(w.app, dir); err != nil {
		t.Fatal(err)
	}
	w.consistent("folder trashed")
	if _, err := Restore(w.app, dir); err != nil {
		t.Fatal(err)
	}
	w.consistent("folder restored")

	// A folder holding the newest photo of a month (the cover) and a photo trashed on its own before: the folder's
	// trash takes the cover out and the next newest photo steps in; restoring brings back only what went with it.
	top := w.add("", "Top", types.TypeFolder).Id
	inTop := w.media(top, "top1.jpg", "image/jpeg", "2026-11-20 10:00:00.000Z")
	w.media(top, "top2.jpg", "image/jpeg", "2026-11-10 10:00:00.000Z")
	w.media("", "nov.jpg", "image/jpeg", "2026-11-05 10:00:00.000Z")
	w.media(top, "lonely.mp4", "video/mp4", "2026-12-01 10:00:00.000Z")
	if _, err := SoftDelete(w.app, inTop); err != nil {
		t.Fatal(err)
	}
	w.consistent("one photo of a folder trashed")
	if _, err := SoftDelete(w.app, top); err != nil {
		t.Fatal(err)
	}
	w.consistent("folder with the cover and the only December video trashed")
	if _, err := Restore(w.app, top); err != nil {
		t.Fatal(err)
	}
	w.consistent("folder restored, the single photo stays in the trash")
	if _, err := Restore(w.app, inTop); err != nil {
		t.Fatal(err)
	}
	w.consistent("single photo restored")

	// Delete: the purge removes the rows of a trashed photo and of a trashed folder; the last photo of a month
	// takes its counter row with it.
	if _, err := SoftDelete(w.app, b); err != nil {
		t.Fatal(err)
	}
	if err := PurgeRoot(w.app, b); err != nil {
		t.Fatal(err)
	}
	w.consistent("photo purged")
	if _, err := SoftDelete(w.app, dir); err != nil {
		t.Fatal(err)
	}
	if n, err := EmptyTrash(w.app, w.ws.Id); err != nil || n != 1 {
		t.Fatalf("empty trash: %d %v", n, err)
	}
	w.consistent("folder purged")

	// Move changes nothing the counters see.
	other := w.add("", "Other", types.TypeFolder).Id
	before := w.counters()
	if _, err := Move(w.app, w.user.Id, []string{a}, other, ConflictSuffix); err != nil {
		t.Fatal(err)
	}
	w.consistent("moved")
	for k, v := range w.counters() {
		if before[k] != v {
			t.Errorf("a move changed %s from %q to %q", k, before[k], v)
		}
	}
}

func TestMediaSummaryReadsTheCounters(t *testing.T) {
	w := newWorld(t)
	w.timeline()
	shot := w.media("", "shot.png", "image/png", "2026-10-30 10:00:00.000Z")
	w.exec(`UPDATE items SET meta = '{"screenshot":1}' WHERE id = {:id}`, dbx.Params{"id": shot})
	w.media("", "clip.mp4", "video/mp4", "2026-10-31 10:00:00.000Z")
	w.exec("UPDATE items SET size = 1000 + (abs(random()) % 90000) WHERE type = 'file'", nil)
	w.consistent("seeded")

	for _, q := range []MediaQuery{
		{Workspace: w.ws.Id}, {Workspace: w.ws.Id, Kind: "photo"}, {Workspace: w.ws.Id, Kind: "video"}, {Workspace: w.ws.Id, Screenshot: true},
	} {
		s, err := BuildMediaSummary(w.app, q, []string{"2026-10", "2026-08"})
		if err != nil {
			t.Fatal(err)
		}
		// The first page of the timeline in the same filter is the newest photo, which must be the October cover.
		page, err := ListMediaQuery(w.app, MediaQuery{Workspace: q.Workspace, Kind: q.Kind, Screenshot: q.Screenshot, Limit: "1"})
		if err != nil || len(page.Items) != 1 {
			t.Fatalf("%+v: %v", q, err)
		}
		if s.Months[0].Cover == nil || s.Months[0].Cover.ID != page.Items[0].ID {
			t.Errorf("%+v: October cover = %+v, newest = %s", q, s.Months[0].Cover, page.Items[0].ID)
		}
		var direct int
		cond := map[string]string{"": "(mime LIKE 'image/%' OR mime LIKE 'video/%')", "photo": "mime LIKE 'image/%'", "video": "mime LIKE 'video/%'"}[q.Kind]
		if q.Screenshot {
			cond = "mime LIKE 'image/%' AND json_extract(meta, '$.screenshot') = 1"
		}
		if err := w.app.DB().NewQuery("SELECT COUNT(*) FROM items WHERE workspace = {:w} AND type = 'file' AND deleted = '' AND hidden = 0 AND " + cond).Bind(dbx.Params{"w": w.ws.Id}).Row(&direct); err != nil || direct != s.Total {
			t.Errorf("%+v: total %d, direct count %d (%v)", q, s.Total, direct, err)
		}
		var bytes int64
		if err := w.app.DB().NewQuery("SELECT COALESCE(SUM(size), 0) FROM items WHERE workspace = {:w} AND type = 'file' AND deleted = '' AND hidden = 0 AND " + cond).Bind(dbx.Params{"w": w.ws.Id}).Row(&bytes); err != nil || bytes != s.Bytes || bytes == 0 {
			t.Errorf("%+v: summary bytes %d, direct sum %d (%v)", q, s.Bytes, bytes, err)
		}
		if q.Kind == "" && !q.Screenshot {
			var videos int
			if err := w.app.DB().NewQuery("SELECT COUNT(*) FROM items WHERE workspace = {:w} AND type = 'file' AND deleted = '' AND hidden = 0 AND mime LIKE 'video/%'").Bind(dbx.Params{"w": w.ws.Id}).Row(&videos); err != nil || videos != s.Videos {
				t.Errorf("summary videos %d, direct count %d (%v)", s.Videos, videos, err)
			}
		}
	}
}
