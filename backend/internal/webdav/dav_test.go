// @file dav_test.go
// @description End-to-end tests of the WebDAV endpoint through the full server: sign-in, limits, file and folder operations, junk files, native round trips with If-Match, page folders and path cache invalidation.
package webdav_test

import (
	"fmt"
	"net/http"
	"strings"
	"testing"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/config"
	"drift/internal/items"
	"drift/internal/testutil"
)

func TestSignInRules(t *testing.T) {
	e := newEnv(t, config.Config{})
	other := testutil.CreateUser(t, e.s.App, "other@example.com")
	_, otherPass := e.newPassword(other, "phone")

	if r := e.doAs("", "", "PROPFIND", e.at("/"), "", "Depth", "0"); r.Status != 401 || !strings.Contains(r.Header.Get("WWW-Authenticate"), "Basic") {
		t.Errorf("anonymous = %d %v, want a Basic challenge", r.Status, r.Header)
	}
	if r := e.doAs(e.email, "nope.nope", "PROPFIND", e.at("/"), "", "Depth", "0"); r.Status != 401 {
		t.Errorf("wrong password = %d, want 401", r.Status)
	}
	if r := e.doAs(e.email, e.pass+"x", "PROPFIND", e.at("/"), "", "Depth", "0"); r.Status != 401 {
		t.Errorf("altered secret = %d, want 401", r.Status)
	}
	if r := e.doAs("other@example.com", e.pass, "PROPFIND", e.at("/"), "", "Depth", "0"); r.Status != 401 {
		t.Errorf("someone else's user name = %d, want 401", r.Status)
	}
	if r := e.doAs("other@example.com", otherPass, "PROPFIND", e.at("/"), "", "Depth", "0"); r.Status != 403 {
		t.Errorf("non-member = %d, want 403", r.Status)
	}
	if r := e.do("PROPFIND", e.at("/"), "", "Depth", "0"); r.Status != 207 {
		t.Errorf("member = %d, want 207", r.Status)
	}
	// OPTIONS answers without credentials so clients can discover the server.
	if r := e.doAs("", "", "OPTIONS", e.at("/"), ""); r.Status != 200 || r.Header.Get("DAV") == "" {
		t.Errorf("OPTIONS = %d %v", r.Status, r.Header)
	}
}

func TestRevokedPasswordStopsWorking(t *testing.T) {
	e := newEnv(t, config.Config{})
	id, pass := e.newPassword(e.user, "laptop")
	if r := e.doAs(e.email, pass, "PROPFIND", e.at("/"), "", "Depth", "0"); r.Status != 207 {
		t.Fatalf("before revoking = %d", r.Status)
	}
	token := testutil.Token(t, e.user)
	if rec := e.s.Do(testutil.Request{Method: http.MethodDelete, URL: "/api/app-passwords/" + id, Token: token}); rec.Code != 204 {
		t.Fatalf("revoke = %d %s", rec.Code, rec.Body)
	}
	if r := e.doAs(e.email, pass, "PROPFIND", e.at("/"), "", "Depth", "0"); r.Status != 401 {
		t.Errorf("after revoking = %d, want 401", r.Status)
	}
}

