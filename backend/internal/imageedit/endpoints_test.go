// @file endpoints_test.go
// @description The photo editor endpoints: opening returns the base and the recipe, the source streams or decodes the original, a save stores a version with the recipe and the original's EXIF (upright), a HEIC edit becomes a .jpg, Revert brings the original and its name back, and stale versions, bad input and outsiders are refused.
package imageedit_test

import (
	"bytes"
	"encoding/json"
	"image"
	"image/color"
	"image/jpeg"
	"image/png"
	"net/http"
	"os"
	"strings"
	"testing"
	"time"

	"drift/internal/extract"
	"drift/internal/imageedit"
	"drift/internal/testutil"
)

const recipe = `{"v":1,"light":{"exposure":0.35}}`

func pngBytes(w, h int) []byte {
	img := image.NewNRGBA(image.Rect(0, 0, w, h))
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			img.SetNRGBA(x, y, color.NRGBA{R: uint8(x), G: uint8(y), B: 9, A: 255})
		}
	}
	var buf bytes.Buffer
	_ = png.Encode(&buf, img)
	return buf.Bytes()
}

func TestSaveKeepsALargeRecipe(t *testing.T) {
	w := newWorld(t)
	id := w.put("IMG_3.jpg", imageedit.OriginalWithEXIF())
	original := w.version(id)
	// A version 2 recipe with a mask of long brush strokes, about 150 KB.
	points := strings.TrimSuffix(strings.Repeat("[0.1234,0.5678],", 9000), ",")
	big := `{"v":2,"masks":[{"id":"m1","name":"Mask 1","amount":100,"components":[{"kind":"brush","op":"add","strokes":[{"size":0.03,"feather":50,"flow":100,"points":[` + points + `]}]}],"adjust":{"exposure":0.5}}]}`
	if code, body := w.save(w.member, id, original, original, big, jpegBytes(24, 16)); code != http.StatusOK {
		t.Fatalf("save of a %d-byte recipe = %d %v", len(big), code, body)
	}
	_, _, meta, _, _ := w.current(id)
	if !strings.Contains(meta, `"kind":"brush"`) {
		t.Errorf("the recipe was not stored whole: %d bytes of meta", len(meta))
	}
}

func TestSaveKeepsTheRecipeAndTheOriginalsEXIF(t *testing.T) {
	w := newWorld(t)
	id := w.put("IMG_1.jpg", imageedit.OriginalWithEXIF())
	original := w.version(id)

	code, body := w.call(http.MethodGet, "/api/items/"+id+"/image-edit", w.member, "")
	if code != http.StatusOK || body["edit"] != nil || body["version"] != original {
		t.Fatalf("open = %d %v", code, body)
	}
	if base, _ := body["base"].(map[string]any); base["version"] != original || base["browser"] != true || base["mime"] != "image/jpeg" {
		t.Errorf("base = %v", body["base"])
	}

	code, body = w.save(w.member, id, original, original, recipe, jpegBytes(24, 16))
	if code != http.StatusOK || body["name"] != "IMG_1.jpg" || body["version"] != w.version(id) {
		t.Fatalf("save = %d %v", code, body)
	}
	data, mime, meta, editBase, _ := w.current(id)
	if mime != "image/jpeg" || editBase != original {
		t.Errorf("stored %s with editBase %q", mime, editBase)
	}
	var m struct {
		Edit imageedit.Edit `json:"edit"`
	}
	if err := json.Unmarshal([]byte(meta), &m); err != nil || m.Edit.V != 1 || m.Edit.Base != original || !strings.Contains(string(m.Edit.Recipe), `"exposure":0.35`) {
		t.Errorf("meta = %s (%v)", meta, err)
	}
	if got := extract.ImageTakenAt(data); got.Format(time.DateTime) != "2025-07-14 09:30:00" {
		t.Errorf("takenAt after the edit = %v", got)
	}
	if _, ok := extract.ImagePosition(data); !ok {
		t.Error("the GPS fix was lost")
	}
	if _, err := jpeg.Decode(bytes.NewReader(data)); err != nil {
		t.Errorf("the stored edit does not decode: %v", err)
	}

	// Opening again gives the recipe and the original as the base; a second edit still renders from the original.
	edited := w.version(id)
	code, body = w.call(http.MethodGet, "/api/items/"+id+"/image-edit", w.member, "")
	edit, _ := body["edit"].(map[string]any)
	if base, _ := body["base"].(map[string]any); code != http.StatusOK || edit["base"] != original || base["version"] != original || body["version"] != edited {
		t.Fatalf("reopen = %d %v", code, body)
	}
	if code, body := w.save(w.member, id, edited, original, `{"v":1}`, jpegBytes(24, 16)); code != http.StatusOK {
		t.Fatalf("second save = %d %v", code, body)
	}

	// Revert writes a version on the original's blob, without a recipe.
	code, body = w.call(http.MethodPost, "/api/items/"+id+"/image-edit/revert", w.member, `{"version":"`+w.version(id)+`"}`)
	if code != http.StatusOK || body["name"] != "IMG_1.jpg" {
		t.Fatalf("revert = %d %v", code, body)
	}
	data, _, meta, editBase, _ = w.current(id)
	if !bytes.Equal(data, imageedit.OriginalWithEXIF()) || editBase != "" || (meta != "" && meta != "null") {
		t.Errorf("after revert: %d bytes, meta %q, editBase %q", len(data), meta, editBase)
	}
	if code, _ := w.call(http.MethodPost, "/api/items/"+id+"/image-edit/revert", w.member, `{"version":"`+w.version(id)+`"}`); code != http.StatusBadRequest {
		t.Errorf("reverting the original = %d, want 400", code)
	}
}

