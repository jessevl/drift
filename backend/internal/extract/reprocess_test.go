// @file reprocess_test.go
// @description Tests the `media-reprocess` job: it queues thumbnail and extract jobs only for files that lack what the new readers add (embedded previews, EXIF facts, audio tags), once per blob, and a second run queues nothing new; and it redoes the thumbnails an older pipeline drew differently (HEIF, AVIF, wide-gamut JPEGs).
package extract_test

import (
	"context"
	"fmt"
	"os"
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/blobs"
	"drift/internal/extract"
	"drift/internal/jobs"
	"drift/internal/thumbs"
)

func (w *world) queued(jobType string) int {
	w.t.Helper()
	var n int
	if err := w.app.DB().NewQuery("SELECT COUNT(*) FROM jobs WHERE type = {:t}").Bind(dbx.Params{"t": jobType}).Row(&n); err != nil {
		w.t.Fatal(err)
	}
	return n
}

func TestReprocessQueuesOnlyWhatIsMissing(t *testing.T) {
	w := newWorld(t)
	file := func(name string, data []byte, mime string) (*core.Record, *blobs.Blob) {
		item, b := w.file(name, data, mime)
		if _, err := w.app.DB().NewQuery("UPDATE items SET mime = {:m} WHERE id = {:id}").Bind(dbx.Params{"m": mime, "id": item.Id}).Execute(); err != nil {
			t.Fatal(err)
		}
		return item, b
	}
	const docx = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
	file("letter.docx", []byte("a"), docx)
	done, _ := file("done.docx", []byte("b"), docx)
	file("raw.nef", []byte("c"), "image/x-nikon-nef")
	file("song.mp3", []byte("d"), "audio/mpeg")
	file("notes.txt", []byte("e"), "text/plain")
	photo, _ := file("p.jpg", []byte("f"), "image/jpeg")
	undrawable, _ := file("huge.jpg", []byte("h"), "image/jpeg")
	file("scan.pdf", []byte("i"), "application/pdf")
	tagged, _ := file("tagged.mp3", []byte("g"), "audio/mpeg")
	for id, set := range map[string]string{
		done.Id:       `thumbs = '{"m":"x"}'`,
		photo.Id:      `meta = '{"exif":{"iso":100},"gx":1}'`,
		undrawable.Id: fmt.Sprintf(`meta = '{"exif":{"iso":100},"gx":1,"noThumb":%d}'`, thumbs.PipelineVersion),
		tagged.Id:     `meta = '{"audio":{"title":"t"}}'`,
	} {
		if _, err := w.app.DB().NewQuery("UPDATE items SET " + set + " WHERE id = {:id}").Bind(dbx.Params{"id": id}).Execute(); err != nil {
			t.Fatal(err)
		}
	}

	m := jobs.New(w.app, 1)
	job := jobs.Job{ID: "r", Type: extract.ReprocessJobType, Workspace: w.ws.Id}
	for i := 0; i < 2; i++ {
		if err := w.worker.Reprocess(context.Background(), m, job); err != nil {
			t.Fatal(err)
		}
	}
	// Thumbnails: letter.docx, raw.nef, song.mp3 and tagged.mp3 (covers), p.jpg and scan.pdf, which lost theirs to a
	// failed job. done.docx has them; huge.jpg is known to be beyond this pipeline.
	if got := w.queued("thumbnail"); got != 6 {
		t.Errorf("%d thumbnail jobs, want 6", got)
	}
	// Extraction: raw.nef (no EXIF facts) and song.mp3 (no tags); p.jpg and tagged.mp3 have theirs.
	if got := w.queued("extract"); got != 2 {
		t.Errorf("%d extract jobs, want 2", got)
	}
}

func TestReprocessRedoesThumbnailsTheNewPipelineDrawsDifferently(t *testing.T) {
	w := newWorld(t)
	p3, err := os.ReadFile("../thumbs/testdata/heic/p3.jpg")
	if err != nil {
		t.Fatal(err)
	}
	file := func(name string, data []byte, mime, meta string) {
		item, _ := w.file(name, data, mime)
		if _, err := w.app.DB().NewQuery(`UPDATE items SET mime = {:m}, thumbs = '{"s":"x"}', meta = {:meta} WHERE id = {:id}`).
			Bind(dbx.Params{"m": mime, "meta": meta, "id": item.Id}).Execute(); err != nil {
			t.Fatal(err)
		}
	}
	const facts = `{"exif":{"iso":100},"gx":1,"av":{"phash":99,"group":99}`
	file("old.heic", []byte("heic bytes"), "image/heic", facts+`}`)
	file("new.heic", []byte("other heic bytes"), "image/heic", facts+`,"tv":2}`)
	file("old.avif", []byte("avif bytes"), "image/avif", facts+`}`)
	file("p3.jpg", p3, "image/jpeg", facts+`}`)
	file("srgb.jpg", []byte("\xff\xd8\xff\xd9"), "image/jpeg", facts+`}`)
	file("old.png", []byte("png bytes"), "image/png", facts+`}`)

	m := jobs.New(w.app, 1)
	if err := w.worker.Reprocess(context.Background(), m, jobs.Job{ID: "r", Type: extract.ReprocessJobType, Workspace: w.ws.Id}); err != nil {
		t.Fatal(err)
	}
	// old.heic, old.avif and the Display P3 JPEG; not the HEIC already made by version 2, the sRGB JPEG or the PNG.
	if got := w.queued("thumbnail"); got != 3 {
		t.Errorf("%d thumbnail jobs, want 3", got)
	}
}