func TestAppPasswordEndpoints(t *testing.T) {
	e := newEnv(t, config.Config{})
	token := testutil.Token(t, e.user)
	if rec := e.s.Do(testutil.Request{Method: http.MethodPost, URL: "/api/app-passwords", Body: `{"name":"x"}`}); rec.Code != 401 {
		t.Errorf("anonymous create = %d, want 401", rec.Code)
	}
	if rec := e.s.Do(testutil.Request{Method: http.MethodPost, URL: "/api/app-passwords", Token: token, Body: `{"name":"  "}`}); rec.Code != 400 {
		t.Errorf("blank name = %d, want 400", rec.Code)
	}
	rec := e.s.Do(testutil.Request{Method: http.MethodPost, URL: "/api/app-passwords", Token: token, Body: `{"name":"Finder"}`})
	if rec.Code != 200 || !strings.Contains(rec.Body.String(), `"password"`) {
		t.Fatalf("create = %d %s", rec.Code, rec.Body)
	}
	rec = e.s.Do(testutil.Request{Method: http.MethodGet, URL: "/api/app-passwords", Token: token})
	if rec.Code != 200 || !strings.Contains(rec.Body.String(), "Finder") || strings.Contains(rec.Body.String(), "hash") || strings.Contains(rec.Body.String(), "password") {
		t.Errorf("list = %d %s (names only, never secrets)", rec.Code, rec.Body)
	}
	// Another user cannot revoke it.
	other := testutil.CreateUser(t, e.s.App, "other@example.com")
	id, _ := e.newPassword(e.user, "mine")
	if rec := e.s.Do(testutil.Request{Method: http.MethodDelete, URL: "/api/app-passwords/" + id, Token: testutil.Token(t, other)}); rec.Code != 404 {
		t.Errorf("revoke by another user = %d, want 404", rec.Code)
	}
}

func TestPropfindInfiniteDepthIsRefused(t *testing.T) {
	e := newEnv(t, config.Config{})
	r := e.do("PROPFIND", e.at("/"), "", "Depth", "infinity")
	if r.Status != 403 || !strings.Contains(r.Body, "propfind-finite-depth") {
		t.Errorf("infinity = %d %s, want 403 propfind-finite-depth", r.Status, r.Body)
	}
	// A missing Depth header is read as depth 1, never as infinity.
	if r := e.do("PROPFIND", e.at("/"), ""); r.Status != 207 {
		t.Errorf("no Depth = %d, want 207", r.Status)
	}
}

func TestFilesRoundTripAndLifecycle(t *testing.T) {
	e := newEnv(t, config.Config{})

	if r := e.do("MKCOL", e.at("/docs"), ""); r.Status != 201 {
		t.Fatalf("MKCOL = %d %s", r.Status, r.Body)
	}
	if r := e.do("MKCOL", e.at("/docs"), ""); r.Status != 405 {
		t.Errorf("MKCOL on an existing folder = %d, want 405", r.Status)
	}
	if r := e.do("MKCOL", e.at("/missing/sub"), ""); r.Status != 409 {
		t.Errorf("MKCOL without a parent = %d, want 409", r.Status)
	}

	put := e.do("PUT", e.at("/docs/a.txt"), "hello", "Content-Type", "text/plain")
	if put.Status != 201 || put.Header.Get("ETag") == "" {
		t.Fatalf("PUT = %d %v", put.Status, put.Header)
	}
	get := e.do("GET", e.at("/docs/a.txt"), "")
	if get.Status != 200 || get.Body != "hello" || get.Header.Get("ETag") != put.Header.Get("ETag") {
		t.Errorf("GET = %d %q etag %q (PUT said %q)", get.Status, get.Body, get.Header.Get("ETag"), put.Header.Get("ETag"))
	}
	if r := e.do("GET", e.at("/docs/a.txt"), "", "Range", "bytes=1-3"); r.Status != 206 || r.Body != "ell" {
		t.Errorf("Range = %d %q", r.Status, r.Body)
	}
	if got := e.list("/docs"); !contains(got, "/docs/a.txt") {
		t.Errorf("listing = %v", got)
	}

	// A second PUT of a plain file adds a version; nothing is lost.
	if r := e.do("PUT", e.at("/docs/a.txt"), "hello again"); r.Status != 201 {
		t.Fatalf("second PUT = %d", r.Status)
	}
	if r := e.do("GET", e.at("/docs/a.txt"), ""); r.Body != "hello again" {
		t.Errorf("after replace = %q", r.Body)
	}
	if n := e.count("type = 'file' AND name = 'a.txt'", dbx.Params{}); n != 1 {
		t.Errorf("a.txt rows = %d, want 1", n)
	}
	var versions int
	_ = e.s.App.DB().NewQuery("SELECT COUNT(*) FROM file_versions WHERE item = {:id}").Bind(dbx.Params{"id": e.itemID(e.itemID("", "docs"), "a.txt")}).Row(&versions)
	if versions != 2 {
		t.Errorf("versions = %d, want 2", versions)
	}

	// COPY and MOVE keep the original name rules.
	if r := e.do("COPY", e.at("/docs/a.txt"), "", "Destination", e.ts.URL+e.at("/docs/b.txt")); r.Status != 201 {
		t.Errorf("COPY = %d %s", r.Status, r.Body)
	}
	if r := e.do("GET", e.at("/docs/b.txt"), ""); r.Body != "hello again" {
		t.Errorf("copy body = %q", r.Body)
	}
	if r := e.do("MOVE", e.at("/docs/b.txt"), "", "Destination", e.ts.URL+e.at("/c.txt")); r.Status != 201 {
		t.Errorf("MOVE = %d %s", r.Status, r.Body)
	}
	if r := e.do("GET", e.at("/docs/b.txt"), ""); r.Status != 404 {
		t.Errorf("old path after MOVE = %d, want 404", r.Status)
	}
	if r := e.do("COPY", e.at("/c.txt"), "", "Destination", e.ts.URL+e.at("/docs/a.txt"), "Overwrite", "F"); r.Status != 412 {
		t.Errorf("COPY without overwrite = %d, want 412", r.Status)
	}
	if r := e.do("COPY", e.at("/docs"), "", "Destination", e.ts.URL+e.at("/docs2")); r.Status != 201 {
		t.Errorf("COPY folder = %d %s", r.Status, r.Body)
	}
	if got := e.list("/docs2"); !contains(got, "/docs2/a.txt") {
		t.Errorf("copied folder lists %v", got)
	}

	// DELETE moves to the trash.
	if r := e.do("DELETE", e.at("/docs/a.txt"), ""); r.Status != 204 {
		t.Fatalf("DELETE = %d", r.Status)
	}
	if r := e.do("GET", e.at("/docs/a.txt"), ""); r.Status != 404 {
		t.Errorf("GET after DELETE = %d", r.Status)
	}
	if n := e.count("name = 'a.txt' AND deleted != '' AND parent = {:p}", dbx.Params{"p": e.itemID("", "docs")}); n != 1 {
		t.Errorf("trashed a.txt rows = %d, want 1", n)
	}

	if mismatches, err := items.CheckCounters(e.s.App, e.ws.Id); err != nil || len(mismatches) != 0 {
		t.Errorf("counters after WebDAV operations: %v %v", mismatches, err)
	}
}

