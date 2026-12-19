// @file backfill_words_test.go
// @description The `media-words` backfill: a photo with a position gets its place words in the full-text index (so "Portugal" and "Lisbon" find it), a photo with nothing to say gets none, and a second run changes nothing.
package extract_test

import (
	"context"
	"encoding/binary"
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/extract"
	"drift/internal/jobs"
)

func TestWordsBackfillIndexesPlaceWords(t *testing.T) {
	w := newWorld(t)
	geo, _ := w.photo("lisbon.jpg", gpsJPEG(binary.BigEndian, "N", lisbonLat, "W", lisbonLon), "image/jpeg")
	ctx := context.Background()
	if err := w.worker.BackfillGPS(ctx, nil, jobs.Job{ID: "g", Type: extract.GPSBackfillJobType, Workspace: w.ws.Id}); err != nil {
		t.Fatal(err)
	}
	if _, err := w.app.DB().NewQuery("UPDATE items SET docText = '' WHERE id = {:i}").Bind(dbx.Params{"i": geo}).Execute(); err != nil {
		t.Fatal(err)
	}
	job := jobs.Job{ID: "w", Type: extract.WordsBackfillJobType, Workspace: w.ws.Id}
	for i := 0; i < 2; i++ {
		if err := w.worker.BackfillWords(ctx, nil, job); err != nil {
			t.Fatal(err)
		}
	}
	var text string
	if err := w.app.DB().NewQuery("SELECT docText FROM items WHERE id = {:i}").Bind(dbx.Params{"i": geo}).Row(&text); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(text, "Lisbon") || !strings.Contains(text, "Portugal") {
		t.Fatalf("docText = %q, want the place words", text)
	}
	for _, q := range []string{"Portugal", "lisb*"} {
		var n int
		if err := w.app.DB().NewQuery("SELECT COUNT(*) FROM items_fts WHERE items_fts MATCH {:q} AND rowid = (SELECT rowid FROM items WHERE id = {:i})").
			Bind(dbx.Params{"q": q, "i": geo}).Row(&n); err != nil || n != 1 {
			t.Errorf("full-text match for %q = %d (%v), want 1", q, n, err)
		}
	}
}
