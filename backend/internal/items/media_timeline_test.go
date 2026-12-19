// @file media_timeline_test.go
// @description Tests the Photos timeline additions: paging in both directions and from a jump point, the favourites and screenshot filters, the month summary and its cache.
package items

import (
	"fmt"
	"net/http"
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"
)

// timeline seeds 30 photos over three months with same-timestamp ties; newest first is the returned order.
func (w *world) timeline() []string {
	w.t.Helper()
	var ids []string
	for i := 0; i < 30; i++ {
		month := 8 + i/10 // 2026-08, 09, 10
		day := 1 + (i%10)/2*2
		ids = append(ids, w.media("", fmt.Sprintf("p%02d.jpg", i), "image/jpeg", fmt.Sprintf("2026-%02d-%02d 10:00:00.000Z", month, day)))
	}
	return ids
}

func walk(t *testing.T, w *world, q MediaQuery) []ListItem {
	t.Helper()
	var all []ListItem
	for i := 0; i < 100; i++ {
		page, err := ListMediaQuery(w.app, q)
		if err != nil {
			t.Fatal(err)
		}
		all = append(all, page.Items...)
		if page.NextCursor == nil {
			return all
		}
		q.Cursor, q.At = *page.NextCursor, ""
	}
	t.Fatal("paging does not end")
	return nil
}

func TestMediaJumpAndNewerPagesJoinWithoutGapsOrDuplicates(t *testing.T) {
	w := newWorld(t)
	w.timeline()
	base := MediaQuery{Workspace: w.ws.Id, Limit: "4"}
	full := walk(t, w, base)
	if len(full) != 30 {
		t.Fatalf("%d photos, want 30", len(full))
	}

	// Jump to September: the first item is the newest one in or before September.
	jump := base
	jump.At = "2026-09"
	page, err := ListMediaQuery(w.app, jump)
	if err != nil {
		t.Fatal(err)
	}
	if got := page.Items[0].TakenAt[:7]; got != "2026-09" {
		t.Fatalf("a jump to 2026-09 starts in %s", got)
	}
	if page.PrevCursor == nil {
		t.Fatal("October is newer, so the jump page has a prevCursor")
	}
	// A day works as well and does not include later days.
	day := base
	day.At = "2026-09-03"
	dp, _ := ListMediaQuery(w.app, day)
	if dp.Items[0].TakenAt >= "2026-09-04" {
		t.Errorf("a jump to a day starts at %s", dp.Items[0].TakenAt)
	}

	// Walk up from the jump with newer pages, down with older: together they are the whole timeline.
	up := []ListItem{}
	cursor := *page.PrevCursor
	for cursor != "" {
		p, err := ListMediaQuery(w.app, MediaQuery{Workspace: w.ws.Id, Limit: "3", Dir: "newer", Cursor: cursor})
		if err != nil {
			t.Fatal(err)
		}
		up = append(append([]ListItem{}, p.Items...), up...) // each newer page sits above what is loaded
		cursor = ""
		if p.PrevCursor != nil {
			cursor = *p.PrevCursor
		}
	}
	window := append(up, walk(t, w, jump)...)
	if len(window) != len(full) {
		t.Fatalf("up + down = %d items, want %d", len(window), len(full))
	}
	for i := range full {
		if window[i].ID != full[i].ID {
			t.Fatalf("item %d differs: %s vs %s", i, window[i].Name, full[i].Name)
		}
	}
	if _, err := ListMediaQuery(w.app, MediaQuery{Workspace: w.ws.Id, Dir: "newer"}); apiStatus(err) != http.StatusBadRequest {
		t.Errorf("newer without a cursor: %v", err)
	}
	if _, err := ListMediaQuery(w.app, MediaQuery{Workspace: w.ws.Id, At: "2026"}); apiStatus(err) != http.StatusBadRequest {
		t.Errorf("bad at: %v", err)
	}
	if _, err := ListMediaQuery(w.app, MediaQuery{Workspace: w.ws.Id, At: "2026-09", Cursor: "x"}); apiStatus(err) != http.StatusBadRequest {
		t.Errorf("at with a cursor: %v", err)
	}
}

