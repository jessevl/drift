// @file screenshot_test.go
// @description Tests the screenshot heuristic (names and PNGs with or without a camera make), its storage by the extraction job, and the idempotent backfill.
package extract_test

import (
	"bytes"
	"context"
	"encoding/binary"
	"strings"
	"testing"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/blobs"
	"drift/internal/extract"
	"drift/internal/jobs"
)

// tiffWithMake is a little-endian TIFF whose IFD0 holds only a Make tag.
func tiffWithMake(make string) []byte {
	var b bytes.Buffer
	b.WriteString("II\x2a\x00")
	_ = binary.Write(&b, binary.LittleEndian, uint32(8))
	_ = binary.Write(&b, binary.LittleEndian, uint16(1))
	_ = binary.Write(&b, binary.LittleEndian, uint16(0x010F))
	_ = binary.Write(&b, binary.LittleEndian, uint16(2))
	_ = binary.Write(&b, binary.LittleEndian, uint32(len(make)+1))
	_ = binary.Write(&b, binary.LittleEndian, uint32(26))
	_ = binary.Write(&b, binary.LittleEndian, uint32(0))
	b.WriteString(make + "\x00")
	return b.Bytes()
}

// png wraps an optional EXIF block in PNG chunks (enough for the head sniffing; it is never decoded here).
func png(exif []byte) []byte {
	out := []byte("\x89PNG\r\n\x1a\n\x00\x00\x00\x0dIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x06\x00\x00\x00")
	if exif != nil {
		out = append(out, 0, 0, 0, byte(len(exif)))
		out = append(out, "eXIf"...)
		out = append(out, exif...)
		out = append(out, 0, 0, 0, 0)
	}
	return out
}

func TestScreenshotHeuristic(t *testing.T) {
	camera := png(tiffWithMake("Canon"))
	tests := []struct {
		name, mime string
		head       []byte
		want       bool
	}{
		{"Screenshot 2026-10-01 at 10.00.png", "image/png", camera, true},
		{"screen shot 1.jpg", "image/jpeg", nil, true},
		{"Schermafbeelding 2026.png", "image/png", camera, true},
		{"Bildschirmfoto vom 2026.png", "image/png", camera, true},
		{"Capture d'écran 2026.png", "image/png", camera, true},
		{"Captura de pantalla 2026.png", "image/png", camera, true},
		{"IMG_0001.png", "image/png", png(nil), true},  // a PNG nobody's camera wrote
		{"IMG_0001.png", "image/png", camera, false},   // a PNG with a Make
		{"holiday.jpg", "image/jpeg", png(nil), false}, // only PNGs are guessed by content
		{"a screenshot of a cat.jpg", "image/jpeg", nil, false},
	}
	for _, tc := range tests {
		if got := extract.IsScreenshot(tc.name, tc.mime, tc.head); got != tc.want {
			t.Errorf("%q (%s): %v, want %v", tc.name, tc.mime, got, tc.want)
		}
	}
}

// photo is file with the item's MIME type set, as an upload does.
func (w *world) photo(name string, data []byte, mime string) (string, *blobs.Blob) {
	w.t.Helper()
	item, b := w.file(name, data, mime)
	if _, err := w.app.DB().NewQuery("UPDATE items SET mime = {:m} WHERE id = {:id}").Bind(dbx.Params{"m": mime, "id": item.Id}).Execute(); err != nil {
		w.t.Fatal(err)
	}
	return item.Id, b
}

func screenshotFlag(w *world, id string) string {
	w.t.Helper()
	var v string
	if err := w.app.DB().NewQuery("SELECT COALESCE(json_extract(meta, '$.screenshot'), 'unset') FROM items WHERE id = {:id}").Bind(dbx.Params{"id": id}).Row(&v); err != nil {
		w.t.Fatal(err)
	}
	return v
}

func TestExtractionMarksScreenshotsPerItem(t *testing.T) {
	w := newWorld(t)
	shot, sb := w.photo("Screenshot 1.png", png(tiffWithMake("Apple")), "image/png")
	w.run(sb)
	plain, pb := w.photo("export.png", png(nil), "image/png")
	w.run(pb)
	photo, hb := w.photo("IMG_9.png", png(tiffWithMake("Apple")), "image/png")
	w.run(hb)
	for id, want := range map[string]string{shot: "1", plain: "1", photo: "0"} {
		if got := screenshotFlag(w, id); got != want {
			t.Errorf("flag of %s = %q, want %q", id, got, want)
		}
	}
	w.run(pb) // again: same result, still valid JSON
	if got := screenshotFlag(w, plain); got != "1" {
		t.Errorf("a second run changed the flag to %q", got)
	}
	if !strings.Contains(w.fields(plain).Meta, `"screenshot":true`) {
		t.Errorf("meta = %s", w.fields(plain).Meta)
	}
}

func TestBackfillMarksExistingPhotosAndIsIdempotent(t *testing.T) {
	w := newWorld(t)
	shot, _ := w.photo("Screenshot 7.jpg", []byte("\xff\xd8\xff\xd9"), "image/jpeg")
	cam, _ := w.photo("IMG_1.png", png(tiffWithMake("Sony")), "image/png")
	bare, _ := w.photo("IMG_2.png", png(nil), "image/png")
	jpg, _ := w.photo("trip.jpg", []byte("\xff\xd8\xff\xd9"), "image/jpeg")
	touched := 0
	w.worker.WorkspaceChanged = func(string) { touched++ }

	job := jobs.Job{ID: "b", Type: extract.BackfillJobType, Workspace: w.ws.Id}
	for i := 0; i < 2; i++ {
		if err := w.worker.Backfill(context.Background(), nil, job); err != nil {
			t.Fatal(err)
		}
	}
	want := map[string]string{shot: "1", cam: "0", bare: "1", jpg: "0"}
	for id, flag := range want {
		if got := screenshotFlag(w, id); got != flag {
			t.Errorf("flag of %s = %q, want %q", id, got, flag)
		}
	}
	if touched != 1 {
		t.Errorf("the workspace was announced %d times, want once (the second run finds nothing to do)", touched)
	}
}
