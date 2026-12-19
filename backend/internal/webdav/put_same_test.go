// @file put_same_test.go
// @description A PUT whose bytes equal the current version succeeds without adding a version; changed bytes still do.
package webdav_test

import (
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/config"
)

func TestPutOfIdenticalBytesAddsNoVersion(t *testing.T) {
	e := newEnv(t, config.Config{})
	if r := e.do("PUT", e.at("/same.txt"), "hello", "Content-Type", "text/plain"); r.Status != 201 {
		t.Fatalf("first PUT = %d", r.Status)
	}
	id := e.itemID("", "same.txt")
	versions := func() (n int) {
		_ = e.s.App.DB().NewQuery("SELECT COUNT(*) FROM file_versions WHERE item = {:id}").Bind(dbx.Params{"id": id}).Row(&n)
		return n
	}
	etag := e.do("GET", e.at("/same.txt"), "").Header.Get("ETag")
	r := e.do("PUT", e.at("/same.txt"), "hello", "Content-Type", "text/plain")
	if r.Status != 204 && r.Status != 201 {
		t.Fatalf("PUT of the same bytes = %d, want success", r.Status)
	}
	if n := versions(); n != 1 {
		t.Errorf("versions after an identical PUT = %d, want 1", n)
	}
	if got := r.Header.Get("ETag"); got != "" && got != etag {
		t.Errorf("ETag changed from %q to %q", etag, got)
	}
	if r := e.do("PUT", e.at("/same.txt"), "different"); r.Status != 204 && r.Status != 201 {
		t.Fatalf("PUT of new bytes = %d", r.Status)
	}
	if n := versions(); n != 2 {
		t.Errorf("versions after a changed PUT = %d, want 2", n)
	}
}

// A package is a function of the content, not of the item: the same page stored as two items downloads as the same
// bytes, so a copy through WebDAV (rclone) compares equal. The manifest names an item only for page folders.
func TestPackageOfACopiedPageIsByteIdentical(t *testing.T) {
	e := newEnv(t, config.Config{})
	e.do("PUT", e.at("/A.dpage"), pageV1)
	first := e.do("GET", e.at("/A.dpage"), "")
	if first.Status != 200 {
		t.Fatalf("GET A = %d", first.Status)
	}
	e.do("PUT", e.at("/B.dpage"), first.Body)
	if second := e.do("GET", e.at("/B.dpage"), ""); second.Body != first.Body {
		t.Errorf("the copy's package differs (%d and %d bytes)", len(first.Body), len(second.Body))
	}
}
