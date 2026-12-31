// @file job_test.go
// @description Tests the thumbnail job end to end against a test app with the real Go pipeline: variants stored, items updated, retries, no-ops, and enqueue rules.
package thumbs_test

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"image"
	"image/png"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/blobs"
	"drift/internal/jobs"
	"drift/internal/testutil"
	"drift/internal/thumbs"
)

type world struct {
	t      *testing.T
	app    core.App
	store  *blobs.Store
	ws     *core.Record
	worker *thumbs.Worker
}

func newWorld(t *testing.T) *world {
	t.Helper()
	app := testutil.NewApp(t)
	user := testutil.CreateUser(t, app, "a@example.com")
	store := blobs.NewStore(app)
	gen := thumbs.NewGenerator()
	t.Cleanup(func() { _ = gen.Close() })
	return &world{t: t, app: app, store: store, ws: testutil.CreateWorkspace(t, app, user, "Team"),
		worker: &thumbs.Worker{Store: store, Gen: gen}}
}

func pngBytes() []byte {
	var buf bytes.Buffer
	img := image.NewNRGBA(image.Rect(0, 0, 16, 16))
	for i := range img.Pix {
		img.Pix[i] = uint8(i * 7)
	}
	_ = png.Encode(&buf, img)
	return buf.Bytes()
}

// fileWithBlob creates a file item whose current version is the blob.
func (w *world) fileWithBlob(name string, data []byte, mime string) (*core.Record, *blobs.Blob) {
	w.t.Helper()
	b, err := w.store.Ingest(context.Background(), w.ws.Id, bytes.NewReader(data), mime)
	if err != nil {
		w.t.Fatal(err)
	}
	item := testutil.CreateItem(w.t, w.app, w.ws, "", name, "file")
	version := core.GenerateDefaultRandomId()
	if _, err := w.app.DB().NewQuery(`INSERT INTO file_versions (id, item, blob, size, created) VALUES ({:id}, {:item}, {:blob}, {:size}, '')`).
		Bind(dbx.Params{"id": version, "item": item.Id, "blob": b.ID, "size": b.Size}).Execute(); err != nil {
		w.t.Fatal(err)
	}
	if _, err := w.app.DB().NewQuery("UPDATE items SET currentVersion = {:v} WHERE id = {:i}").Bind(dbx.Params{"v": version, "i": item.Id}).Execute(); err != nil {
		w.t.Fatal(err)
	}
	return item, b
}

func (w *world) item(id string) (thumbsJSON, hash, updated string) {
	w.t.Helper()
	err := w.app.DB().NewQuery("SELECT COALESCE(thumbs, '') AS t, thumbHash AS h, updated AS u FROM items WHERE id = {:id}").Bind(dbx.Params{"id": id}).
		Row(&thumbsJSON, &hash, &updated)
	if err != nil {
		w.t.Fatal(err)
	}
	return
}

func (w *world) stored(key string) bool {
	fs, _ := w.app.NewFilesystem()
	defer fs.Close()
	ok, _ := fs.Exists(key)
	return ok
}

func job(sha string) jobs.Job {
	return jobs.Job{ID: "j", Type: thumbs.JobType, Target: sha, Attempt: 1}
}

func TestHandleStoresVariantsAndUpdatesTheItem(t *testing.T) {
	w := newWorld(t)
	item, b := w.fileWithBlob("photo.png", pngBytes(), "image/png")
	_, _, before := w.item(item.Id)

	if err := w.worker.Handle(context.Background(), job(b.SHA256)); err != nil {
		t.Fatal(err)
	}
	for _, v := range []string{"s", "m", "l"} {
		if !w.stored(blobs.VariantKey(b.SHA256, v)) {
			t.Errorf("variant %s is not in storage", v)
		}
	}
	tj, hash, updated := w.item(item.Id)
	var parsed map[string]string
	if err := json.Unmarshal([]byte(tj), &parsed); err != nil || len(parsed) != 3 || parsed["s"] != b.SHA256 || parsed["l"] != b.SHA256 {
		t.Fatalf("thumbs = %q (%v)", tj, err)
	}
	if raw, err := base64.StdEncoding.DecodeString(hash); err != nil || len(raw) < 20 {
		t.Fatalf("thumbHash = %q (%v)", hash, err)
	}
	if updated != before {
		t.Errorf("a thumbnail must not touch `updated` (it would reorder lists): %s -> %s", before, updated)
	}
	// No working files are left behind.
	if entries, _ := os.ReadDir(filepath.Join(w.app.DataDir(), "tmp")); len(entries) != 0 {
		t.Errorf("temp files left: %v", entries)
	}
}

