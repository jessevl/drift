// @file thumbnail_test.go
// @description Tests PUT /api/items/{id}/thumbnail: access, validation, the reference that keeps the blob readable and counted, and replacing a thumbnail.
package items_test

import (
	"bytes"
	"crypto/sha256"
	"encoding/json"
	"image"
	"image/color"
	"image/draw"
	stdpng "image/png"
	"net/http"
	"os"
	"path/filepath"
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tests"
	"github.com/gen2brain/webp"

	"drift/internal/blobs"
	"drift/internal/items"
	"drift/internal/testutil"
	"drift/internal/workspaces"
)

// png returns a real 600 x 400 PNG whose colour depends on seed, so different seeds are different blobs.
func png(seed string) string {
	img := image.NewNRGBA(image.Rect(0, 0, 600, 400))
	// The colour comes from a hash of the seed: summing the seed's bytes gave two random item ids the same picture
	// once in 256 runs, and tests that count references to a picture then failed.
	h := sha256.Sum256([]byte(seed))
	c := color.NRGBA{R: h[0], G: h[1], B: h[2], A: 255}
	draw.Draw(img, img.Bounds(), &image.Uniform{C: c}, image.Point{}, draw.Src)
	var buf bytes.Buffer
	if err := stdpng.Encode(&buf, img); err != nil {
		panic(err)
	}
	return buf.String()
}

type thumbnailAPI struct {
	*api
}

func newThumbnailAPI(t *testing.T) thumbnailAPI {
	s := testutil.NewServer(t, func(app *tests.TestApp) {
		workspaces.RegisterHooks(app)
		items.RegisterHooks(app)
		app.OnServe().BindFunc(func(se *core.ServeEvent) error {
			items.RegisterRoutes(se.Router)
			items.RegisterThumbnailRoute(se.Router, blobs.NewStore(app), nil)
			return se.Next()
		})
	})
	member := testutil.CreateUser(t, s.App, "member@example.com")
	outsider := testutil.CreateUser(t, s.App, "outsider@example.com")
	testutil.CreateWorkspace(t, s.App, outsider, "Elsewhere")
	return thumbnailAPI{&api{t: t, s: s, member: testutil.Token(t, member), outsider: testutil.Token(t, outsider),
		ws: testutil.CreateWorkspace(t, s.App, member, "Team"), memberUser: member}}
}

func (a thumbnailAPI) put(id, token, body string) (int, map[string]any) {
	a.t.Helper()
	rec := a.s.Do(testutil.Request{Method: http.MethodPut, URL: "/api/items/" + id + "/thumbnail", Token: token, Body: body, ContentType: "image/png"})
	return a.decode(rec)
}

func (a thumbnailAPI) thumbs(id string) map[string]string {
	a.t.Helper()
	rec, err := a.s.App.FindRecordById("items", id)
	if err != nil {
		a.t.Fatal(err)
	}
	var out map[string]string
	if raw := rec.GetString("thumbs"); raw != "" {
		_ = json.Unmarshal([]byte(raw), &out)
	}
	return out
}

func (a thumbnailAPI) refs(sha string) (assets, refCount int) {
	a.t.Helper()
	err := a.s.App.DB().NewQuery(`SELECT COUNT(a.id) AS n, MAX(b.refCount) AS r FROM blobs b LEFT JOIN item_assets a ON a.blob = b.id
		WHERE b.sha256 = {:sha}`).Bind(dbx.Params{"sha": sha}).Row(&assets, &refCount)
	if err != nil {
		a.t.Fatal(err)
	}
	return assets, refCount
}

func TestThumbnailAccessAndValidation(t *testing.T) {
	a := newThumbnailAPI(t)
	board := a.create("", "Plan.dboard", "whiteboard")
	page := a.create("", "Notes.dpage", "page")

	cases := []struct {
		name  string
		id    string
		token string
		body  string
		want  int
	}{
		{"anonymous", board, "", png("x"), http.StatusUnauthorized},
		{"outsider", board, a.outsider, png("x"), http.StatusForbidden},
		{"a page", page, a.member, png("x"), http.StatusBadRequest},
		{"not an image", board, a.member, "GIF89a", http.StatusBadRequest},
		{"unknown item", "nonexistent0000", a.member, png("x"), http.StatusNotFound},
		{"too large", board, a.member, png("x") + string(bytes.Repeat([]byte("x"), 3<<20)), http.StatusRequestEntityTooLarge},
		{"a PNG signature and nothing else", board, a.member, "\x89PNG\r\n\x1a\n" + "junk", http.StatusBadRequest},
		{"a PNG cut off after its header", board, a.member, png("cut")[:60], http.StatusBadRequest},
		{"a script behind a PNG signature", board, a.member, "\x89PNG\r\n\x1a\n<script>alert(1)</script>", http.StatusBadRequest},
		{"ok", board, a.member, png("one"), http.StatusOK},
	}
	for _, c := range cases {
		if code, body := a.put(c.id, c.token, c.body); code != c.want {
			t.Errorf("%s: %d %v, want %d", c.name, code, body, c.want)
		}
	}
}