func TestClientJunkIsHidden(t *testing.T) {
	e := newEnv(t, config.Config{})
	e.do("MKCOL", e.at("/f"), "")
	e.do("PUT", e.at("/f/real.txt"), "x")
	if r := e.do("PUT", e.at("/f/._real.txt"), "appledouble"); r.Status != 201 {
		t.Fatalf("PUT ._ = %d", r.Status)
	}
	if r := e.do("PUT", e.at("/f/.DS_Store"), "junk"); r.Status != 201 {
		t.Fatalf("PUT .DS_Store = %d", r.Status)
	}
	if n := e.count("hidden = 1", dbx.Params{}); n != 2 {
		t.Errorf("hidden items = %d, want 2", n)
	}
	// Clients can read them back.
	if r := e.do("GET", e.at("/f/.DS_Store"), ""); r.Body != "junk" {
		t.Errorf("GET .DS_Store = %d %q", r.Status, r.Body)
	}
	// The app's listing endpoint never shows them, search never finds them, and counters ignore them.
	folder := e.itemID("", "f")
	rec := e.s.Get("/api/folders/"+folder+"/children", testutil.Token(t, e.user))
	if strings.Contains(rec.Body.String(), "DS_Store") || strings.Contains(rec.Body.String(), "._real") || !strings.Contains(rec.Body.String(), "real.txt") {
		t.Errorf("listing = %d %s", rec.Code, rec.Body)
	}
	var fts int
	_ = e.s.App.DB().NewQuery("SELECT COUNT(*) FROM items_name_fts WHERE items_name_fts MATCH 'DS_Store*' OR items_name_fts MATCH 'real*'").Row(&fts)
	if fts != 1 {
		t.Errorf("search index rows = %d, want 1 (real.txt only)", fts)
	}
	var lazy int
	_ = e.s.App.DB().NewQuery("SELECT lazyCount FROM items WHERE id = {:id}").Bind(dbx.Params{"id": folder}).Row(&lazy)
	if lazy != 1 {
		t.Errorf("folder lazyCount = %d, want 1 (junk is not counted)", lazy)
	}
	if mismatches, err := items.CheckCounters(e.s.App, e.ws.Id); err != nil || len(mismatches) != 0 {
		t.Errorf("counters: %v %v", mismatches, err)
	}
	// Deleting junk removes it for good.
	e.do("DELETE", e.at("/f/.DS_Store"), "")
	if n := e.count("name = '.DS_Store'", dbx.Params{}); n != 0 {
		t.Errorf("deleted junk rows = %d, want 0", n)
	}
}

