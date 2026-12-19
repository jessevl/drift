//go:build bench

// @file bench_old_test.go
// @description The bad case of an album sorted by capture time: more than 5,000 members, all older than most of the workspace's photos. Run with `make bench` (build tag `bench`).
package albums_test

import (
	"net/http"
	"testing"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
)

// TestAlbumTakenSortWithOldMembers: a walk of the media index newest first would meet 300,000 non-members before the
// first member, so the page must fall back to sorting the members.
func TestAlbumTakenSortWithOldMembers(t *testing.T) {
	a := newAPI(t)
	const others, members = 300_000, 6_000
	insert := func(n int, prefix, name, from string) {
		t.Helper()
		if _, err := a.s.App.DB().NewQuery(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < {:n})
			INSERT INTO items (id, workspace, type, parent, name, path, mime, takenAt, thumbHash, deleted, hidden, created, updated)
			SELECT printf('%s%014d', {:pfx}, i), {:ws}, 'file', '', printf('%s%d.jpg', {:pfx}, i), printf('/%s%d.jpg', {:pfx}, i), 'image/jpeg',
				strftime('%Y-%m-%d %H:%M:%f', {:from}, printf('+%d seconds', (i * 313) % 100000000)) || 'Z',
				'h', '', 0, '', ''
			FROM n`).Bind(dbx.Params{"n": n, "ws": a.ws.Id, "pfx": prefix, "from": from}).Execute(); err != nil {
			t.Fatal(err)
		}
	}
	insert(others, "n", "n", "2020-01-01")
	insert(members, "o", "o", "2005-01-01")
	if _, err := a.s.App.DB().NewQuery("WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < {:n}) " +
		"INSERT INTO album_items (id, created, workspace, album, item, `order`, addedBy) " +
		"SELECT printf('m%014d', i), strftime('%Y-%m-%d %H:%M:%f', '2026-01-01', printf('-%d seconds', i)) || 'Z', {:ws}, {:album}, printf('o%014d', i), i * 1024.0, '' FROM n").
		Bind(dbx.Params{"n": members, "ws": a.ws.Id, "album": a.album}).Execute(); err != nil {
		t.Fatal(err)
	}

	url := "/api/albums/" + a.album + "/items?limit=120&sort=taken"
	started := time.Now()
	code, body := a.call("GET", url, a.member, "")
	first := time.Since(started)
	if code != http.StatusOK {
		t.Fatalf("%d %v", code, body)
	}
	next, _ := body["nextCursor"].(string)
	var second time.Duration
	if next != "" {
		started = time.Now()
		a.call("GET", url+"&cursor="+next, a.member, "")
		second = time.Since(started)
	}
	t.Logf("%d old members among %d photos: first page %v, second page %v (budget %v)", members, others+members, first.Round(time.Millisecond), second.Round(time.Millisecond), budget)
	if first > budget || second > budget {
		t.Errorf("a taken page over old members took %v and %v", first, second)
	}
}
