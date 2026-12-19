//go:build bench

// @file bench_test.go
// @description The album page budget: a page of an album with 100,000 members in under 100 ms, for each sort, first page and a page deep in the album (cursor). Run with `make bench` (build tag `bench`); it builds its own workspace with recursive inserts, so it does not need the 1M seed.
package albums_test

import (
	"net/http"
	"testing"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
)

const benchMembers = 100_000

// budget is the album page budget from the step file.
const budget = 100 * time.Millisecond

func TestAlbumPageBudget100kMembers(t *testing.T) {
	a := newAPI(t)
	started := time.Now()
	if _, err := a.s.App.DB().NewQuery(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < {:n})
		INSERT INTO items (id, workspace, type, parent, name, path, mime, takenAt, thumbHash, deleted, hidden, created, updated)
		SELECT printf('a%014d', i), {:ws}, 'file', '', printf('p%d.jpg', i), printf('/p%d.jpg', i), 'image/jpeg',
			strftime('%Y-%m-%d %H:%M:%f', '2015-01-01', printf('+%d seconds', (i * 313) % 300000000)) || 'Z',
			printf('h%d', i % 5000), '', 0, '', ''
		FROM n`).Bind(dbx.Params{"n": benchMembers, "ws": a.ws.Id}).Execute(); err != nil {
		t.Fatal(err)
	}
	// Every photo is a member; the order follows the number, the added time runs backwards so the sorts differ.
	if _, err := a.s.App.DB().NewQuery("WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < {:n}) " +
		"INSERT INTO album_items (id, created, workspace, album, item, `order`, addedBy) " +
		"SELECT printf('m%014d', i), strftime('%Y-%m-%d %H:%M:%f', '2026-01-01', printf('-%d seconds', i)) || 'Z', {:ws}, {:album}, printf('a%014d', i), i * 1024.0, '' FROM n").
		Bind(dbx.Params{"n": benchMembers, "ws": a.ws.Id, "album": a.album}).Execute(); err != nil {
		t.Fatal(err)
	}
	t.Logf("built %d photos and members in %v", benchMembers, time.Since(started).Round(time.Millisecond))

	for _, sort := range []string{"manual", "added", "taken"} {
		url := "/api/albums/" + a.album + "/items?limit=120&sort=" + sort
		page := func(url string) (time.Duration, string) {
			t.Helper()
			begin := time.Now()
			code, body := a.call("GET", url, a.member, "")
			took := time.Since(begin)
			if code != http.StatusOK {
				t.Fatalf("%s: %d %v", url, code, body)
			}
			next, _ := body["nextCursor"].(string)
			return took, next
		}
		first, next := page(url)
		// Walk 200 pages in (24,000 photos) to read one deep in the album: a cursor page must not get slower with depth.
		var deep time.Duration
		for i := 0; i < 200 && next != ""; i++ {
			deep, next = func() (time.Duration, string) { return page(url + "&cursor=" + next) }()
		}
		t.Logf("sort=%s: first page %v, page 200 %v (budget %v)", sort, first.Round(time.Microsecond), deep.Round(time.Microsecond), budget)
		if first > budget {
			t.Errorf("sort=%s first page took %v", sort, first)
		}
		if deep > budget {
			t.Errorf("sort=%s deep page took %v", sort, deep)
		}
	}
}
