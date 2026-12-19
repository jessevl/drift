// @file taken_test.go
// @description Capture-time offsets: OffsetTimeOriginal, the offset derived from the GPS clock (rounded to 15 minutes), the QuickTime creation date, what extraction stores in `takenOffset` and `takenLocal`, and the `media-tz` backfill.
package extract_test

import (
	"bytes"
	"context"
	"encoding/binary"
	"testing"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/extract"
	"drift/internal/jobs"
)

// clockJPEG builds a JPEG whose Exif holds DateTimeOriginal (and OffsetTimeOriginal when offset is set) and a GPS IFD with
// GPSDateStamp and GPSTimeStamp (skipped when gpsDate is empty).
func clockJPEG(original, offset, gpsDate string, h, m, s uint32) []byte {
	o := binary.BigEndian
	var tiff bytes.Buffer
	put16 := func(v uint16) { _ = binary.Write(&tiff, o, v) }
	put32 := func(v uint32) { _ = binary.Write(&tiff, o, v) }
	exifEntries := 1
	if offset != "" {
		exifEntries++
	}
	ifd0Entries := 1
	if gpsDate != "" {
		ifd0Entries++
	}
	ifd0 := 8
	exifIFD := ifd0 + 2 + ifd0Entries*12 + 4
	gpsIFD := exifIFD + 2 + exifEntries*12 + 4
	dataAt := gpsIFD + 2 + 2*12 + 4
	if gpsDate == "" {
		dataAt = gpsIFD
	}
	tiff.WriteString("MM\x00\x2a")
	put32(uint32(ifd0))
	put16(uint16(ifd0Entries))
	put16(0x8769)
	put16(4)
	put32(1)
	put32(uint32(exifIFD))
	if gpsDate != "" {
		put16(0x8825)
		put16(4)
		put32(1)
		put32(uint32(gpsIFD))
	}
	put32(0)
	// Exif IFD; strings and rationals go after the IFDs.
	var extra bytes.Buffer
	ref := func() uint32 { return uint32(dataAt + extra.Len()) }
	put16(uint16(exifEntries))
	put16(0x9003)
	put16(2)
	put32(uint32(len(original) + 1))
	put32(ref())
	extra.WriteString(original + "\x00")
	if offset != "" {
		put16(0x9011)
		put16(2)
		put32(uint32(len(offset) + 1))
		put32(ref())
		extra.WriteString(offset + "\x00")
	}
	put32(0)
	if gpsDate != "" {
		put16(2)
		put16(0x0007) // GPSTimeStamp
		put16(5)
		put32(3)
		put32(ref())
		for _, v := range []uint32{h, 1, m, 1, s, 1} {
			_ = binary.Write(&extra, o, v)
		}
		put16(0x001D) // GPSDateStamp
		put16(2)
		put32(uint32(len(gpsDate) + 1))
		put32(ref())
		extra.WriteString(gpsDate + "\x00")
		put32(0)
	}
	tiff.Write(extra.Bytes())
	app1 := append([]byte("Exif\x00\x00"), tiff.Bytes()...)
	var out bytes.Buffer
	out.Write([]byte{0xFF, 0xD8, 0xFF, 0xE1})
	_ = binary.Write(&out, binary.BigEndian, uint16(len(app1)+2))
	out.Write(app1)
	out.Write([]byte{0xFF, 0xD9})
	return out.Bytes()
}

func TestImageTakenOffsets(t *testing.T) {
	utc := func(y int, mo time.Month, d, h, mi int) time.Time { return time.Date(y, mo, d, h, mi, 0, 0, time.UTC) }
	cases := []struct {
		name       string
		head       []byte
		at         time.Time
		offset     int
		hasOffset  bool
		wantNoTime bool
	}{
		{"OffsetTimeOriginal", clockJPEG("2021:07:14 00:30:00", "+01:00", "", 0, 0, 0), utc(2021, 7, 13, 23, 30), 60, true, false},
		{"negative offset", clockJPEG("2021:07:14 20:00:00", "-07:00", "", 0, 0, 0), utc(2021, 7, 15, 3, 0), -420, true, false},
		{"no offset, no GPS clock", clockJPEG("2021:07:14 09:30:00", "", "", 0, 0, 0), utc(2021, 7, 14, 9, 30), 0, false, false},
		// Camera clock 00:30 local; GPS clock 23:29:50 UTC the day before: +1:00 (rounded from 1h00m10s).
		{"derived from the GPS clock", clockJPEG("2021:07:14 00:30:00", "", "2021:07:13", 23, 29, 50), utc(2021, 7, 13, 23, 30), 60, true, false},
		// A half-hour zone (India, +5:30) with a fix a few minutes old.
		{"derived half-hour zone", clockJPEG("2021:07:14 12:00:00", "", "2021:07:14", 6, 24, 0), utc(2021, 7, 14, 6, 30), 330, true, false},
		{"derived zero offset", clockJPEG("2021:07:14 12:00:00", "", "2021:07:14", 12, 0, 5), utc(2021, 7, 14, 12, 0), 0, true, false},
		// A GPS clock a day off the camera clock is not a time zone.
		{"implausible GPS clock", clockJPEG("2021:07:14 12:00:00", "", "2021:07-10", 12, 0, 0), utc(2021, 7, 14, 12, 0), 0, false, false},
		{"explicit offset beats GPS", clockJPEG("2021:07:14 12:00:00", "+02:00", "2021:07:14", 12, 0, 0), utc(2021, 7, 14, 10, 0), 120, true, false},
	}
	for _, c := range cases {
		got := extract.ImageTaken(c.head)
		if !got.At.Equal(c.at) || got.HasOffset != c.hasOffset || got.Offset != c.offset {
			t.Errorf("%s: %+v, want at %v offset %d known %v", c.name, got, c.at, c.offset, c.hasOffset)
		}
	}
}