const pageV1 = `{"format":"drift/page","version":1,"meta":{"icon":"star"},"doc":{"b1":{"type":"Paragraph","value":[{"children":[{"text":"First"}]}],"meta":{"order":0}}}}`
const pageV2 = `{"format":"drift/page","version":1,"meta":{"icon":"star"},"doc":{"b1":{"type":"Paragraph","value":[{"children":[{"text":"Second"}]}],"meta":{"order":0}}}}`

func (e *env) docText(id string) string {
	e.t.Helper()
	var text string
	if err := e.s.App.DB().NewQuery("SELECT docText FROM items WHERE id = {:id}").Bind(dbx.Params{"id": id}).Row(&text); err != nil {
		e.t.Fatal(err)
	}
	return text
}

func TestNativeRoundTripWithIfMatch(t *testing.T) {
	e := newEnv(t, config.Config{})
	// A page is uploaded as a package and shows up under its real extension.
	if r := e.do("PUT", e.at("/Budget.dpage"), pageV1); r.Status != 201 {
		t.Fatalf("PUT new page = %d %s", r.Status, r.Body)
	}
	id := e.itemID("", "Budget.dpage")
	if !strings.Contains(e.docText(id), "First") {
		t.Fatalf("docText = %q", e.docText(id))
	}

	get := e.do("GET", e.at("/Budget.dpage"), "")
	etag := get.Header.Get("ETag")
	if get.Status != 200 || !strings.HasPrefix(get.Body, "PK") || !strings.HasPrefix(etag, `"`+id+"-") {
		t.Fatalf("GET page = %d etag %q", get.Status, etag)
	}
	// The listed size is the size of the package the GET returns.
	prop := e.do("PROPFIND", e.at("/Budget.dpage"), "", "Depth", "0")
	if want := fmt.Sprintf("<D:getcontentlength>%d</D:getcontentlength>", len(get.Body)); !strings.Contains(prop.Body, want) {
		t.Errorf("PROPFIND does not report length %d:\n%s", len(get.Body), prop.Body)
	}

	// PUT back with the current ETag updates the page.
	put := e.do("PUT", e.at("/Budget.dpage"), pageV2, "If-Match", etag)
	if put.Status != 201 || put.Header.Get("X-Drift-Conflict") != "" {
		t.Fatalf("PUT with If-Match = %d %v", put.Status, put.Header)
	}
	if !strings.Contains(e.docText(id), "Second") {
		t.Errorf("page was not updated: %q", e.docText(id))
	}
	newTag := put.Header.Get("ETag")
	if newTag == "" || newTag == etag {
		t.Errorf("ETag after update = %q (was %q)", newTag, etag)
	}

	// A stale ETag saves a conflict copy and leaves the original alone.
	stale := e.do("PUT", e.at("/Budget.dpage"), pageV1, "If-Match", etag)
	if stale.Status != 201 || stale.Header.Get("X-Drift-Conflict") != "true" || !strings.HasSuffix(stale.Header.Get("Location"), "/Budget%20%28conflict%29.dpage") {
		t.Fatalf("stale PUT = %d %v", stale.Status, stale.Header)
	}
	if !strings.Contains(e.docText(id), "Second") {
		t.Errorf("the original changed: %q", e.docText(id))
	}
	copyID := e.itemID("", "Budget (conflict).dpage")
	if !strings.Contains(e.docText(copyID), "First") {
		t.Errorf("conflict copy holds %q", e.docText(copyID))
	}

	// No If-Match on a native item is a conflict too.
	if r := e.do("PUT", e.at("/Budget.dpage"), pageV1); r.Header.Get("X-Drift-Conflict") != "true" {
		t.Errorf("PUT without If-Match: %v", r.Header)
	}
	if !strings.Contains(e.docText(id), "Second") {
		t.Errorf("the original changed: %q", e.docText(id))
	}
	if mismatches, err := items.CheckCounters(e.s.App, e.ws.Id); err != nil || len(mismatches) != 0 {
		t.Errorf("counters: %v %v", mismatches, err)
	}
}

