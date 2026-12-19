// @file whiteboard_package_test.go
// @description A whiteboard with an image survives the trip the user can make with it: download it as a `.dboard` package, upload the package again, and the new board holds the same scene and references the same image.
package uploads_test

import (
	"bytes"
	"context"
	"encoding/json"
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/export"
	"drift/internal/testutil"
	"drift/internal/types/pkg"
	"drift/internal/uploads"
)

func TestWhiteboardPackageDownloadThenUploadGivesTheSameScene(t *testing.T) {
	e := newEnv(t, 0)
	image := []byte("\x89PNG\r\n\x1a\n not a real picture")
	blob, err := e.svc.Store.Ingest(context.Background(), e.ws.Id, bytes.NewReader(image), "image/png")
	if err != nil {
		t.Fatal(err)
	}

	scene := `{"elements":{` +
		`"r1":{"id":"r1","type":"rectangle","x":10,"y":20,"width":100,"height":50,"version":3,"versionNonce":7,"isDeleted":false,"index":"a0"},` +
		`"i1":{"id":"i1","type":"image","fileId":"f1","x":0,"y":0,"width":64,"height":48,"version":1,"versionNonce":9,"isDeleted":false,"index":"a1"},` +
		`"gone":{"id":"gone","type":"ellipse","version":4,"versionNonce":2,"isDeleted":true,"index":"a2"}},` +
		`"appState":{},` +
		`"files":{"f1":{"id":"f1","mimeType":"image/png","created":1700000000000,"asset":"asset:` + blob.SHA256 + `"}}}`
	board := testutil.CreateItem(t, e.s.App, e.ws, "", "Scene.dboard", "whiteboard")
	board.Set("doc", scene)
	if err := e.s.App.Save(board); err != nil {
		t.Fatal(err)
	}

	document, err := export.DocumentOf(e.s.App.DB(), e.svc.Store, board.Id)
	if err != nil {
		t.Fatal(err)
	}
	if len(document.Assets) != 1 || document.Assets[0].SHA256 != blob.SHA256 {
		t.Fatalf("the package should carry the image, has %+v", document.Assets)
	}
	var packaged bytes.Buffer
	if err := pkg.Write(&packaged, document, e.svc.Store); err != nil {
		t.Fatal(err)
	}

	res := e.upload("Copy.dboard", "", "suffix", packaged.String())
	if res.Header().Get(uploads.HeaderType) != "whiteboard" {
		t.Fatalf("headers = %v", res.Header())
	}
	copyID := res.Header().Get(uploads.HeaderItem)
	if copyID == board.Id {
		t.Fatal("the upload should create a new board")
	}

	var stored string
	if err := e.s.App.DB().NewQuery("SELECT doc FROM items WHERE id = {:id}").Bind(dbx.Params{"id": copyID}).Row(&stored); err != nil {
		t.Fatal(err)
	}
	var want, got any
	if err := json.Unmarshal([]byte(scene), &want); err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal([]byte(stored), &got); err != nil {
		t.Fatalf("stored document %q: %v", stored, err)
	}
	wantJSON, _ := json.Marshal(want)
	gotJSON, _ := json.Marshal(got)
	if !bytes.Equal(wantJSON, gotJSON) {
		t.Errorf("scene changed on the round trip:\n got %s\nwant %s", gotJSON, wantJSON)
	}
	if n := e.count("SELECT COUNT(*) FROM item_assets WHERE item = {:id}", dbx.Params{"id": copyID}); n != 1 {
		t.Errorf("the uploaded board references %d images, want 1", n)
	}
}