func TestHandleOnlyUpdatesItemsWhoseCurrentVersionIsTheBlob(t *testing.T) {
	w := newWorld(t)
	current, b := w.fileWithBlob("current.png", pngBytes(), "image/png")

	// Another item has the blob only as an old version.
	old := testutil.CreateItem(t, w.app, w.ws, "", "old.png", "file")
	_, _ = w.app.DB().NewQuery(`INSERT INTO file_versions (id, item, blob, size, created) VALUES ('oldver', {:i}, {:b}, 1, '')`).Bind(dbx.Params{"i": old.Id, "b": b.ID}).Execute()
	_, _ = w.app.DB().NewQuery(`INSERT INTO file_versions (id, item, blob, size, created) VALUES ('newver', {:i}, {:b}, 1, '')`).Bind(dbx.Params{"i": old.Id, "b": b.ID}).Execute()
	_, _ = w.app.DB().NewQuery("UPDATE items SET currentVersion = 'newver' WHERE id = {:i}").Bind(dbx.Params{"i": old.Id}).Execute()
	// newver also points at this blob, so make it a different one to model "old version only".
	other, _ := w.store.Ingest(context.Background(), w.ws.Id, strings.NewReader("different"), "text/plain")
	_, _ = w.app.DB().NewQuery("UPDATE file_versions SET blob = {:b} WHERE id = 'newver'").Bind(dbx.Params{"b": other.ID}).Execute()

	if err := w.worker.Handle(context.Background(), job(b.SHA256)); err != nil {
		t.Fatal(err)
	}
	if tj, _, _ := w.item(current.Id); tj == "" {
		t.Error("the item that currently has the blob got no thumbnails")
	}
	if tj, h, _ := w.item(old.Id); tj != "" || h != "" {
		t.Errorf("an item whose current version is another blob was updated: %q %q", tj, h)
	}
}

func TestHandleFailuresAreReportedAndStoreNothing(t *testing.T) {
	t.Run("a file that does not decode", func(t *testing.T) {
		w := newWorld(t)
		item, b := w.fileWithBlob("bad.png", []byte("not a png at all"), "image/png")
		err := w.worker.Handle(context.Background(), job(b.SHA256))
		if err == nil {
			t.Fatal("expected an error (the job retries, then records it)")
		}
		if w.stored(blobs.VariantKey(b.SHA256, "s")) {
			t.Error("a variant was stored for a failed run")
		}
		if tj, _, _ := w.item(item.Id); tj != "" {
			t.Errorf("thumbs written despite the failure: %q", tj)
		}
		if entries, _ := os.ReadDir(filepath.Join(w.app.DataDir(), "tmp")); len(entries) != 0 {
			t.Errorf("temp files left: %v", entries)
		}
	})
	t.Run("a blob whose bytes have not arrived is retried", func(t *testing.T) {
		w := newWorld(t)
		sha := strings.Repeat("ab", 32)
		_ = w.app.RunInTransaction(func(tx core.App) error { _, err := blobs.EnsureRow(tx, w.ws.Id, sha, time.Now()); return err })
		if err := w.worker.Handle(context.Background(), job(sha)); err == nil {
			t.Fatal("expected a retryable error")
		}
	})
	t.Run("a collected blob is a no-op", func(t *testing.T) {
		w := newWorld(t)
		sha := strings.Repeat("cd", 32)
		if err := w.worker.Handle(context.Background(), job(sha)); err != nil {
			t.Fatal(err)
		}
		if w.stored(blobs.VariantKey(sha, "s")) {
			t.Error("variants were stored for a blob that does not exist")
		}
	})
	t.Run("an unsupported type completes without output", func(t *testing.T) {
		w := newWorld(t)
		item, b := w.fileWithBlob("notes.txt", []byte("plain text"), "text/plain")
		if err := w.worker.Handle(context.Background(), job(b.SHA256)); err != nil {
			t.Fatal(err)
		}
		if w.stored(blobs.VariantKey(b.SHA256, "s")) {
			t.Error("text got thumbnails")
		}
		// The item remembers it, so a repair does not queue the file again.
		var mark int
		if err := w.app.DB().NewQuery("SELECT json_extract(meta, '$.noThumb') FROM items WHERE id = {:id}").Bind(dbx.Params{"id": item.Id}).Row(&mark); err != nil || mark != thumbs.PipelineVersion {
			t.Errorf("noThumb = %d (%v), want %d", mark, err, thumbs.PipelineVersion)
		}
	})
	t.Run("an invalid hash", func(t *testing.T) {
		w := newWorld(t)
		if err := w.worker.Handle(context.Background(), job("../../etc/passwd")); err == nil {
			t.Fatal("expected an error")
		}
	})
}

func TestEnqueueSkipsTypesWithoutThumbnailsAndDeduplicates(t *testing.T) {
	w := newWorld(t)
	m := jobs.New(w.app, 1)
	sha := strings.Repeat("ef", 32)
	ctx := context.Background()

	if err := thumbs.Enqueue(ctx, m, w.ws.Id, sha, "text/plain"); err != nil {
		t.Fatal(err)
	}
	var n int
	_ = w.app.DB().NewQuery("SELECT COUNT(*) FROM jobs").Row(&n)
	if n != 0 {
		t.Fatal("a job was queued for text")
	}
	for i := 0; i < 2; i++ {
		if err := thumbs.Enqueue(ctx, m, w.ws.Id, sha, "image/jpeg"); err != nil {
			t.Fatal(err)
		}
	}
	_ = w.app.DB().NewQuery("SELECT COUNT(*) FROM jobs WHERE type = 'thumbnail' AND target = {:t}").Bind(dbx.Params{"t": sha}).Row(&n)
	if n != 1 {
		t.Fatalf("%d thumbnail jobs, want 1", n)
	}
}

