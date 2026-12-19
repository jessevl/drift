// @file package_test.go
// @description The `.dalbum` package round trip: a manual album exports its photos as content hashes and names, an upload into a workspace resolves the entries to photos with the same bytes and skips the ones it does not hold, and the stored document never keeps the list.
package albums_test

import (
	"bytes"
	"context"
	"encoding/json"
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/albumdoc"
	"drift/internal/blobs"
	"drift/internal/export"
	"drift/internal/items"
	"drift/internal/testutil"
	"drift/internal/types/pkg"
)

// withBytes creates a photo whose current version is a blob with these bytes.
func (a *api) withBytes(ws *core.Record, name, content string) (id, sha string) {
	a.t.Helper()
	store := blobs.NewStore(a.s.App)
	b, err := store.Ingest(context.Background(), ws.Id, bytes.NewReader([]byte(content)), "image/jpeg")
	if err != nil {
		a.t.Fatal(err)
	}
	item := testutil.CreateItem(a.t, a.s.App, ws, "", name, "file")
	version := core.GenerateDefaultRandomId()
	if _, err := a.s.App.DB().NewQuery(`INSERT INTO file_versions (id, item, blob, size, created) VALUES ({:id}, {:item}, {:blob}, {:size}, '')`).
		Bind(dbx.Params{"id": version, "item": item.Id, "blob": b.ID, "size": b.Size}).Execute(); err != nil {
		a.t.Fatal(err)
	}
	if _, err := a.s.App.DB().NewQuery("UPDATE items SET currentVersion = {:v}, mime = 'image/jpeg', takenAt = '2026-01-01 10:00:00.000Z' WHERE id = {:i}").
		Bind(dbx.Params{"v": version, "i": item.Id}).Execute(); err != nil {
		a.t.Fatal(err)
	}
	return item.Id, b.SHA256
}

func TestAlbumPackageRoundTripWithUnresolvedEntries(t *testing.T) {
	a := newAPI(t)
	p1, s1 := a.withBytes(a.ws, "one.jpg", "first photo")
	p2, s2 := a.withBytes(a.ws, "two.jpg", "second photo")
	a.edit(`{"add":` + jsonIDs(p1, p2) + `}`)
	a.edit(`{"moveBefore":{"id":"` + p2 + `","before":"` + p1 + `"}}`)

	doc, err := export.DocumentOf(a.s.App.DB(), nil, a.album)
	if err != nil {
		t.Fatal(err)
	}
	var out albumdoc.Doc
	if err := json.Unmarshal(doc.Doc, &out); err != nil {
		t.Fatal(err)
	}
	if len(out.Entries) != 2 || out.Entries[0].SHA256 != s2 || out.Entries[0].Name != "two.jpg" || out.Entries[1].SHA256 != s1 {
		t.Fatalf("entries = %+v", out.Entries)
	}
	var buf bytes.Buffer
	if err := pkg.Write(&buf, doc, nil); err != nil {
		t.Fatal(err)
	}
	read, err := pkg.Read(bytes.NewReader(buf.Bytes()), int64(buf.Len()))
	if err != nil {
		t.Fatalf("a .dalbum package must validate: %v", err)
	}

	// Another workspace holds only the second photo's bytes (and one more of its own).
	q2, _ := a.withBytes(a.otherWS, "copy-of-two.jpg", "second photo")
	a.withBytes(a.otherWS, "unrelated.jpg", "something else")
	tx := a.s.App
	user := a.userID("o@example.com")
	var report items.AlbumReport
	id, _, err := items.CreateNative(tx, items.NewNative{Workspace: a.otherWS.Id, Name: "Lisbon.dalbum", Type: "album", Actor: user, Doc: read.Doc, Meta: read.Meta, Report: &report})
	if err != nil {
		t.Fatal(err)
	}
	if report.Total != 2 || len(report.Unresolved) != 1 || report.Unresolved[0] != "one.jpg" {
		t.Errorf("report = %+v, want one.jpg unresolved of 2", report)
	}
	if got := report.Warning(); got != "1 of 2 photos are not in this workspace and were left out: one.jpg" {
		t.Errorf("warning = %q", got)
	}
	var members []string
	if err := tx.DB().NewQuery("SELECT item FROM album_items WHERE album = {:a} ORDER BY `order`").Bind(dbx.Params{"a": id}).Column(&members); err != nil {
		t.Fatal(err)
	}
	if len(members) != 1 || members[0] != q2 {
		t.Errorf("members = %v, want only %s (the entry this workspace has bytes for)", members, q2)
	}
	var stored string
	_ = tx.DB().NewQuery("SELECT doc FROM items WHERE id = {:i}").Bind(dbx.Params{"i": id}).Row(&stored)
	if strings.Contains(stored, "entries") {
		t.Errorf("the stored document keeps the list: %s", stored)
	}
}

func TestAlbumReportWarningNamesAtMostFive(t *testing.T) {
	r := items.AlbumReport{Total: 9, Unresolved: []string{"a", "b", "c", "d", "e", "f", "g"}}
	if got := r.Warning(); got != "7 of 9 photos are not in this workspace and were left out: a, b, c, d, e and 2 more" {
		t.Errorf("warning = %q", got)
	}
	if got := (items.AlbumReport{Total: 3}).Warning(); got != "" {
		t.Errorf("a fully resolved album has no warning, got %q", got)
	}
}
