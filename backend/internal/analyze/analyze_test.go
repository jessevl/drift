// @file analyze_test.go
// @description Tests the perceptual hash (stable under resizing and re-encoding, far apart for different pictures, bands that always match within 4 bits) and the analyze job (hash and bands stored from the s variant, versions in meta.av, a missing variant is not an error, the group step pairs a live photo).
package analyze_test

import (
	"bytes"
	"context"
	"encoding/json"
	"image"
	"image/color"
	"image/jpeg"
	"math/rand"
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"
	"github.com/gen2brain/webp"
	"golang.org/x/image/draw"

	"drift/internal/analyze"
	"drift/internal/blobs"
	"drift/internal/jobs"
	"drift/internal/testutil"
)

// scene draws a picture with a few large blobs; the seed changes where they are.
func scene(seed int64, w, h int) *image.RGBA {
	rng := rand.New(rand.NewSource(seed))
	img := image.NewRGBA(image.Rect(0, 0, w, h))
	draw.Draw(img, img.Bounds(), &image.Uniform{C: color.RGBA{40, 60, 90, 255}}, image.Point{}, draw.Src)
	for i := 0; i < 6; i++ {
		cx, cy, r := rng.Intn(w), rng.Intn(h), w/8+rng.Intn(w/5)
		c := color.RGBA{uint8(rng.Intn(256)), uint8(rng.Intn(256)), uint8(rng.Intn(256)), 255}
		for y := max(0, cy-r); y < min(h, cy+r); y++ {
			for x := max(0, cx-r); x < min(w, cx+r); x++ {
				if (x-cx)*(x-cx)+(y-cy)*(y-cy) < r*r {
					img.Set(x, y, c)
				}
			}
		}
	}
	return img
}

func TestHashIsStableUnderResizeAndReencode(t *testing.T) {
	big := scene(1, 1600, 1200)
	hash := analyze.Compute(big)
	small := image.NewRGBA(image.Rect(0, 0, 400, 300))
	draw.CatmullRom.Scale(small, small.Bounds(), big, big.Bounds(), draw.Src, nil)
	var buf bytes.Buffer
	if err := jpeg.Encode(&buf, small, &jpeg.Options{Quality: 60}); err != nil {
		t.Fatal(err)
	}
	re, err := jpeg.Decode(&buf)
	if err != nil {
		t.Fatal(err)
	}
	if d := analyze.Distance(hash, analyze.Compute(re)); d > 4 {
		t.Errorf("resized and re-encoded copy is %d bits away, want <= 4", d)
	}
	for seed := int64(2); seed < 8; seed++ {
		if d := analyze.Distance(hash, analyze.Compute(scene(seed, 1600, 1200))); d < 12 {
			t.Errorf("a different picture (seed %d) is only %d bits away", seed, d)
		}
	}
}

func TestBandsMatchWhenHashesAreWithinFourBits(t *testing.T) {
	rng := rand.New(rand.NewSource(7))
	for i := 0; i < 20000; i++ {
		a := analyze.Hash(rng.Uint64())
		b := a
		for _, bit := range rng.Perm(64)[:rng.Intn(5)] { // 0 to 4 flipped bits
			b ^= 1 << uint(bit)
		}
		if analyze.Distance(a, b) > 4 {
			t.Fatal("test bug")
		}
		match := false
		for band := 0; band < analyze.Bands; band++ {
			match = match || a.Band(band) == b.Band(band)
		}
		if !match {
			t.Fatalf("%016x and %016x are %d bits apart and share no band", uint64(a), uint64(b), analyze.Distance(a, b))
		}
	}
	// Band values fit their widths.
	h := analyze.Hash(^uint64(0))
	if h.Band(0) != 1<<13-1 || h.Band(4) != 1<<12-1 {
		t.Errorf("bands = %d, %d", h.Band(0), h.Band(4))
	}
}