func TestMediaStarredFilterPages(t *testing.T) {
	w := newWorld(t)
	ids := w.timeline()
	star := func(id string) {
		if _, err := w.app.DB().NewQuery(`INSERT INTO user_item_state (id, created, updated, user, item, starred, offline, lastOpened) VALUES ({:id}, '', '', {:u}, {:i}, 1, 0, '')`).
			Bind(dbx.Params{"id": newID(), "u": w.user.Id, "i": id}).Execute(); err != nil {
			t.Fatal(err)
		}
	}
	for _, i := range []int{0, 3, 12, 25, 29} {
		star(ids[i])
	}
	q := MediaQuery{Workspace: w.ws.Id, User: w.user.Id, Starred: true, Limit: "2"}
	got := walk(t, w, q)
	if len(got) != 5 {
		t.Fatalf("%d favourites, want 5", len(got))
	}
	for i := 1; i < len(got); i++ {
		if got[i].TakenAt > got[i-1].TakenAt {
			t.Errorf("favourites out of order at %d", i)
		}
	}
	// Another user's favourites are not mine.
	other := q
	other.User = "someone-else"
	if len(walk(t, w, other)) != 0 {
		t.Error("favourites leaked between users")
	}
	// Jump and newer work on the favourites as well.
	jump := q
	jump.At = "2026-09"
	page, _ := ListMediaQuery(w.app, jump)
	if len(page.Items) == 0 || page.Items[0].TakenAt[:7] > "2026-09" || page.PrevCursor == nil {
		t.Fatalf("starred jump: %+v", page)
	}
	newer, err := ListMediaQuery(w.app, MediaQuery{Workspace: w.ws.Id, User: w.user.Id, Starred: true, Dir: "newer", Cursor: *page.PrevCursor, Limit: "10"})
	if err != nil || len(newer.Items) == 0 {
		t.Fatalf("starred newer: %v %v", newer, err)
	}
	last, first := newer.Items[len(newer.Items)-1], page.Items[0]
	if last.TakenAt < first.TakenAt || (last.TakenAt == first.TakenAt && last.ID <= first.ID) {
		t.Errorf("newer items are not newer")
	}

	// There is no cap: a long list of favourites pages through to its end.
	many := make([]string, 0, 12)
	for _, i := range []int{1, 2, 4, 5, 6, 7, 8} {
		star(ids[i])
		many = append(many, ids[i])
	}
	if all := walk(t, w, q); len(all) != 12 {
		t.Errorf("%d favourites after starring %d more, want 12", len(all), len(many))
	}
}

func TestMediaScreenshotFilter(t *testing.T) {
	w := newWorld(t)
	a := w.media("", "Screenshot 1.png", "image/png", "2026-10-01 10:00:00.000Z")
	w.media("", "holiday.jpg", "image/jpeg", "2026-10-02 10:00:00.000Z")
	b := w.media("", "clip.png", "image/png", "2026-10-03 10:00:00.000Z")
	for _, id := range []string{a, b} {
		if _, err := w.app.DB().NewQuery(`UPDATE items SET meta = '{"screenshot":true}' WHERE id = {:id}`).Bind(dbx.Params{"id": id}).Execute(); err != nil {
			t.Fatal(err)
		}
	}
	got := walk(t, w, MediaQuery{Workspace: w.ws.Id, Screenshot: true})
	if len(got) != 2 || got[0].ID != b || got[1].ID != a {
		t.Errorf("screenshots = %v", got)
	}
	if _, err := ListMediaQuery(w.app, MediaQuery{Workspace: w.ws.Id, Screenshot: true, Kind: "video"}); apiStatus(err) != http.StatusBadRequest {
		t.Errorf("screenshot videos: %v", err)
	}
}

func TestMediaSummaryCountsCoversAndCacheInvalidation(t *testing.T) {
	w := newWorld(t)
	ids := w.timeline()
	q := MediaQuery{Workspace: w.ws.Id}

	s, err := BuildMediaSummary(w.app, q, []string{"2026-09"})
	if err != nil {
		t.Fatal(err)
	}
	if s.Total != 30 || len(s.Months) != 3 || s.Months[0].Month != "2026-10" || s.Months[0].Count != 10 {
		t.Fatalf("summary = %+v", s)
	}
	if s.Months[0].Cover != nil || s.Months[1].Cover == nil || s.Months[1].Cover.TakenAt[:7] != "2026-09" {
		t.Errorf("covers only for the months asked for: %+v", s.Months)
	}
	var direct int
	if err := w.app.DB().NewQuery(`SELECT COUNT(*) FROM items WHERE workspace = {:w} AND type = 'file' AND mime LIKE 'image/%' AND deleted = ''`).Bind(dbx.Params{"w": w.ws.Id}).Row(&direct); err != nil || direct != s.Total {
		t.Errorf("summary total %d, direct count %d (%v)", s.Total, direct, err)
	}

	before := SummaryETag(q, nil)
	if SummaryETag(q, nil) != before {
		t.Fatal("the validator must be stable")
	}
	w.media("", "new.jpg", "image/jpeg", "2026-10-30 10:00:00.000Z") // an upload
	afterUpload := SummaryETag(q, nil)
	if afterUpload == before {
		t.Error("an upload must change the validator")
	}
	if _, err := SoftDelete(w.app, ids[0]); err != nil {
		t.Fatal(err)
	}
	if afterTrash := SummaryETag(q, nil); afterTrash == afterUpload {
		t.Error("trashing must change the validator")
	}
	body, _, err := CachedSummary(w.app, q, nil)
	if err != nil {
		t.Fatal(err)
	}
	again, _, _ := CachedSummary(w.app, q, nil)
	if string(body) != string(again) {
		t.Error("a cached summary must equal the computed one")
	}
	s, _ = BuildMediaSummary(w.app, q, nil)
	if s.Total != 30 { // 30 + 1 uploaded - 1 trashed
		t.Errorf("total after changes = %d", s.Total)
	}
}