func TestPageFoldersAreFilesAndStayClosed(t *testing.T) {
	e := newEnv(t, config.Config{})
	page := testutil.CreateItem(t, e.s.App, e.ws, "", "Budget.dpage", "page")
	sub := testutil.CreateItem(t, e.s.App, e.ws, "", "Sub.dpage", "page")
	if _, _, err := items.Promote(e.s.App, e.user.Id, page.Id, items.ConflictError); err != nil {
		t.Fatal(err)
	}
	folder := e.itemID("", "Budget")
	if _, err := items.Move(e.s.App, e.user.Id, []string{sub.Id}, folder, items.ConflictError); err != nil {
		t.Fatal(err)
	}

	got := e.list("/")
	if !contains(got, "/Budget.dpages") || contains(got, "/Budget/") || contains(got, "/Budget") {
		t.Fatalf("root listing = %v, want Budget.dpages as a file", got)
	}
	r := e.do("PROPFIND", e.at("/Budget.dpages"), "", "Depth", "0")
	if strings.Contains(r.Body, "<D:collection") {
		t.Errorf("a page folder must not be a collection:\n%s", r.Body)
	}
	// Its subpages and its own folder name are not part of the tree.
	if r := e.do("PROPFIND", e.at("/Budget.dpages/Sub.dpage"), "", "Depth", "0"); r.Status != 404 {
		t.Errorf("PROPFIND inside a page folder = %d, want 404", r.Status)
	}
	if r := e.do("PROPFIND", e.at("/Budget"), "", "Depth", "0"); r.Status != 404 {
		t.Errorf("PROPFIND on the folder name = %d, want 404", r.Status)
	}
	// Renaming and moving the whole page folder works, and the folder follows.
	if r := e.do("MOVE", e.at("/Budget.dpages"), "", "Destination", e.ts.URL+e.at("/Plan.dpages")); r.Status != 201 {
		t.Errorf("MOVE page folder = %d %s", r.Status, r.Body)
	}
	if got := e.list("/"); !contains(got, "/Plan.dpages") || contains(got, "/Budget.dpages") {
		t.Errorf("after rename: %v", got)
	}
	if n := e.count("type = 'folder' AND name = 'Plan'", dbx.Params{}); n != 1 {
		t.Errorf("folder was not renamed with its page")
	}
}