func TestWorkerStoresHashBandsAndVersion(t *testing.T) {
	app := testutil.NewApp(t)
	user := testutil.CreateUser(t, app, "a@example.com")
	ws := testutil.CreateWorkspace(t, app, user, "Team")
	store := blobs.NewStore(app)
	worker := &analyze.Worker{Store: store}

	img := scene(3, 800, 600)
	var jpg bytes.Buffer
	_ = jpeg.Encode(&jpg, img, nil)
	b, err := store.Ingest(context.Background(), ws.Id, bytes.NewReader(jpg.Bytes()), "image/jpeg")
	if err != nil {
		t.Fatal(err)
	}
	item := testutil.CreateItem(t, app, ws, "", "a.jpg", "file")
	version := "ver0000000000001"
	if _, err := app.DB().NewQuery(`INSERT INTO file_versions (id, item, blob, size, created) VALUES ({:id}, {:item}, {:blob}, {:size}, '')`).
		Bind(dbx.Params{"id": version, "item": item.Id, "blob": b.ID, "size": b.Size}).Execute(); err != nil {
		t.Fatal(err)
	}
	if _, err := app.DB().NewQuery("UPDATE items SET currentVersion = {:v}, mime = 'image/jpeg' WHERE id = {:i}").Bind(dbx.Params{"v": version, "i": item.Id}).Execute(); err != nil {
		t.Fatal(err)
	}
	run := func() {
		t.Helper()
		if err := worker.Handle(context.Background(), jobs.Job{ID: "j", Type: analyze.JobType, Target: b.SHA256, Attempt: 1}); err != nil {
			t.Fatal(err)
		}
	}
	run() // no variant yet: nothing to hash, no error
	var phash *int64
	if err := app.DB().NewQuery("SELECT phash FROM items WHERE id = {:i}").Bind(dbx.Params{"i": item.Id}).Row(&phash); err != nil || phash != nil {
		t.Fatalf("hash before the variant exists: %v (%v)", phash, err)
	}

	small := image.NewRGBA(image.Rect(0, 0, 256, 192))
	draw.CatmullRom.Scale(small, small.Bounds(), img, img.Bounds(), draw.Src, nil)
	var enc bytes.Buffer
	if err := webp.Encode(&enc, small, webp.Options{Quality: 70}); err != nil {
		t.Fatal(err)
	}
	fs, err := app.NewFilesystem()
	if err != nil {
		t.Fatal(err)
	}
	defer fs.Close()
	if err := fs.Upload(enc.Bytes(), blobs.VariantKey(b.SHA256, "s")); err != nil {
		t.Fatal(err)
	}
	run()
	run() // idempotent
	if err := app.DB().NewQuery("SELECT phash FROM items WHERE id = {:i}").Bind(dbx.Params{"i": item.Id}).Row(&phash); err != nil || phash == nil {
		t.Fatalf("hash = %v (%v)", phash, err)
	}
	if want := analyze.Compute(img); analyze.Distance(want, analyze.Hash(*phash)) > 4 {
		t.Errorf("stored hash %016x is far from the original's %016x", uint64(*phash), uint64(want))
	}
	var bands int
	if err := app.DB().NewQuery("SELECT COUNT(*) FROM media_phash WHERE item = {:i} AND workspace = {:ws}").Bind(dbx.Params{"i": item.Id, "ws": ws.Id}).Row(&bands); err != nil || bands != analyze.Bands {
		t.Errorf("%d band rows (%v), want %d", bands, err, analyze.Bands)
	}
	var meta struct {
		AV map[string]int `json:"av"`
	}
	var raw string
	_ = app.DB().NewQuery("SELECT meta FROM items WHERE id = {:i}").Bind(dbx.Params{"i": item.Id}).Row(&raw)
	if err := json.Unmarshal([]byte(raw), &meta); err != nil || meta.AV["phash"] != 1 {
		t.Errorf("meta.av = %v (%v)", meta.AV, err)
	}
	// A purged item takes its bands with it.
	if _, err := app.DB().NewQuery("DELETE FROM items WHERE id = {:i}").Bind(dbx.Params{"i": item.Id}).Execute(); err != nil {
		t.Fatal(err)
	}
	if err := app.DB().NewQuery("SELECT COUNT(*) FROM media_phash WHERE item = {:i}").Bind(dbx.Params{"i": item.Id}).Row(&bands); err != nil || bands != 0 {
		t.Errorf("%d band rows left after the delete", bands)
	}
}