func TestWorkerRunsThroughTheJobQueue(t *testing.T) {
	w := newWorld(t)
	item, b := w.fileWithBlob("queued.png", pngBytes(), "image/png")
	m := jobs.New(w.app, 1)
	m.PollInterval = 20 * time.Millisecond
	w.worker.Register(m)
	if err := m.Start(context.Background()); err != nil {
		t.Fatal(err)
	}
	defer m.Stop()

	if err := thumbs.Enqueue(context.Background(), m, w.ws.Id, b.SHA256, "image/png"); err != nil {
		t.Fatal(err)
	}
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		if tj, _, _ := w.item(item.Id); tj != "" {
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatal("the queued job never produced thumbnails")
}

func TestHandleRecordsTheImageSizeBesideOtherMetaAndTellsListings(t *testing.T) {
	w := newWorld(t)
	var told string
	w.worker.Changed = func(sha string) { told = sha }
	item, b := w.fileWithBlob("photo.png", pngBytes(), "image/png")
	if _, err := w.app.DB().NewQuery(`UPDATE items SET meta = '{"pages":3}' WHERE id = {:id}`).Bind(dbx.Params{"id": item.Id}).Execute(); err != nil {
		t.Fatal(err)
	}
	if err := w.worker.Handle(context.Background(), job(b.SHA256)); err != nil {
		t.Fatal(err)
	}
	var meta string
	_ = w.app.DB().NewQuery("SELECT meta FROM items WHERE id = {:id}").Bind(dbx.Params{"id": item.Id}).Row(&meta)
	var parsed map[string]float64
	if err := json.Unmarshal([]byte(meta), &parsed); err != nil || parsed["width"] != 16 || parsed["height"] != 16 || parsed["pages"] != 3 {
		t.Errorf("meta = %s (%v)", meta, err)
	}
	if told != b.SHA256 {
		t.Errorf("Changed(%q)", told)
	}
}

func TestAnItemDeletedBeforeItsTurnIsSkippedOnTheLastAttempt(t *testing.T) {
	w := newWorld(t)
	b, err := w.store.Ingest(context.Background(), w.ws.Id, bytes.NewReader(pngBytes()), "image/png")
	if err != nil {
		t.Fatal(err)
	}
	j := job(b.SHA256)
	if err := w.worker.Handle(context.Background(), j); err == nil {
		t.Fatal("the first attempt should retry: the file may not exist yet")
	}
	j.Attempt = 3
	if err := w.worker.Handle(context.Background(), j); err != nil {
		t.Fatalf("the last attempt must complete without a failed job row: %v", err)
	}
}

// collectOnUse deletes the blob's row the first time somebody asks the context anything: the job does so when it opens
// storage, after its own look at the row.
type collectOnUse struct {
	context.Context
	once    sync.Once
	collect func()
}

func (c *collectOnUse) Err() error            { c.once.Do(c.collect); return c.Context.Err() }
func (c *collectOnUse) Done() <-chan struct{} { c.once.Do(c.collect); return c.Context.Done() }
func (c *collectOnUse) Value(key any) any     { c.once.Do(c.collect); return c.Context.Value(key) }

func TestHandleLeavesNoVariantsOfACollectedBlob(t *testing.T) {
	w := newWorld(t)
	b, err := w.store.Ingest(context.Background(), w.ws.Id, bytes.NewReader(pngBytes()), "image/png")
	if err != nil {
		t.Fatal(err)
	}
	if err := w.worker.Handle(context.Background(), job(b.SHA256)); err == nil {
		t.Fatal("a blob no file holds yet should be tried again")
	}
	if !w.stored(blobs.VariantKey(b.SHA256, "s")) {
		t.Fatal("the variants of a blob that still has a row were removed")
	}

	collected := false
	ctx := &collectOnUse{Context: context.Background(), collect: func() {
		collected = true
		if _, err := w.app.DB().NewQuery("DELETE FROM blobs WHERE id = {:id}").Bind(dbx.Params{"id": b.ID}).Execute(); err != nil {
			t.Error(err)
		}
	}}
	_ = w.worker.Handle(ctx, job(b.SHA256))
	if !collected {
		t.Fatal("the blob was not collected during the job")
	}
	for _, key := range []string{blobs.Key(b.SHA256), blobs.VariantKey(b.SHA256, "s"), blobs.VariantKey(b.SHA256, "l")} {
		if w.stored(key) {
			t.Errorf("%s stayed behind", key)
		}
	}
}
