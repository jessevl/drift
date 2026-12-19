// @file thumbnail_strip_test.go
// @description The scrub strip of a video: a WebP of side-by-side frames is stored as the `strip` variant and described by meta.strip; wrong sizes, other types and non-WebP bodies are refused.
// Used by: go test.
package items_test

import (
	"bytes"
	"image"
	"image/jpeg"
	"net/http"
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"
	"github.com/gen2brain/webp"

	"drift/internal/blobs"
	"drift/internal/testutil"
)

func stripWebP(t *testing.T, w, h int) string {
	t.Helper()
	var buf bytes.Buffer
	if err := webp.Encode(&buf, image.NewNRGBA(image.Rect(0, 0, w, h)), webp.Options{Quality: 50}); err != nil {
		t.Fatal(err)
	}
	return buf.String()
}

func (a thumbnailAPI) putStrip(id, token, query, body string) int {
	a.t.Helper()
	rec := a.s.Do(testutil.Request{Method: http.MethodPut, URL: "/api/items/" + id + "/thumbnail?" + query, Token: token, Body: body, ContentType: "image/webp"})
	return rec.Code
}

// A browser that cannot encode WebP sends a JPEG strip: it is stored beside (never together with) a WebP one and served by ?v=strip.
func TestAVideoTakesAJPEGScrubStrip(t *testing.T) {
	a := newThumbnailAPI(t)
	video := a.file("clip.mp4", "video/mp4")
	var buf bytes.Buffer
	if err := jpeg.Encode(&buf, image.NewNRGBA(image.Rect(0, 0, 160, 30)), nil); err != nil {
		t.Fatal(err)
	}
	if code := a.putStrip(video, a.member, "strip=4&duration=12.5", stripWebP(t, 160, 30)); code != http.StatusOK {
		t.Fatalf("webp strip = %d", code)
	}
	if code := a.putStrip(video, a.member, "strip=4&duration=12.5", buf.String()); code != http.StatusOK {
		t.Fatalf("jpeg strip = %d", code)
	}
	var sha string
	_ = a.s.App.DB().NewQuery("SELECT b.sha256 FROM items i JOIN file_versions v ON v.id = i.currentVersion JOIN blobs b ON b.id = v.blob WHERE i.id = {:id}").Bind(dbx.Params{"id": video}).Row(&sha)
	fs, _ := a.s.App.NewFilesystem()
	defer fs.Close()
	if ok, _ := fs.Exists(blobs.VariantKey(sha, blobs.VariantStripJPEG)); !ok {
		t.Error("the JPEG strip was not stored")
	}
	if ok, _ := fs.Exists(blobs.VariantKey(sha, blobs.VariantStrip)); ok {
		t.Error("the WebP strip it replaced was kept")
	}
	if code := a.putStrip(video, a.member, "strip=4&duration=1", strings.Repeat("x", 64)); code != http.StatusBadRequest {
		t.Errorf("a body that is neither = %d, want 400", code)
	}
}

func TestAVideoTakesAScrubStrip(t *testing.T) {
	a := newThumbnailAPI(t)
	video := a.file("clip.mp4", "video/mp4")
	other := a.file("notes.txt", "text/plain")

	if code := a.putStrip(video, a.member, "strip=4&duration=12.5", stripWebP(t, 160, 30)); code != http.StatusOK {
		t.Fatalf("strip = %d", code)
	}
	var meta, sha string
	_ = a.s.App.DB().NewQuery("SELECT meta FROM items WHERE id = {:id}").Bind(dbx.Params{"id": video}).Row(&meta)
	if !bytes.Contains([]byte(meta), []byte(`"strip":{"frames":4,"duration":12.5`)) {
		t.Errorf("meta = %s", meta)
	}
	_ = a.s.App.DB().NewQuery("SELECT b.sha256 FROM items i JOIN file_versions v ON v.id = i.currentVersion JOIN blobs b ON b.id = v.blob WHERE i.id = {:id}").Bind(dbx.Params{"id": video}).Row(&sha)
	fs, _ := a.s.App.NewFilesystem()
	defer fs.Close()
	if ok, _ := fs.Exists(blobs.VariantKey(sha, blobs.VariantStrip)); !ok {
		t.Error("the strip variant was not stored")
	}

	for name, c := range map[string]struct {
		id, token, query, body string
	}{
		"width not a multiple of the frames": {video, a.member, "strip=4&duration=1", stripWebP(t, 150, 30)},
		"a frame too large":                  {video, a.member, "strip=2&duration=1", stripWebP(t, 1200, 30)},
		"not a webp":                         {video, a.member, "strip=4&duration=1", "plain text that is long enough to pass for a header"},
		"no duration":                        {video, a.member, "strip=4", stripWebP(t, 160, 30)},
		"too few frames":                     {video, a.member, "strip=1&duration=1", stripWebP(t, 160, 30)},
		"not a video":                        {other, a.member, "strip=4&duration=1", stripWebP(t, 160, 30)},
	} {
		if code := a.putStrip(c.id, c.token, c.query, c.body); code != http.StatusBadRequest {
			t.Errorf("%s: %d, want 400", name, code)
		}
	}
	if code := a.putStrip(video, a.outsider, "strip=4&duration=1", stripWebP(t, 160, 30)); code == http.StatusOK {
		t.Error("an outsider stored a strip")
	}
}
