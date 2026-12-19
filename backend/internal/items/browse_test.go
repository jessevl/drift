// @file browse_test.go
// @description Tests the workspace-wide views: the media timeline (order, kinds, paging), duplicate groups and "keep one", and the recent list with its page-folder rule.
package items

import (
	"fmt"
	"net/http"
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/types"
)

// media adds a file with a mime type and capture time.
func (w *world) media(parent, name, mime, takenAt string) string {
	w.t.Helper()
	rec := w.addFile(parent, name, 100)
	if _, err := w.app.DB().NewQuery("UPDATE items SET mime = {:m}, takenAt = {:t} WHERE id = {:id}").Bind(dbx.Params{"m": mime, "t": takenAt, "id": rec.Id}).Execute(); err != nil {
		w.t.Fatal(err)
	}
	return rec.Id
}

func TestMediaTimelineIsNewestFirstAndPagesWithoutRepeats(t *testing.T) {
	w := newWorld(t)
	dir := w.add("", "Trip", types.TypeFolder).Id
	for i := 0; i < 25; i++ {
		kind := "image/jpeg"
		if i%5 == 0 {
			kind = "video/mp4"
		}
		// Every third photo shares its capture time with the one before: the id breaks the tie.
		day := 1 + i - i%3
		w.media(dir, fmt.Sprintf("m%02d", i), kind, fmt.Sprintf("2024-03-%02d 10:00:00.000Z", day))
	}
	w.media(dir, "doc.pdf", "application/pdf", "2025-01-01 00:00:00.000Z")
	hidden := w.media(dir, "._m.jpg", "image/jpeg", "2025-02-01 00:00:00.000Z")
	_, _ = w.app.DB().NewQuery("UPDATE items SET hidden = 1 WHERE id = {:id}").Bind(dbx.Params{"id": hidden}).Execute()
	gone := w.media(dir, "gone.jpg", "image/jpeg", "2025-03-01 00:00:00.000Z")
	if _, err := SoftDelete(w.app, gone); err != nil {
		t.Fatal(err)
	}

	collect := func(kind string, limit string) []ListItem {
		var all []ListItem
		cursor := ""
		for i := 0; i < 50; i++ {
			page, err := ListMedia(w.app, w.ws.Id, kind, cursor, limit)
			if err != nil {
				t.Fatal(err)
			}
			all = append(all, page.Items...)
			if page.NextCursor == nil {
				return all
			}
			cursor = *page.NextCursor
		}
		t.Fatal("paging does not end")
		return nil
	}
	all := collect("", "4")
	if len(all) != 25 {
		t.Fatalf("%d items, want 25", len(all))
	}
	seen := map[string]bool{}
	for i, it := range all {
		if seen[it.ID] {
			t.Fatalf("%s repeated", it.Name)
		}
		seen[it.ID] = true
		if i > 0 && (it.TakenAt > all[i-1].TakenAt || (it.TakenAt == all[i-1].TakenAt && it.ID > all[i-1].ID)) {
			t.Fatalf("order broken at %d: %s %s after %s %s", i, it.Name, it.TakenAt, all[i-1].Name, all[i-1].TakenAt)
		}
	}
	if photos := collect("photo", "7"); len(photos) != 20 {
		t.Errorf("%d photos, want 20", len(photos))
	}
	if videos := collect("video", ""); len(videos) != 5 {
		t.Errorf("%d videos, want 5", len(videos))
	}
	if _, err := ListMedia(w.app, w.ws.Id, "audio", "", ""); apiStatus(err) != http.StatusBadRequest {
		t.Errorf("bad kind: %v", err)
	}
	if _, err := ListMedia(w.app, w.ws.Id, "", "??", ""); apiStatus(err) != http.StatusBadRequest {
		t.Errorf("bad cursor: %v", err)
	}
}

