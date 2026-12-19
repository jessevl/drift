// @file offline_test.go
// @description Tests "available offline": the flag on POST /api/items/{id}/state, GET /api/me/offline, GET /api/items/{id}/offline-files (a file, a folder with paging, nested folders, trash, hidden files, access), and the query plan of the subtree listing.
package items_test

import (
	"fmt"
	"net/http"
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/testutil"
)

// withBlob gives a file item a current version on a blob with the given hash.
func (a *api) withBlob(id, sha string) {
	a.t.Helper()
	db := a.s.App.DB()
	blob := "b" + id
	version := "v" + id
	exec := func(sql string, p dbx.Params) {
		if _, err := db.NewQuery(sql).Bind(p).Execute(); err != nil {
			a.t.Fatal(err)
		}
	}
	exec(`INSERT OR IGNORE INTO blobs (id, created, updated, workspace, sha256, size, mime, storageKey, refCount)
		VALUES ({:id}, '', '', {:ws}, {:sha}, 10, 'application/pdf', {:key}, 1)`, dbx.Params{"id": blob, "ws": a.ws.Id, "sha": sha, "key": "blobs/" + sha})
	exec(`INSERT INTO file_versions (id, created, item, blob, size) VALUES ({:id}, '', {:item}, {:blob}, 10)`, dbx.Params{"id": version, "item": id, "blob": blob})
	exec(`UPDATE items SET currentVersion = {:v}, mime = 'application/pdf' WHERE id = {:id}`, dbx.Params{"v": version, "id": id})
}

func sha(n int) string { return fmt.Sprintf("%064x", n) }

func TestOfflineFlagAndTheMarkedListing(t *testing.T) {
	a := newAPI(t)
	folder := a.create("", "Trip", "folder")
	file := a.create("", "Ticket.pdf", "file")
	page := a.create("", "Notes.dpage", "page")

	if code, resp := a.call("POST", "/api/items/"+folder+"/state", a.member, `{"offline":true}`); code != 200 || resp["offline"] != true {
		t.Fatalf("mark a folder: %d %v", code, resp)
	}
	if code, _ := a.call("POST", "/api/items/"+file+"/state", a.member, `{"offline":true}`); code != 200 {
		t.Fatalf("mark a file: %d", code)
	}
	if code, _ := a.call("POST", "/api/items/"+page+"/state", a.member, `{"offline":true}`); code != http.StatusBadRequest {
		t.Errorf("native items cannot be marked: %d", code)
	}
	if code, _ := a.call("POST", "/api/items/"+folder+"/state", a.outsider, `{"offline":true}`); code != http.StatusForbidden {
		t.Errorf("non-member: %d", code)
	}
	// Starring leaves the mark alone.
	if code, resp := a.call("POST", "/api/items/"+folder+"/state", a.member, `{"starred":true}`); code != 200 || resp["offline"] != true {
		t.Errorf("star keeps the mark: %d %v", code, resp)
	}

	same(t, a.idsOf(a.get("/api/me/offline?workspace="+a.ws.Id)), []string{file, folder}) // by name: Ticket.pdf, Trip... (case-insensitive)
	if code, _ := a.call("GET", "/api/me/offline?workspace="+a.ws.Id, a.outsider, ""); code != http.StatusForbidden {
		t.Errorf("non-member listing: %d", code)
	}

	a.call("POST", "/api/items/"+folder+"/state", a.member, `{"offline":false}`)
	same(t, a.idsOf(a.get("/api/me/offline?workspace="+a.ws.Id)), []string{file})
}