func TestAHEICEditIsSavedAsJPEGAndRevertRenamesItBack(t *testing.T) {
	w := newWorld(t)
	heic, err := os.ReadFile("../thumbs/testdata/heic/portrait.heic")
	if err != nil {
		t.Fatal(err)
	}
	id := w.put("IMG_2.HEIC", heic)
	w.put("IMG_2.jpg", jpegBytes(4, 4)) // the .jpg name is taken: the edit gets a suffix
	original := w.version(id)

	code, body := w.call(http.MethodGet, "/api/items/"+id+"/image-edit", w.member, "")
	base, _ := body["base"].(map[string]any)
	if code != http.StatusOK || base["browser"] != false {
		t.Fatalf("open = %d %v", code, body)
	}
	// The source is decoded on the server, upright (the fixture is rotated by its irot box), as a JPEG.
	rec := w.s.Do(testutil.Request{Method: http.MethodGet, URL: "/api/items/" + id + "/image-edit/source?version=" + original, Token: w.member})
	if rec.Code != http.StatusOK || rec.Header().Get("Content-Type") != "image/jpeg" {
		t.Fatalf("source = %d %s", rec.Code, rec.Header().Get("Content-Type"))
	}
	if cfg, err := jpeg.DecodeConfig(bytes.NewReader(rec.Body.Bytes())); err != nil || cfg.Width != 48 || cfg.Height != 64 {
		t.Errorf("decoded source %dx%d (%v), want 48x64", cfg.Width, cfg.Height, err)
	}

	code, body = w.save(w.member, id, original, original, recipe, jpegBytes(48, 64))
	if code != http.StatusOK || body["name"] != "IMG_2 (2).jpg" {
		t.Fatalf("save = %d %v", code, body)
	}
	if _, mime, meta, _, name := w.current(id); mime != "image/jpeg" || name != "IMG_2 (2).jpg" || !strings.Contains(meta, `"renamedFrom":"IMG_2.HEIC"`) {
		t.Errorf("stored %s as %q, meta %s", mime, name, meta)
	}
	// Re-editing the renamed edit keeps the way back to the original name.
	if code, body := w.save(w.member, id, w.version(id), original, recipe, jpegBytes(48, 64)); code != http.StatusOK || body["name"] != "IMG_2 (2).jpg" {
		t.Fatalf("second save = %d %v", code, body)
	}
	code, body = w.call(http.MethodPost, "/api/items/"+id+"/image-edit/revert", w.member, `{"version":"`+w.version(id)+`"}`)
	if code != http.StatusOK || body["name"] != "IMG_2.HEIC" {
		t.Fatalf("revert = %d %v", code, body)
	}
	if data, mime, _, _, _ := w.current(id); mime != "image/heic" || !bytes.Equal(data, heic) {
		t.Errorf("after revert the file is %s, %d bytes", mime, len(data))
	}
}

