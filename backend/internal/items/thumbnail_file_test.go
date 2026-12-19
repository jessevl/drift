// @file thumbnail_file_test.go
// @description Tests the thumbnail upload for files: a video or STL model takes a client-rendered picture (marked generated=client, referenced, `updated` unchanged), files with server thumbnails or other types are refused or left alone.
package items_test

import (
	"bytes"
	"context"
	"net/http"
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/blobs"
	"drift/internal/items"
)

func (a thumbnailAPI) file(name, mime string) string {
	a.t.Helper()
	store := blobs.NewStore(a.s.App)
	blob, err := store.Ingest(context.Background(), a.ws.Id, bytes.NewReader([]byte("bytes of "+name)), mime)
	if err != nil {
		a.t.Fatal(err)
	}
	var id string
	err = a.s.App.RunInTransaction(func(tx core.App) error {
		var err error
		id, _, err = items.CreateFile(tx, items.NewFile{Workspace: a.ws.Id, Name: name, Mime: mime, Blob: blob})
		return err
	})
	if err != nil {
		a.t.Fatal(err)
	}
	return id
}

func TestVideoAndModelsTakeAClientThumbnail(t *testing.T) {
	a := newThumbnailAPI(t)
	video := a.file("clip.mp4", "video/mp4")
	model := a.file("part.stl", "model/stl")
	before := ""
	_ = a.s.App.DB().NewQuery("SELECT updated FROM items WHERE id = {:id}").Bind(dbx.Params{"id": video}).Row(&before)

	for _, id := range []string{video, model} {
		if code, body := a.put(id, a.member, png(id)); code != http.StatusOK {
			t.Fatalf("%s: %d %v", id, code, body)
		}
		sha := a.thumbs(id)["m"]
		if len(sha) != 64 {
			t.Fatalf("thumbs of %s: %v", id, a.thumbs(id))
		}
		if n, refs := a.refs(sha); n != 1 || refs != 1 {
			t.Errorf("the picture has %d asset rows, refCount %d; want 1 and 1", n, refs)
		}
		var meta string
		_ = a.s.App.DB().NewQuery("SELECT meta FROM items WHERE id = {:id}").Bind(dbx.Params{"id": id}).Row(&meta)
		if !bytes.Contains([]byte(meta), []byte(`"generated":"client"`)) {
			t.Errorf("meta = %s", meta)
		}
	}
	after := ""
	_ = a.s.App.DB().NewQuery("SELECT updated FROM items WHERE id = {:id}").Bind(dbx.Params{"id": video}).Row(&after)
	if before != after {
		t.Errorf("a poster must not change `updated` (%s to %s)", before, after)
	}
	// A new picture from the client replaces the old one.
	first := a.thumbs(video)["m"]
	a.put(video, a.member, png("again"))
	if a.thumbs(video)["m"] == first {
		t.Error("a client thumbnail is replaceable")
	}
	if n, _ := a.refs(first); n != 0 {
		t.Errorf("old picture still referenced (%d)", n)
	}
}

func TestServerThumbnailsAreNotOverwrittenByTheClient(t *testing.T) {
	a := newThumbnailAPI(t)
	video := a.file("clip.mp4", "video/mp4")
	if _, err := a.s.App.DB().NewQuery(`UPDATE items SET thumbs = '{"m":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}' WHERE id = {:id}`).Bind(dbx.Params{"id": video}).Execute(); err != nil {
		t.Fatal(err)
	}
	if code, _ := a.put(video, a.member, png("late")); code != http.StatusOK {
		t.Fatalf("status %d", code)
	}
	if got := a.thumbs(video)["m"]; got != "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" {
		t.Errorf("server thumbnail was replaced: %s", got)
	}
	text := a.file("notes.txt", "text/plain")
	if code, _ := a.put(text, a.member, png("x")); code != http.StatusBadRequest {
		t.Errorf("a text file: status %d, want 400", code)
	}
	if code, _ := a.put(video, a.outsider, png("x")); code != http.StatusForbidden {
		t.Errorf("outsider: status %d, want 403", code)
	}
}
