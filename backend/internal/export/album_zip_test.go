// @file album_zip_test.go
// @description The album download: a manual album's live photos in one zip named after the album, name clashes renamed, trashed photos left out, smart albums and outsiders refused.
// Used by: go test.
package export_test

import (
	"bytes"
	"net/http"
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/testutil"
	"drift/internal/types"
)

func (w *world) addToAlbum(album, item string, order int) {
	w.t.Helper()
	if _, err := w.s.App.DB().NewQuery("INSERT INTO album_items (id, created, workspace, album, item, `order`, addedBy) VALUES ({:id}, '', {:ws}, {:a}, {:i}, {:o}, '')").
		Bind(dbx.Params{"id": "ai" + item, "ws": w.ws.Id, "a": album, "i": item, "o": order}).Execute(); err != nil {
		w.t.Fatal(err)
	}
}

func TestAlbumDownloadStreamsTheLivePhotosOfAManualAlbum(t *testing.T) {
	w := newWorld(t)
	album := w.item("", "Summer", types.TypeAlbum)
	w.setDoc(album, `{"version":1,"kind":"manual","sort":"taken"}`)
	a, b := noise(3000), noise(2000)
	one, two := w.file("", "IMG_1.jpg", a), w.file("", "IMG_1.jpg", b)
	gone := w.file("", "gone.jpg", noise(100))
	w.addToAlbum(album.Id, one.Id, 1)
	w.addToAlbum(album.Id, two.Id, 2)
	w.addToAlbum(album.Id, gone.Id, 3)
	if _, err := w.s.App.DB().NewQuery("UPDATE items SET deleted = '2026-01-01 00:00:00.000Z' WHERE id = {:i}").Bind(dbx.Params{"i": gone.Id}).Execute(); err != nil {
		t.Fatal(err)
	}

	rec := w.s.Do(testutil.Request{Method: "POST", URL: "/api/albums/" + album.Id + "/download", Token: w.token})
	if rec.Code != http.StatusOK || rec.Header().Get("Content-Type") != "application/zip" {
		t.Fatalf("download = %d %s", rec.Code, rec.Header().Get("Content-Type"))
	}
	if cd := rec.Header().Get("Content-Disposition"); !bytes.Contains([]byte(cd), []byte("Summer.zip")) {
		t.Errorf("Content-Disposition = %q", cd)
	}
	files, names := unzip(t, rec.Body.Bytes())
	if len(names) != 2 || files["IMG_1.jpg"] == nil || files["IMG_1 (2).jpg"] == nil {
		t.Fatalf("entries = %v", names)
	}
	if !bytes.Equal(contentOf(t, files["IMG_1.jpg"]), a) || !bytes.Equal(contentOf(t, files["IMG_1 (2).jpg"]), b) {
		t.Error("contents differ")
	}

	if rec := w.s.Do(testutil.Request{Method: "POST", URL: "/api/albums/" + album.Id + "/download", Token: w.outsider}); rec.Code != http.StatusForbidden {
		t.Errorf("outsider = %d", rec.Code)
	}
	smart := w.item("", "Smart", types.TypeAlbum)
	if _, err := w.s.App.DB().NewQuery(`UPDATE items SET doc = '{"version":1,"kind":"smart","sort":"taken"}' WHERE id = {:i}`).Bind(dbx.Params{"i": smart.Id}).Execute(); err != nil {
		t.Fatal(err)
	}
	if rec := w.s.Do(testutil.Request{Method: "POST", URL: "/api/albums/" + smart.Id + "/download", Token: w.token}); rec.Code != http.StatusBadRequest {
		t.Errorf("smart album = %d", rec.Code)
	}
}