func TestPathCacheIsClearedByMoves(t *testing.T) {
	e := newEnv(t, config.Config{})
	e.do("MKCOL", e.at("/a"), "")
	e.do("MKCOL", e.at("/b"), "")
	e.do("PUT", e.at("/a/x.txt"), "x")
	if r := e.do("GET", e.at("/a/x.txt"), ""); r.Status != 200 {
		t.Fatal(r.Status)
	}
	// Move through the item domain (not through WebDAV): the cached path must not resolve any more.
	x := e.itemID(e.itemID("", "a"), "x.txt")
	if _, err := items.Move(e.s.App, e.user.Id, []string{x}, e.itemID("", "b"), items.ConflictError); err != nil {
		t.Fatal(err)
	}
	if r := e.do("GET", e.at("/a/x.txt"), ""); r.Status != 404 {
		t.Errorf("old path after a move = %d, want 404", r.Status)
	}
	if r := e.do("GET", e.at("/b/x.txt"), ""); r.Status != 200 {
		t.Errorf("new path after a move = %d, want 200", r.Status)
	}
	// Renaming a folder changes every path below it.
	e.do("PUT", e.at("/b/y.txt"), "y")
	e.do("GET", e.at("/b/y.txt"), "")
	rec, err := e.s.App.FindRecordById("items", e.itemID("", "b"))
	if err != nil {
		t.Fatal(err)
	}
	rec.Set("name", "renamed")
	if err := e.s.App.Save(rec); err != nil {
		t.Fatal(err)
	}
	if r := e.do("GET", e.at("/b/y.txt"), ""); r.Status != 404 {
		t.Errorf("path under a renamed folder = %d, want 404", r.Status)
	}
	if r := e.do("GET", e.at("/renamed/y.txt"), ""); r.Status != 200 {
		t.Errorf("renamed path = %d, want 200", r.Status)
	}
}

func TestRateLimitPerAppPassword(t *testing.T) {
	e := newEnv(t, config.Config{WebDAVRate: 1})
	// One request a second sustained, a burst of four.
	var limited int
	for i := 0; i < 12; i++ {
		if r := e.do("PROPFIND", e.at("/"), "", "Depth", "0"); r.Status == 429 {
			limited++
		}
	}
	if limited == 0 {
		t.Error("no request was rate limited")
	}
	// Another password has its own bucket.
	_, other := e.newPassword(e.user, "other")
	if r := e.doAs(e.email, other, "PROPFIND", e.at("/"), "", "Depth", "0"); r.Status != 207 {
		t.Errorf("a second password shares the first one's limit: %d", r.Status)
	}
}

func TestQuotaAnswers507(t *testing.T) {
	e := newEnv(t, config.Config{DefaultQuotaBytes: 100})
	if r := e.do("PUT", e.at("/big.bin"), strings.Repeat("x", 500)); r.Status != 507 {
		t.Errorf("PUT over quota = %d %s, want 507", r.Status, r.Body)
	}
	if n := e.count("name = 'big.bin'", dbx.Params{}); n != 0 {
		t.Error("an over-quota file was stored")
	}
}

func TestListingOfTenThousandItemsIsFast(t *testing.T) {
	e := newEnv(t, config.Config{})
	e.do("MKCOL", e.at("/big"), "")
	folder := e.itemID("", "big")
	if err := e.s.App.RunInTransaction(func(tx core.App) error {
		for i := 0; i < 10_000; i++ {
			id := fmt.Sprintf("%015d", i)
			if _, err := tx.DB().NewQuery(`INSERT INTO items (id, created, updated, workspace, type, parent, name, path, size, mime, deleted, deletedRoot, hidden)
				VALUES ({:id}, '2026-01-01 00:00:00.000Z', '2026-01-01 00:00:00.000Z', {:ws}, 'file', {:p}, {:name}, {:path}, 10, 'text/plain', '', '', 0)`).
				Bind(dbx.Params{"id": id, "ws": e.ws.Id, "p": folder, "name": fmt.Sprintf("file-%05d.txt", i), "path": "/" + folder + "/"}).Execute(); err != nil {
				return err
			}
		}
		return nil
	}); err != nil {
		t.Fatal(err)
	}

	start := time.Now()
	r := e.do("PROPFIND", e.at("/big"), "", "Depth", "1")
	elapsed := time.Now().Sub(start)
	if r.Status != 207 {
		t.Fatalf("PROPFIND = %d", r.Status)
	}
	if n := strings.Count(r.Body, "<D:response>"); n != 10_001 {
		t.Errorf("responses = %d, want 10001", n)
	}
	if elapsed.Seconds() >= 1 {
		t.Errorf("PROPFIND depth 1 on 10,000 items took %s, want under 1 s", elapsed)
	}
	t.Logf("PROPFIND depth 1 on 10,000 items: %s", elapsed)
}
