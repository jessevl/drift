// @file dav_more_test.go
// @description More endpoint tests: nothing can be written into a page folder, dead properties persist without touching the ETag and follow copies, and COPY respects locks.
package webdav_test

import (
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/config"
	"drift/internal/items"
	"drift/internal/testutil"
)

func TestNothingCanBeWrittenIntoAPageFolder(t *testing.T) {
	e := newEnv(t, config.Config{})
	page := testutil.CreateItem(t, e.s.App, e.ws, "", "Budget.dpage", "page")
	if _, _, err := items.Promote(e.s.App, e.user.Id, page.Id, items.ConflictError); err != nil {
		t.Fatal(err)
	}
	e.do("PUT", e.at("/other.txt"), "x")

	// The page folder is a file in this tree, so it has no children to write to.
	if r := e.do("PUT", e.at("/Budget.dpages/img.png"), "x"); r.Status != 409 {
		t.Errorf("PUT into a page folder = %d, want 409", r.Status)
	}
	if r := e.do("MKCOL", e.at("/Budget.dpages/sub"), ""); r.Status != 409 {
		t.Errorf("MKCOL in a page folder = %d, want 409", r.Status)
	}
	// The library answers a MOVE it cannot carry out with 403; either way it is refused.
	if r := e.do("MOVE", e.at("/other.txt"), "", "Destination", e.ts.URL+e.at("/Budget.dpages/other.txt")); r.Status != 409 && r.Status != 403 {
		t.Errorf("MOVE into a page folder = %d, want 403 or 409", r.Status)
	}
	if r := e.do("COPY", e.at("/other.txt"), "", "Destination", e.ts.URL+e.at("/Budget.dpages/other.txt")); r.Status != 409 {
		t.Errorf("COPY into a page folder = %d, want 409", r.Status)
	}
	if n := e.count("parent = {:p} AND type = 'file'", dbx.Params{"p": e.itemID("", "Budget")}); n != 0 {
		t.Errorf("%d files ended up inside the page folder", n)
	}
}

func TestDeadPropertiesPersistAndFollowCopies(t *testing.T) {
	e := newEnv(t, config.Config{})
	e.do("PUT", e.at("/a.txt"), "x")
	etag := e.do("GET", e.at("/a.txt"), "").Header.Get("ETag")

	patch := `<?xml version="1.0"?><D:propertyupdate xmlns:D="DAV:" xmlns:Z="urn:example"><D:set><D:prop><Z:color>teal</Z:color></D:prop></D:set></D:propertyupdate>`
	if r := e.do("PROPPATCH", e.at("/a.txt"), patch); r.Status != 207 || !strings.Contains(r.Body, "200 OK") {
		t.Fatalf("PROPPATCH = %d %s", r.Status, r.Body)
	}
	if got := e.do("GET", e.at("/a.txt"), "").Header.Get("ETag"); got != etag {
		t.Errorf("a property changed the ETag: %s -> %s", etag, got)
	}
	find := `<?xml version="1.0"?><D:propfind xmlns:D="DAV:" xmlns:Z="urn:example"><D:prop><Z:color/></D:prop></D:propfind>`
	if r := e.do("PROPFIND", e.at("/a.txt"), find, "Depth", "0"); !strings.Contains(r.Body, "teal") {
		t.Errorf("property not returned:\n%s", r.Body)
	}
	e.do("COPY", e.at("/a.txt"), "", "Destination", e.ts.URL+e.at("/b.txt"))
	if r := e.do("PROPFIND", e.at("/b.txt"), find, "Depth", "0"); !strings.Contains(r.Body, "teal") {
		t.Errorf("the copy lost the property:\n%s", r.Body)
	}
	// DAV: properties are computed and cannot be set.
	bad := `<?xml version="1.0"?><D:propertyupdate xmlns:D="DAV:"><D:set><D:prop><D:getcontentlength>5</D:getcontentlength></D:prop></D:set></D:propertyupdate>`
	if r := e.do("PROPPATCH", e.at("/a.txt"), bad); !strings.Contains(r.Body, "403") {
		t.Errorf("setting a live property: %s", r.Body)
	}
}

func TestCopyOntoALockedResourceIsRefused(t *testing.T) {
	e := newEnv(t, config.Config{})
	e.do("PUT", e.at("/src.txt"), "s")
	e.do("PUT", e.at("/dst.txt"), "d")
	lock := `<?xml version="1.0"?><D:lockinfo xmlns:D="DAV:"><D:lockscope><D:exclusive/></D:lockscope><D:locktype><D:write/></D:locktype><D:owner>me</D:owner></D:lockinfo>`
	if r := e.do("LOCK", e.at("/dst.txt"), lock, "Timeout", "Second-60"); r.Status != 200 {
		t.Fatalf("LOCK = %d %s", r.Status, r.Body)
	}
	if r := e.do("COPY", e.at("/src.txt"), "", "Destination", e.ts.URL+e.at("/dst.txt")); r.Status != 423 {
		t.Errorf("COPY onto a locked file = %d, want 423", r.Status)
	}
	if r := e.do("GET", e.at("/dst.txt"), ""); r.Body != "d" {
		t.Errorf("the locked file changed: %q", r.Body)
	}
}
