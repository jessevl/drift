// @file saveasset_test.go
// @description Tests "Save to drive": an inline asset becomes a file item on the same blob (refCount +1, quota unchanged), with name conflicts, bad input and access handled.
package items

import (
	"bytes"
	"context"
	"net/http"
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/blobs"
	"drift/internal/types"
)

func TestSaveAssetCreatesAFileOnTheSameBlob(t *testing.T) {
	w := newWorld(t)
	store := blobs.NewStore(w.app)
	b, err := store.Ingest(context.Background(), w.ws.Id, bytes.NewReader(bytes.Repeat([]byte("png"), 500)), "image/png")
	if err != nil {
		t.Fatal(err)
	}
	page := w.add("", "Doc.dpage", types.TypePage)
	w.setDoc(page.Id, pageWith(b.SHA256))
	if w.refCount(b.SHA256) != 1 {
		t.Fatalf("refCount before = %d", w.refCount(b.SHA256))
	}
	var used int64
	q := func() int64 {
		var n int64
		if err := w.app.DB().NewQuery("SELECT storageUsed FROM workspaces WHERE id = {:w}").Bind(dbx.Params{"w": w.ws.Id}).Row(&n); err != nil {
			t.Fatal(err)
		}
		return n
	}
	used = q()
	folder := w.add("", "Pictures", types.TypeFolder)

	id, name, err := SaveAsset(w.app, w.ws.Id, folder.Id, "photo.png", b.SHA256, w.user.Id)
	if err != nil || name != "photo.png" {
		t.Fatalf("save = %q %v", name, err)
	}
	r := w.get(id)
	if r.Type != types.TypeFile || r.Parent != folder.Id || r.Size != b.Size {
		t.Errorf("file = %+v", r)
	}
	var mime, version string
	if err := w.app.DB().NewQuery("SELECT mime, currentVersion FROM items WHERE id = {:i}").Bind(dbx.Params{"i": id}).Row(&mime, &version); err != nil || mime != "image/png" || version == "" {
		t.Errorf("mime %q, version %q (%v)", mime, version, err)
	}
	if w.refCount(b.SHA256) != 2 {
		t.Errorf("refCount = %d, want 2", w.refCount(b.SHA256))
	}
	if q() != used {
		t.Errorf("storageUsed changed %d -> %d", used, q())
	}
	assertCounters(t, w.app, w.ws.Id)

	// Same name again gets a suffix.
	if _, name, err = SaveAsset(w.app, w.ws.Id, folder.Id, "photo.png", b.SHA256, w.user.Id); err != nil || name != "photo (2).png" {
		t.Errorf("second save = %q %v", name, err)
	}
	// The root works, a blank name and an unreferenced hash do not.
	if _, _, err = SaveAsset(w.app, w.ws.Id, "root", "at root.png", b.SHA256, w.user.Id); err != nil {
		t.Errorf("root save: %v", err)
	}
	_, _, err = SaveAsset(w.app, w.ws.Id, "", "  ", b.SHA256, w.user.Id)
	wantStatus(t, err, http.StatusBadRequest)
	_, _, err = SaveAsset(w.app, w.ws.Id, "", "x.png", hashOf("unknown"), w.user.Id)
	wantStatus(t, err, http.StatusNotFound)
	_, _, err = SaveAsset(w.app, w.ws.Id, "nope", "x.png", b.SHA256, w.user.Id)
	wantStatus(t, err, http.StatusNotFound)
}
