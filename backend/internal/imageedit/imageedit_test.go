// @file imageedit_test.go
// @description Shared helpers of the photo editor endpoint tests: a server with the routes, uploads of originals, multipart saves and reads of the stored versions.
package imageedit_test

import (
	"bytes"
	"context"
	"encoding/json"
	"image"
	"image/jpeg"
	"io"
	"mime/multipart"
	"net/http"
	"os"
	"path/filepath"
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tests"

	"drift/internal/blobs"
	"drift/internal/imageedit"
	"drift/internal/items"
	"drift/internal/testutil"
	"drift/internal/uploads"
	"drift/internal/workspaces"
)

type world struct {
	t        *testing.T
	s        *testutil.Server
	up       *uploads.Service
	store    *blobs.Store
	user     *core.Record
	member   string
	outsider string
	ws       *core.Record
}

func newWorld(t *testing.T) *world {
	w := &world{t: t}
	w.s = testutil.NewServer(t, func(app *tests.TestApp) {
		workspaces.RegisterHooks(app)
		items.RegisterHooks(app)
		w.store = blobs.NewStore(app)
		w.up = &uploads.Service{App: app, Store: w.store}
		svc := &imageedit.Service{App: app, Store: w.store, Uploads: w.up}
		app.OnServe().BindFunc(func(se *core.ServeEvent) error {
			svc.RegisterRoutes(se.Router)
			return se.Next()
		})
	})
	w.user = testutil.CreateUser(t, w.s.App, "member@example.com")
	w.member = testutil.Token(t, w.user)
	w.outsider = testutil.Token(t, testutil.CreateUser(t, w.s.App, "outsider@example.com"))
	w.ws = testutil.CreateWorkspace(t, w.s.App, w.user, "Team")
	return w
}

func (w *world) put(name string, data []byte) string {
	w.t.Helper()
	staged := filepath.Join(w.t.TempDir(), "staged")
	if err := os.WriteFile(staged, data, 0o644); err != nil {
		w.t.Fatal(err)
	}
	res, err := w.up.Complete(context.Background(), uploads.Input{Workspace: w.ws.Id, Name: name, Conflict: uploads.Suffix, Actor: w.user.Id, Path: staged})
	if err != nil || res.Status != uploads.Created {
		w.t.Fatalf("put %s: %+v %v", name, res, err)
	}
	return res.Item
}

func (w *world) version(id string) string {
	w.t.Helper()
	var v string
	if err := w.s.App.DB().NewQuery("SELECT currentVersion FROM items WHERE id = {:id}").Bind(dbx.Params{"id": id}).Row(&v); err != nil {
		w.t.Fatal(err)
	}
	return v
}

// call sends a JSON request and decodes the JSON answer.
func (w *world) call(method, url, token, body string) (int, map[string]any) {
	w.t.Helper()
	rec := w.s.Do(testutil.Request{Method: method, URL: url, Token: token, Body: body})
	var out map[string]any
	_ = json.Unmarshal(rec.Body.Bytes(), &out)
	return rec.Code, out
}

// save posts a rendered picture with its recipe as a multipart form.
func (w *world) save(token, id, opened, base, recipe string, picture []byte) (int, map[string]any) {
	w.t.Helper()
	var body bytes.Buffer
	mw := multipart.NewWriter(&body)
	_ = mw.WriteField("version", opened)
	_ = mw.WriteField("base", base)
	_ = mw.WriteField("recipe", recipe)
	if picture != nil {
		part, _ := mw.CreateFormFile("file", "edit")
		_, _ = part.Write(picture)
	}
	_ = mw.Close()
	rec := w.s.Do(testutil.Request{Method: http.MethodPost, URL: "/api/items/" + id + "/image-edit", Token: token, Body: body.String(), ContentType: mw.FormDataContentType()})
	var out map[string]any
	_ = json.Unmarshal(rec.Body.Bytes(), &out)
	return rec.Code, out
}

// current returns the bytes, type and meta of the file's current version, and the item's name.
func (w *world) current(id string) (data []byte, mime, meta, editBase, name string) {
	w.t.Helper()
	var sha string
	if err := w.s.App.DB().NewQuery(`SELECT b.sha256, v.mime, COALESCE(v.meta, ''), v.editBase, i.name FROM items i JOIN file_versions v ON v.id = i.currentVersion JOIN blobs b ON b.id = v.blob WHERE i.id = {:id}`).
		Bind(dbx.Params{"id": id}).Row(&sha, &mime, &meta, &editBase, &name); err != nil {
		w.t.Fatal(err)
	}
	rc, _, _, err := w.store.Open(sha)
	if err != nil {
		w.t.Fatal(err)
	}
	defer rc.Close()
	data, err = io.ReadAll(rc)
	if err != nil {
		w.t.Fatal(err)
	}
	return data, mime, meta, editBase, name
}

func jpegBytes(w, h int) []byte {
	img := image.NewNRGBA(image.Rect(0, 0, w, h))
	for i := range img.Pix {
		img.Pix[i] = 200
	}
	var buf bytes.Buffer
	_ = jpeg.Encode(&buf, img, &jpeg.Options{Quality: 90})
	return buf.Bytes()
}
