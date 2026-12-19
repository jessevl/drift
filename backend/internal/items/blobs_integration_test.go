// @file blobs_integration_test.go
// @description Tests how the item domain keeps blob references exact: saving documents, copying pages and files, purging, and deleting a workspace.
package items

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/blobs"
	"drift/internal/types"
)

func hashOf(s string) string {
	sum := sha256.Sum256([]byte(s))
	return hex.EncodeToString(sum[:])
}

func (w *world) refCount(sha string) int64 {
	w.t.Helper()
	var n int64
	if err := w.app.DB().NewQuery("SELECT refCount FROM blobs WHERE workspace = {:ws} AND sha256 = {:s}").Bind(dbx.Params{"ws": w.ws.Id, "s": sha}).Row(&n); err != nil {
		w.t.Fatalf("blob %s: %v", sha[:6], err)
	}
	return n
}

func (w *world) setDoc(id, doc string) {
	w.t.Helper()
	rec, err := w.app.FindRecordById("items", id)
	if err != nil {
		w.t.Fatal(err)
	}
	rec.Set("doc", doc)
	if err := w.app.Save(rec); err != nil {
		w.t.Fatal(err)
	}
}

func pageWith(hashes ...string) string {
	blocks := ""
	for i, h := range hashes {
		if i > 0 {
			blocks += ","
		}
		blocks += fmt.Sprintf(`"b%d":{"type":"Image","value":[{"props":{"src":"asset:%s"}}],"meta":{"order":%d}}`, i, h, i)
	}
	return "{" + blocks + "}"
}

func TestSavingADocumentTracksAssetReferences(t *testing.T) {
	w := newWorld(t)
	a, b := hashOf("img a"), hashOf("img b")
	page := w.add("", "Doc.dpage", types.TypePage)

	w.setDoc(page.Id, pageWith(a, b))
	if w.refCount(a) != 1 || w.refCount(b) != 1 {
		t.Fatalf("after adding: a=%d b=%d", w.refCount(a), w.refCount(b))
	}
	w.setDoc(page.Id, pageWith(b)) // a removed
	if w.refCount(a) != 0 || w.refCount(b) != 1 {
		t.Fatalf("after removing a: a=%d b=%d", w.refCount(a), w.refCount(b))
	}
	w.setDoc(page.Id, pageWith(b)) // unchanged save
	if w.refCount(b) != 1 {
		t.Fatalf("an unchanged save changed the count: %d", w.refCount(b))
	}

	// Creating an item with a document already in place references its assets too.
	col := mustCollection(t, w, "items")
	rec := newItemRecord(col, w.ws.Id, "Born.dpage", types.TypePage)
	rec.Set("doc", pageWith(a))
	if err := w.app.Save(rec); err != nil {
		t.Fatal(err)
	}
	if w.refCount(a) != 1 {
		t.Fatalf("a created with a doc: %d", w.refCount(a))
	}
}

func TestCopyingAPageIncrementsReferenceCounts(t *testing.T) {
	w := newWorld(t)
	h := hashOf("shared image")
	page := w.add("", "Doc.dpage", types.TypePage)
	w.setDoc(page.Id, pageWith(h))

	copies, err := Copy(w.app, "", []string{page.Id}, "")
	if err != nil {
		t.Fatal(err)
	}
	if w.refCount(h) != 2 {
		t.Fatalf("refCount after the copy = %d, want 2", w.refCount(h))
	}
	var linked int
	_ = w.app.DB().NewQuery("SELECT COUNT(*) FROM item_assets WHERE item = {:i}").Bind(dbx.Params{"i": copies[0]}).Row(&linked)
	if linked != 1 {
		t.Errorf("the copy has %d asset rows", linked)
	}

	// Purging the copy releases its reference again.
	if _, err := SoftDelete(w.app, copies[0]); err != nil {
		t.Fatal(err)
	}
	if err := PurgeRoot(w.app, copies[0]); err != nil {
		t.Fatal(err)
	}
	if w.refCount(h) != 1 {
		t.Fatalf("refCount after purging the copy = %d, want 1", w.refCount(h))
	}
}

// addFileWithBlob creates a file item the way an upload does: a stored blob, a version row, and currentVersion.
func (w *world) addFileWithBlob(parent, name string, data []byte) (item string, blob *blobs.Blob) {
	w.t.Helper()
	store := blobs.NewStore(w.app)
	b, err := store.Ingest(context.Background(), w.ws.Id, bytes.NewReader(data), "application/octet-stream")
	if err != nil {
		w.t.Fatal(err)
	}
	rec := w.addFile(parent, name, len(data))
	versionID := newID()
	_, err = w.app.DB().NewQuery(`INSERT INTO file_versions (id, item, blob, size, created) VALUES ({:id}, {:item}, {:blob}, {:size}, '2026-01-01 00:00:00.000Z')`).
		Bind(dbx.Params{"id": versionID, "item": rec.Id, "blob": b.ID, "size": len(data)}).Execute()
	if err != nil {
		w.t.Fatal(err)
	}
	if _, err := w.app.DB().NewQuery("UPDATE items SET currentVersion = {:v} WHERE id = {:i}").Bind(dbx.Params{"v": versionID, "i": rec.Id}).Execute(); err != nil {
		w.t.Fatal(err)
	}
	if err := blobs.AdjustRef(w.app, b.ID, +1, now()); err != nil {
		w.t.Fatal(err)
	}
	return rec.Id, b
}

