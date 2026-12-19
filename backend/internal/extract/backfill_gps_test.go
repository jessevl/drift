// @file backfill_gps_test.go
// @description The `media-gps` backfill: existing photos and videos get their position and place name, photos without GPS are marked as read, and a second run changes nothing.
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

func TestGPSBackfillReadsExistingPhotosAndIsIdempotent(t *testing.T) {
	w := newWorld(t)
	geo, _ := w.photo("lisbon.jpg", gpsJPEG(binary.BigEndian, "N", lisbonLat, "W", lisbonLon), "image/jpeg")
	plain, _ := w.photo("plain.jpg", exifJPEG("2020:02:29 12:00:00", ""), "image/jpeg")
	xyz := []byte("\x00\x12\x15\xc7+38.7223-009.1393/")
	atom := make([]byte, 8)
	binary.BigEndian.PutUint32(atom, uint32(8+len(xyz)))
	copy(atom[4:], "\xa9xyz")
	video, _ := w.photo("clip.mp4", mp4With(append(atom, xyz...)), "video/mp4")
	touched := 0
	w.worker.WorkspaceChanged = func(string) { touched++ }

	job := jobs.Job{ID: "g", Type: extract.GPSBackfillJobType, Workspace: w.ws.Id}
	for i := 0; i < 2; i++ {
		if err := w.worker.BackfillGPS(context.Background(), nil, job); err != nil {
			t.Fatal(err)
		}
	}
	for id, wantPlace := range map[string]bool{geo: true, video: true, plain: false} {
		var lat float64
		if err := w.app.DB().NewQuery("SELECT lat FROM items WHERE id = {:i}").Bind(dbx.Params{"i": id}).Row(&lat); err != nil {
			t.Fatal(err)
		}
		meta := w.fields(id).Meta
		if (lat != 0) != wantPlace || strings.Contains(meta, `"geonameId":2267057`) != wantPlace || !strings.Contains(meta, `"geo":1`) {
			t.Errorf("%s: lat=%v meta=%s", id, lat, meta)
		}
	}
	if touched != 1 {
		t.Errorf("the workspace was announced %d times, want once", touched)
	}
}