func TestSourceStreamsBrowserFormats(t *testing.T) {
	w := newWorld(t)
	data := pngBytes(10, 6)
	id := w.put("a.png", data)
	rec := w.s.Do(testutil.Request{Method: http.MethodGet, URL: "/api/items/" + id + "/image-edit/source?version=" + w.version(id), Token: w.member})
	if rec.Code != http.StatusOK || rec.Header().Get("Content-Type") != "image/png" || !bytes.Equal(rec.Body.Bytes(), data) {
		t.Fatalf("source = %d %s, %d bytes", rec.Code, rec.Header().Get("Content-Type"), rec.Body.Len())
	}
	if rec := w.s.Do(testutil.Request{Method: http.MethodGet, URL: "/api/items/" + id + "/image-edit/source?version=nope", Token: w.member}); rec.Code != http.StatusNotFound {
		t.Errorf("unknown version = %d, want 404", rec.Code)
	}
	if rec := w.s.Do(testutil.Request{Method: http.MethodGet, URL: "/api/items/" + id + "/image-edit/source?version=" + w.version(id), Token: w.outsider}); rec.Code != http.StatusForbidden {
		t.Errorf("outsider = %d, want 403", rec.Code)
	}
}

func TestSaveRefusesBadInputStaleVersionsAndOutsiders(t *testing.T) {
	w := newWorld(t)
	id := w.put("photo.png", pngBytes(20, 10))
	opened := w.version(id)
	picture := pngBytes(20, 10)

	cases := []struct {
		name         string
		token        string
		base, recipe string
		picture      []byte
		want         int
	}{
		{"outsider", w.outsider, opened, recipe, picture, http.StatusForbidden},
		{"no recipe", w.member, opened, "", picture, http.StatusBadRequest},
		{"recipe without v", w.member, opened, `{"light":{}}`, picture, http.StatusBadRequest},
		{"recipe v 0", w.member, opened, `{"v":0}`, picture, http.StatusBadRequest},
		{"recipe not JSON", w.member, opened, `{"v":1`, picture, http.StatusBadRequest},
		{"recipe too large", w.member, opened, `{"v":2,"x":"` + strings.Repeat("a", 200<<10) + `"}`, picture, http.StatusBadRequest},
		{"unknown base", w.member, "nope", recipe, picture, http.StatusBadRequest},
		{"no picture", w.member, opened, recipe, nil, http.StatusBadRequest},
		{"not a picture", w.member, opened, recipe, []byte("GIF89a not really"), http.StatusBadRequest},
	}
	for _, c := range cases {
		if code, body := w.save(c.token, id, opened, c.base, c.recipe, c.picture); code != c.want {
			t.Errorf("%s = %d %v, want %d", c.name, code, body, c.want)
		}
	}
	if w.version(id) != opened {
		t.Fatal("a refused save stored a version")
	}
	if code, _ := w.save(w.member, id, opened, opened, recipe, picture); code != http.StatusOK {
		t.Fatal("the first save should work")
	}
	if code, _ := w.save(w.member, id, opened, opened, recipe, picture); code != http.StatusConflict {
		t.Errorf("a save of an old version = %d, want 409", code)
	}
	if code, _ := w.call(http.MethodPost, "/api/items/"+id+"/image-edit/revert", w.member, `{"version":"`+opened+`"}`); code != http.StatusConflict {
		t.Errorf("a revert of an old version = %d, want 409", code)
	}
	if code, _ := w.call(http.MethodPost, "/api/items/"+id+"/image-edit/revert", w.outsider, `{"version":"`+w.version(id)+`"}`); code != http.StatusForbidden {
		t.Errorf("outsider revert = %d, want 403", code)
	}
	if code, _ := w.call(http.MethodGet, "/api/items/"+id+"/image-edit", w.outsider, ""); code != http.StatusForbidden {
		t.Errorf("outsider open = %d, want 403", code)
	}

	text := w.put("notes.txt", []byte("hello"))
	if code, _ := w.call(http.MethodGet, "/api/items/"+text+"/image-edit", w.member, ""); code != http.StatusBadRequest {
		t.Errorf("opening a text file = %d, want 400", code)
	}
	if code, _ := w.call(http.MethodGet, "/api/items/nope/image-edit", w.member, ""); code != http.StatusNotFound {
		t.Errorf("unknown item = %d, want 404", code)
	}
}

func TestAWebPRenderedAsJPEGIsRenamed(t *testing.T) {
	// A browser that cannot encode WebP saves a WebP's edit as JPEG: the name follows the format.
	w := newWorld(t)
	id := w.put("photo.png", pngBytes(8, 8))
	code, body := w.save(w.member, id, w.version(id), w.version(id), recipe, jpegBytes(8, 8))
	if code != http.StatusOK || body["name"] != "photo.jpg" {
		t.Fatalf("save = %d %v", code, body)
	}
}