func TestCopyingFilesSharesTheBlobs(t *testing.T) {
	w := newWorld(t)
	dir := w.add("", "Dir", types.TypeFolder)
	fileID, blob := w.addFileWithBlob(dir.Id, "photo.bin", []byte("photo bytes"))
	usedBefore := w.workspaceStorage()

	copies, err := Copy(w.app, "", []string{dir.Id}, "")
	if err != nil {
		t.Fatal(err)
	}
	if w.refCount(blob.SHA256) != 2 {
		t.Fatalf("refCount = %d, want 2", w.refCount(blob.SHA256))
	}
	if w.workspaceStorage() != usedBefore {
		t.Errorf("copying moved no bytes, but storageUsed went from %d to %d", usedBefore, w.workspaceStorage())
	}

	var newFile, current, versionItem string
	_ = w.app.DB().NewQuery("SELECT id FROM items WHERE parent = {:p}").Bind(dbx.Params{"p": copies[0]}).Row(&newFile)
	_ = w.app.DB().NewQuery("SELECT currentVersion FROM items WHERE id = {:i}").Bind(dbx.Params{"i": newFile}).Row(&current)
	_ = w.app.DB().NewQuery("SELECT item FROM file_versions WHERE id = {:v}").Bind(dbx.Params{"v": current}).Row(&versionItem)
	if newFile == fileID || versionItem != newFile {
		t.Fatalf("copy %s has currentVersion %q belonging to %q", newFile, current, versionItem)
	}
	assertCounters(t, w.app, w.ws.Id)

	// Purging the original keeps the bytes alive through the copy.
	if _, err := SoftDelete(w.app, dir.Id); err != nil {
		t.Fatal(err)
	}
	if err := PurgeRoot(w.app, dir.Id); err != nil {
		t.Fatal(err)
	}
	if w.refCount(blob.SHA256) != 1 {
		t.Fatalf("refCount after purging the original = %d, want 1", w.refCount(blob.SHA256))
	}
}

func (w *world) workspaceStorage() int64 {
	var n int64
	_ = w.app.DB().NewQuery("SELECT storageUsed FROM workspaces WHERE id = {:i}").Bind(dbx.Params{"i": w.ws.Id}).Row(&n)
	return n
}

func TestDeletingAWorkspaceDropsItsBlobsAndQueuesTheSweep(t *testing.T) {
	w := newWorld(t)
	_, blob := w.addFileWithBlob("", "a.bin", []byte("workspace bytes"))
	keep := newOtherWorkspace(t, w)
	_ = keep

	if err := w.app.Delete(w.ws); err != nil {
		t.Fatal(err)
	}
	if n := count(t, w, "blobs", "workspace = {:ws}", dbx.Params{"ws": w.ws.Id}); n != 0 {
		t.Errorf("%d blob rows left", n)
	}
	if n := count(t, w, "jobs", "type = 'gc' AND target = {:t}", dbx.Params{"t": blob.SHA256}); n != 1 {
		t.Errorf("%d sweep jobs queued, want 1", n)
	}
}

func TestACoverImageIsAnAssetReference(t *testing.T) {
	w := newWorld(t)
	h := hashOf("cover image")
	page := w.add("", "Doc.dpage", types.TypePage)
	folder := w.add("", "Plain", types.TypeFolder)

	set := func(id, cover string) {
		w.t.Helper()
		rec, err := w.app.FindRecordById("items", id)
		if err != nil {
			w.t.Fatal(err)
		}
		rec.Set("cover", cover)
		if err := w.app.Save(rec); err != nil {
			w.t.Fatal(err)
		}
	}

	set(page.Id, `{"kind":"image","src":"asset:`+h+`","attribution":"Photo by Someone"}`)
	if w.refCount(h) != 1 {
		t.Fatalf("refCount with a page cover = %d, want 1", w.refCount(h))
	}
	set(folder.Id, `{"kind":"image","src":"asset:`+h+`"}`)
	if w.refCount(h) != 2 {
		t.Fatalf("refCount with a folder cover too = %d, want 2", w.refCount(h))
	}
	set(page.Id, `{"kind":"gradient","value":"sunrise"}`)
	if w.refCount(h) != 1 {
		t.Fatalf("refCount after the page's cover became a gradient = %d, want 1", w.refCount(h))
	}

	// Saving the page's document leaves its cover's reference alone.
	set(page.Id, `{"kind":"image","src":"asset:`+h+`"}`)
	w.setDoc(page.Id, pageWith(hashOf("other")))
	if w.refCount(h) != 2 {
		t.Fatalf("refCount after a document save = %d, want 2", w.refCount(h))
	}
}