// quickTimeMovie is a movie whose moov holds the creation date key and its value, as iPhones write them.
func quickTimeMovie(date string) []byte {
	payload := append([]byte("mdtakeys\x00\x00\x00\x01com.apple.quicktime.creationdate"), []byte("ilst\x00\x00\x00\x00data\x00\x00\x00\x01\x00\x00\x00\x00"+date)...)
	return mp4With(payload)
}

func TestVideoTakenFromQuickTimeCreationDate(t *testing.T) {
	got, ok := extract.VideoTaken(bytes.NewReader(quickTimeMovie("2023-07-14T12:30:00+0200")))
	if !ok || !got.HasOffset || got.Offset != 120 || !got.At.Equal(time.Date(2023, 7, 14, 10, 30, 0, 0, time.UTC)) {
		t.Errorf("got %+v ok %v", got, ok)
	}
	got, ok = extract.VideoTaken(bytes.NewReader(quickTimeMovie("2023-07-14T12:30:00-08:00")))
	if !ok || got.Offset != -480 || !got.At.Equal(time.Date(2023, 7, 14, 20, 30, 0, 0, time.UTC)) {
		t.Errorf("negative: %+v ok %v", got, ok)
	}
	if _, ok := extract.VideoTaken(bytes.NewReader(mp4With([]byte("nothing 2023-07-14T12:30:00+0200 here")))); ok {
		t.Error("a date without the creationdate key was trusted")
	}
}

func TestExtractionStoresTheOffsetAndLocalTime(t *testing.T) {
	w := newWorld(t)
	id, b := w.photo("lisbon.jpg", clockJPEG("2021:07:14 00:30:00", "+01:00", "", 0, 0, 0), "image/jpeg")
	w.run(b)
	var row struct {
		TakenAt     string `db:"takenAt"`
		TakenOffset *int   `db:"takenOffset"`
		TakenLocal  string `db:"takenLocal"`
	}
	if err := w.app.DB().NewQuery("SELECT takenAt, takenOffset, takenLocal FROM items WHERE id = {:i}").Bind(dbx.Params{"i": id}).One(&row); err != nil {
		t.Fatal(err)
	}
	if row.TakenOffset == nil || *row.TakenOffset != 60 || row.TakenAt[:16] != "2021-07-13 23:30" || row.TakenLocal[:16] != "2021-07-14 00:30" {
		t.Errorf("%+v", row)
	}
	plain, pb := w.photo("plain.jpg", clockJPEG("2021:07:14 09:30:00", "", "", 0, 0, 0), "image/jpeg")
	w.run(pb)
	if err := w.app.DB().NewQuery("SELECT takenAt, takenOffset, takenLocal FROM items WHERE id = {:i}").Bind(dbx.Params{"i": plain}).One(&row); err != nil {
		t.Fatal(err)
	}
	if row.TakenOffset != nil || row.TakenLocal != row.TakenAt || row.TakenAt[:16] != "2021-07-14 09:30" {
		t.Errorf("without an offset: %+v", row)
	}
}

func TestTZBackfillLearnsOffsetsAndMovesMonths(t *testing.T) {
	w := newWorld(t)
	// Extracted before migration 040a: an EXIF offset photo stored as UTC (no takenOffset, no tz mark) at 30 June 23:30Z,
	// and a GPS-clock photo stored as a wall clock labelled UTC.
	exif, _ := w.photo("a.jpg", clockJPEG("2021:07:01 00:30:00", "+01:00", "", 0, 0, 0), "image/jpeg")
	gps, _ := w.photo("b.jpg", clockJPEG("2021:07:01 00:30:00", "", "2021:06:30", 23, 30, 0), "image/jpeg")
	plain, _ := w.photo("c.jpg", clockJPEG("2021:07:01 00:30:00", "", "", 0, 0, 0), "image/jpeg")
	for id, taken := range map[string]string{exif: "2021-06-30 23:30:00.000Z", gps: "2021-07-01 00:30:00.000Z", plain: "2021-07-01 00:30:00.000Z"} {
		if _, err := w.app.DB().NewQuery("UPDATE items SET takenAt = {:t}, takenOffset = NULL WHERE id = {:i}").Bind(dbx.Params{"t": taken, "i": id}).Execute(); err != nil {
			t.Fatal(err)
		}
	}
	months := func() string {
		var ms []string
		_ = w.app.DB().NewQuery("SELECT month || ':' || n FROM media_months WHERE cls = 'photo' ORDER BY month").Column(&ms)
		return joinStrings(ms)
	}
	if got := months(); got != "2021-06:1,2021-07:2" {
		t.Fatalf("months before = %s", got)
	}
	job := jobs.Job{ID: "t", Type: extract.TZBackfillJobType, Workspace: w.ws.Id}
	for i := 0; i < 2; i++ { // the second run has nothing left to do
		if err := w.worker.BackfillTZ(context.Background(), nil, job); err != nil {
			t.Fatal(err)
		}
	}
	if got := months(); got != "2021-07:3" {
		t.Errorf("months after = %s, want all three in July (their local month)", got)
	}
	var off int
	var at string
	if err := w.app.DB().NewQuery("SELECT takenOffset, takenAt FROM items WHERE id = {:i}").Bind(dbx.Params{"i": gps}).Row(&off, &at); err != nil || off != 60 || at[:16] != "2021-06-30 23:30" {
		t.Errorf("gps photo: offset %d at %s (%v)", off, at, err)
	}
}

func joinStrings(s []string) string {
	out := ""
	for i, v := range s {
		if i > 0 {
			out += ","
		}
		out += v
	}
	return out
}