// sharedBlob makes the files all point at one blob, as uploads of the same bytes do.
func (w *world) sharedBlob(sha string, size int, names ...string) []string {
	w.t.Helper()
	var blobID string
	err := w.app.DB().NewQuery("SELECT id FROM blobs WHERE sha256 = {:s}").Bind(dbx.Params{"s": sha}).Row(&blobID)
	if err != nil {
		blobID = newID()
		if _, err := w.app.DB().NewQuery(`INSERT INTO blobs (id, created, updated, workspace, sha256, size, mime, storageKey, refCount)
			VALUES ({:id}, '', '', {:ws}, {:sha}, {:size}, 'image/png', {:key}, 0)`).
			Bind(dbx.Params{"id": blobID, "ws": w.ws.Id, "sha": sha, "size": size, "key": "blobs/" + sha}).Execute(); err != nil {
			w.t.Fatal(err)
		}
	}
	var ids []string
	for _, name := range names {
		rec := w.addFile("", name, size)
		version := newID()
		if _, err := w.app.DB().NewQuery(`INSERT INTO file_versions (id, created, item, blob, size) VALUES ({:id}, '', {:item}, {:blob}, {:size})`).
			Bind(dbx.Params{"id": version, "item": rec.Id, "blob": blobID, "size": size}).Execute(); err != nil {
			w.t.Fatal(err)
		}
		_, _ = w.app.DB().NewQuery("UPDATE items SET currentVersion = {:v} WHERE id = {:id}").Bind(dbx.Params{"v": version, "id": rec.Id}).Execute()
		_, _ = w.app.DB().NewQuery("UPDATE blobs SET refCount = refCount + 1 WHERE id = {:id}").Bind(dbx.Params{"id": blobID}).Execute()
		ids = append(ids, rec.Id)
	}
	return ids
}

func TestDuplicateGroupsAndKeepOne(t *testing.T) {
	w := newWorld(t)
	big := w.sharedBlob("aa"+fmt64("big"), 5000, "big 1.png", "big 2.png", "big 3.png")
	small := w.sharedBlob("bb"+fmt64("small"), 10, "small 1.png", "small 2.png")
	w.sharedBlob("cc"+fmt64("alone"), 700, "alone.png") // referenced once: not a duplicate

	// A blob with two references of which only one is a live file (the other file is trashed) is not a group either.
	half := w.sharedBlob("dd"+fmt64("half"), 900, "half 1.png", "half 2.png")
	if _, err := SoftDelete(w.app, half[1]); err != nil {
		t.Fatal(err)
	}

	page, err := ListDuplicates(w.app, w.ws.Id, "", "", "1")
	if err != nil || len(page.Groups) != 1 || page.NextCursor == nil {
		t.Fatalf("first page: %+v %v", page, err)
	}
	if g := page.Groups[0]; g.Count != 3 || g.Size != 5000 || len(g.Items) != 3 {
		t.Errorf("biggest group first: %+v", g)
	}
	rest, err := ListDuplicates(w.app, w.ws.Id, "", *page.NextCursor, "5")
	if err != nil || len(rest.Groups) != 1 || rest.Groups[0].Count != 2 || rest.NextCursor != nil {
		t.Fatalf("second page: %+v %v", rest, err)
	}
	full, err := ListDuplicates(w.app, w.ws.Id, page.Groups[0].Blob, "", "")
	if err != nil || len(full.Groups) != 1 || len(full.Groups[0].Items) != 3 {
		t.Fatalf("one group: %+v %v", full, err)
	}

	workspace, trashed, parents, err := KeepOne(w.app, big[1])
	if err != nil || workspace != w.ws.Id || len(trashed) != 2 || len(parents) != 2 {
		t.Fatalf("keep one: %v %v %v", trashed, parents, err)
	}
	for _, id := range trashed {
		if id == big[1] || w.get(id).live() {
			t.Errorf("%s: wrong item trashed", id)
		}
	}
	if !w.get(big[1]).live() || !w.get(small[0]).live() {
		t.Error("the kept file and other groups must stay")
	}
	if after, _ := ListDuplicates(w.app, w.ws.Id, "", "", "10"); len(after.Groups) != 1 || after.Groups[0].Size != 10 {
		t.Errorf("after keeping one: %+v", after)
	}
	assertCounters(t, w.app, w.ws.Id)
}

func fmt64(s string) string {
	for len(s) < 62 {
		s += "0"
	}
	return s
}