func TestCurrentSaysWhichPhotosNeedAnalysis(t *testing.T) {
	meta := func(s string) map[string]json.RawMessage {
		var m map[string]json.RawMessage
		_ = json.Unmarshal([]byte(s), &m)
		return m
	}
	for _, c := range []struct {
		name, mime, meta string
		variant, want    bool
	}{
		{"hashable", "image/jpeg", `{}`, true, false},
		{"hashed", "image/jpeg", `{"av":{"phash":1}}`, true, true},
		{"no variant yet", "image/jpeg", `{}`, false, true},
		{"video", "video/mp4", `{"gx":1}`, false, true},
		{"grouped, not applied", "image/jpeg", `{"av":{"phash":1},"gx":1,"group":{"kind":"live","key":"k"}}`, true, false},
		{"grouped, applied", "image/jpeg", `{"av":{"phash":1,"group":1},"gx":1,"group":{"kind":"live","key":"k"}}`, true, true},
	} {
		if got := analyze.Current(c.mime, meta(c.meta), c.variant); got != c.want {
			t.Errorf("%s: Current = %v, want %v", c.name, got, c.want)
		}
	}
}

func TestWorkerHashesAVideoThroughItsPoster(t *testing.T) {
	app := testutil.NewApp(t)
	user := testutil.CreateUser(t, app, "a@example.com")
	ws := testutil.CreateWorkspace(t, app, user, "Team")
	store := blobs.NewStore(app)
	worker := &analyze.Worker{Store: store}

	b, err := store.Ingest(context.Background(), ws.Id, bytes.NewReader([]byte("not decoded, only stored")), "video/mp4")
	if err != nil {
		t.Fatal(err)
	}
	item := testutil.CreateItem(t, app, ws, "", "clip.mp4", "file")
	if _, err := app.DB().NewQuery(`INSERT INTO file_versions (id, item, blob, size, created) VALUES ('ver0000000000002', {:item}, {:blob}, {:size}, '')`).
		Bind(dbx.Params{"item": item.Id, "blob": b.ID, "size": b.Size}).Execute(); err != nil {
		t.Fatal(err)
	}
	if _, err := app.DB().NewQuery("UPDATE items SET currentVersion = 'ver0000000000002', mime = 'video/mp4' WHERE id = {:i}").Bind(dbx.Params{"i": item.Id}).Execute(); err != nil {
		t.Fatal(err)
	}
	run := func() {
		t.Helper()
		if err := worker.Handle(context.Background(), jobs.Job{ID: "j", Type: analyze.JobType, Target: b.SHA256, Attempt: 1}); err != nil {
			t.Fatal(err)
		}
	}
	hash := func() *int64 {
		var p *int64
		if err := app.DB().NewQuery("SELECT phash FROM items WHERE id = {:i}").Bind(dbx.Params{"i": item.Id}).Row(&p); err != nil {
			t.Fatal(err)
		}
		return p
	}
	run() // no poster yet
	if hash() != nil {
		t.Fatal("hashed without a poster")
	}

	img := scene(5, 256, 192)
	var enc bytes.Buffer
	if err := webp.Encode(&enc, img, webp.Options{Quality: 70}); err != nil {
		t.Fatal(err)
	}
	poster := strings.Repeat("ab", 32) // the poster's own blob hash; its variants live beside it
	fs, err := app.NewFilesystem()
	if err != nil {
		t.Fatal(err)
	}
	defer fs.Close()
	if err := fs.Upload(enc.Bytes(), blobs.VariantKey(poster, "s")); err != nil {
		t.Fatal(err)
	}
	if _, err := app.DB().NewQuery(`UPDATE items SET thumbs = {:t} WHERE id = {:i}`).Bind(dbx.Params{"t": `{"m":"` + poster + `","s":"` + poster + `"}`, "i": item.Id}).Execute(); err != nil {
		t.Fatal(err)
	}
	run()
	p := hash()
	if p == nil || analyze.Distance(analyze.Compute(img), analyze.Hash(*p)) > 4 {
		t.Fatalf("poster hash = %v", p)
	}
	if analyze.Current("video/mp4", map[string]json.RawMessage{}, true) {
		t.Error("an unhashed video with a poster must count as needing analysis")
	}
}