func TestThumbnailIsReferencedAndReplaced(t *testing.T) {
	a := newThumbnailAPI(t)
	board := a.create("", "Plan.dboard", "whiteboard")

	code, body := a.put(board, a.member, png("first"))
	if code != http.StatusOK {
		t.Fatalf("first thumbnail: %d %v", code, body)
	}
	first := a.thumbs(board)["m"]
	if len(first) != 64 {
		t.Fatalf("thumbs %v", a.thumbs(board))
	}
	if n, refs := a.refs(first); n != 1 || refs != 1 {
		t.Fatalf("first thumbnail has %d asset rows, refCount %d; want 1 and 1", n, refs)
	}

	// Saving the board's document must not drop the thumbnail's reference.
	rec, _ := a.s.App.FindRecordById("items", board)
	rec.Set("doc", `{"elements":{},"appState":{},"files":{}}`)
	if err := a.s.App.Save(rec); err != nil {
		t.Fatal(err)
	}
	if n, refs := a.refs(first); n != 1 || refs != 1 {
		t.Fatalf("after a document save: %d asset rows, refCount %d", n, refs)
	}

	// The same picture again changes nothing; a new picture moves the reference.
	a.put(board, a.member, png("first"))
	if n, refs := a.refs(first); n != 1 || refs != 1 {
		t.Fatalf("same thumbnail twice: %d asset rows, refCount %d", n, refs)
	}
	a.put(board, a.member, png("second"))
	second := a.thumbs(board)["m"]
	if second == first {
		t.Fatal("the thumbnail did not change")
	}
	if n, refs := a.refs(first); n != 0 || refs != 0 {
		t.Errorf("old thumbnail: %d asset rows, refCount %d; want 0 and 0", n, refs)
	}
	if n, refs := a.refs(second); n != 1 || refs != 1 {
		t.Errorf("new thumbnail: %d asset rows, refCount %d; want 1 and 1", n, refs)
	}
}

func TestCopyOfABoardKeepsItsThumbnailReferenced(t *testing.T) {
	a := newThumbnailAPI(t)
	board := a.create("", "Plan.dboard", "whiteboard")
	folder := a.create("", "Elsewhere", "folder")
	a.put(board, a.member, png("picture"))
	sha := a.thumbs(board)["m"]

	body, _ := json.Marshal(map[string]any{"ids": []string{board}, "target": folder})
	if code, resp := a.call("POST", "/api/items/copy", a.member, string(body)); code != http.StatusOK {
		t.Fatalf("copy: %d %v", code, resp)
	}
	if n, refs := a.refs(sha); n != 2 || refs != 2 {
		t.Fatalf("after a copy: %d asset rows, refCount %d; want 2 and 2", n, refs)
	}
}

func TestThumbnailHasSmallAndMediumSizes(t *testing.T) {
	a := newThumbnailAPI(t)
	board := a.create("", "Plan.dboard", "whiteboard")
	if code, body := a.put(board, a.member, png("sizes")); code != http.StatusOK {
		t.Fatalf("put: %d %v", code, body)
	}
	got := a.thumbs(board)
	if got["m"] == "" || got["s"] == "" {
		t.Fatalf("thumbs %v: want both m and s", got)
	}
	for variant, longest := range map[string]int{"m": 600, "s": 256} {
		data, err := os.ReadFile(a.variantPath(got[variant], variant))
		if err != nil {
			t.Fatalf("variant %s is not stored: %v", variant, err)
		}
		cfg, err := webp.DecodeConfig(bytes.NewReader(data))
		if err != nil {
			t.Fatalf("variant %s is not a WebP: %v", variant, err)
		}
		if cfg.Width != longest {
			t.Errorf("variant %s is %d px wide, want %d", variant, cfg.Width, longest)
		}
	}
}

func (a thumbnailAPI) variantPath(sha, variant string) string {
	return filepath.Join(a.s.App.DataDir(), "storage", blobs.VariantKey(sha, variant))
}