func TestOfflineFilesOfAFileAndAFolder(t *testing.T) {
	a := newAPI(t)
	trip := a.create("", "Trip", "folder")
	nested := a.create(trip, "Tickets", "folder")
	var want []string
	for i := 0; i < 5; i++ {
		parent := trip
		if i%2 == 1 {
			parent = nested
		}
		id := a.create(parent, fmt.Sprintf("doc %d.pdf", i), "file")
		a.withBlob(id, sha(i+1))
		want = append(want, id)
	}
	outside := a.create("", "Elsewhere.pdf", "file")
	a.withBlob(outside, sha(99))
	empty := a.create(trip, "Empty.pdf", "file") // no version yet (an upload in flight): not listed
	_ = empty
	page := a.create(trip, "Notes.dpage", "page")
	_ = page
	hidden := a.create(trip, "hidden.pdf", "file")
	a.withBlob(hidden, sha(98))
	if _, err := a.s.App.DB().NewQuery("UPDATE items SET hidden = 1 WHERE id = {:id}").Bind(dbx.Params{"id": hidden}).Execute(); err != nil {
		t.Fatal(err)
	}
	trashed := a.create(nested, "gone.pdf", "file")
	a.withBlob(trashed, sha(97))
	a.call("DELETE", "/api/items/"+trashed, a.member, "")

	collect := func(url string) (all []string, pages int) {
		cursor := ""
		for {
			resp := a.get(url + cursor)
			pages++
			for _, f := range resp["files"].([]any) {
				m := f.(map[string]any)
				if len(m["sha"].(string)) != 64 || m["name"] == "" || m["size"].(float64) != 10 {
					t.Errorf("file entry: %v", m)
				}
				all = append(all, m["id"].(string))
			}
			next, _ := resp["nextCursor"].(string)
			if next == "" {
				return all, pages
			}
			cursor = "&cursor=" + next
		}
	}
	got, pages := collect("/api/items/" + trip + "/offline-files?limit=2")
	if pages != 3 || len(got) != 5 {
		t.Fatalf("paged listing: %d pages, %v", pages, got)
	}
	seen := map[string]bool{}
	for _, id := range got {
		seen[id] = true
	}
	for _, id := range want {
		if !seen[id] {
			t.Errorf("missing %s in %v", id, got)
		}
	}
	if got, _ := collect("/api/items/" + nested + "/offline-files?"); len(got) != 2 {
		t.Errorf("a nested folder covers only its own subtree: %v", got)
	}
	if got, _ := collect("/api/items/" + outside + "/offline-files?"); len(got) != 1 || got[0] != outside {
		t.Errorf("a file covers itself: %v", got)
	}
	if code, _ := a.call("GET", "/api/items/"+trip+"/offline-files", a.outsider, ""); code != http.StatusForbidden {
		t.Errorf("non-member: %d", code)
	}
	if code, _ := a.call("GET", "/api/items/"+trip+"/offline-files", "", ""); code != http.StatusUnauthorized {
		t.Errorf("anonymous: %d", code)
	}
	if code, _ := a.call("GET", "/api/items/"+trip+"/offline-files?limit=0", a.member, ""); code != http.StatusBadRequest {
		t.Errorf("bad limit: %d", code)
	}
	a.call("DELETE", "/api/items/"+trip, a.member, "")
	if code, _ := a.call("GET", "/api/items/"+trip+"/offline-files", a.member, ""); code != http.StatusNotFound {
		t.Errorf("a trashed folder: %d", code)
	}
}

func TestOfflineFilesQueryUsesTheIndexes(t *testing.T) {
	app := testutil.NewApp(t)
	params := dbx.Params{"ws": "w", "prefix": "/a/", "end": "/a/\U0010FFFF", "cpath": "", "cid": "", "limit": 201}
	plan := testutil.ExplainPlan(t, app, `SELECT i.id, i.name, i.path, v.size AS size, i.mime, i.updated, b.sha256 AS sha
		FROM items i JOIN file_versions v ON v.id = i.currentVersion JOIN blobs b ON b.id = v.blob
		WHERE i.workspace = {:ws} AND i.deleted = '' AND i.hidden = 0 AND i.type = 'file'
		AND i.path >= {:prefix} AND i.path < {:end} AND (i.path > {:cpath} OR (i.path = {:cpath} AND i.id > {:cid}))
		ORDER BY i.path, i.id LIMIT {:limit}`, params)
	if strings.Contains(plan, "SCAN i") || strings.Contains(plan, "SCAN items") {
		t.Errorf("table scan:\n%s", plan)
	}
	if !strings.Contains(plan, "idx_items_path") {
		t.Errorf("the subtree walk does not use the path index:\n%s", plan)
	}
}
