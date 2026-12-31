// @file namedate_test.go
// @description Dates in file names and XMP packets, when extraction uses them, and the `media-dates` backfill of photos that sit on their upload day.
package extract_test

import (
	"context"
	"testing"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/extract"
	"drift/internal/jobs"
)

func TestParseNameDate(t *testing.T) {
	for name, want := range map[string]string{
		"Screenshot 2025-07-17 at 10.22.33.png":                     "2025-07-17 10:22:33.000",
		"Screenshot 2025-07-17 at 9.05.03\u202fPM.png":              "2025-07-17 21:05:03.000",
		"Screen Shot 2019-03-04 at 12.00.01 AM (2).png":             "2019-03-04 00:00:01.000",
		"Schermafbeelding 2023-07-14 om 09.30.15.png":               "2023-07-14 09:30:15.000",
		"Capture d\u2019\u00e9cran 2023-07-14 a\u0300 09.30.15.png": "2023-07-14 09:30:15.000",
		"Screenshot 2023-07-14 093015.png":                          "2023-07-14 09:30:15.000",
		"Screenshot_20230714-093015_WhatsApp.jpg":                   "2023-07-14 09:30:15.000",
		"Screenshot_2023-07-14-09-30-15-123_com.example.jpg":        "2023-07-14 09:30:15.000",
		"IMG_20230714_093015.jpg":                                   "2023-07-14 09:30:15.000",
		"PXL_20230714_093015123.MP.jpg":                             "2023-07-14 09:30:15.000",
		"IMG20230714093015.heic":                                    "2023-07-14 09:30:15.000",
		"WhatsApp Image 2023-04-01 at 10.11.12 (1).jpeg":            "2023-04-01 10:11:12.000",
		"00000012-PHOTO-2019-04-01-10-11-12.jpg":                    "2019-04-01 10:11:12.000",
		"photo_2023-07-14_09-30-15.jpg":                             "2023-07-14 09:30:15.000",
		"signal-2023-01-02-101112.jpg":                              "2023-01-02 10:11:12.000",
		"FB_IMG_1689327015123.jpg":                                  "2023-07-14 09:30:15.123",
		// A day without a clock is noon; WhatsApp's number keeps the order of the day.
		"IMG-20230401-WA0012.jpg":                  "2023-04-01 12:00:00.012 day",
		"VID-20230401-WA0003.mp4":                  "2023-04-01 12:00:00.003 day",
		"2023-07-14 beach.heic":                    "2023-07-14 12:00:00.000 day",
		"2023-07-14 at 99.99.png":                  "2023-07-14 12:00:00.000 day",
		"IMG_1234.HEIC":                            "",
		"Screenshot.png":                           "",
		"2023-13-40.png":                           "",
		"14-07-2023.png":                           "", // day or month first: ambiguous
		"a20230714b.png":                           "", // part of a hash
		"9f8e20230714c1.png":                       "",
		"scan 1201230714.png":                      "",
		"IMG_29990101_120000.jpg":                  "",
		"123456_1015312345678_n.jpg":               "",
		"3F2504E0-4F89-11D3-9A0C-0305E82C3301.jpg": "",
	} {
		got := ""
		if d, ok := extract.ParseNameDate(name); ok {
			got = d.At.Format("2006-01-02 15:04:05.000")
			if !d.HasClock {
				got += " day"
			}
		}
		if got != want {
			t.Errorf("%s = %q, want %q", name, got, want)
		}
	}
}

func xmpPNG(body string) []byte {
	return []byte("\x89PNG\r\n\x1a\niTXtXML:com.adobe.xmp\x00\x00\x00\x00\x00<x:xmpmeta xmlns:x=\"adobe:ns:meta/\">" + body + "</x:xmpmeta>IDAT")
}

func TestImageTakenReadsXMPWithoutEXIF(t *testing.T) {
	for body, want := range map[string]string{
		`<photoshop:DateCreated>2023-07-14T09:30:15</photoshop:DateCreated>`:                                            "2023-07-14 09:30:15 false 0",
		`<rdf:Description xmp:CreateDate="2024-01-01T00:00:00Z" exif:DateTimeOriginal="2023-07-14T09:30:15.12+02:00"/>`: "2023-07-14 07:30:15 true 120",
		`<xmp:CreateDate>2023-07-14T09:30</xmp:CreateDate>`:                                                             "2023-07-14 09:30:00 false 0",
		`<exif:UserComment>Screenshot</exif:UserComment>`:                                                               "",
	} {
		got := ""
		if at := extract.ImageTaken(xmpPNG(body)); !at.At.IsZero() {
			got = at.At.Format("2006-01-02 15:04:05")
			if at.HasOffset {
				got += " true"
			} else {
				got += " false"
			}
			got += " " + itoa(at.Offset)
		}
		if got != want {
			t.Errorf("%s = %q, want %q", body, got, want)
		}
	}
}

func itoa(n int) string {
	if n == 0 {
		return "0"
	}
	s := ""
	for ; n > 0; n /= 10 {
		s = string(rune('0'+n%10)) + s
	}
	return s
}

// taken sets an item's capture date ("created": the upload time) and reads it back after fn.
func (w *world) setTaken(id, at string) {
	w.t.Helper()
	q, p := "UPDATE items SET takenAt = {:at} WHERE id = {:id}", dbx.Params{"at": at, "id": id}
	if at == "created" {
		q, p = "UPDATE items SET takenAt = created WHERE id = {:id}", dbx.Params{"id": id}
	}
	if _, err := w.app.DB().NewQuery(q).Bind(p).Execute(); err != nil {
		w.t.Fatal(err)
	}
}

func TestExtractionTakesTheDateOfTheNameWhenTheFileHasNone(t *testing.T) {
	w := newWorld(t)
	today := time.Now().UTC().Format("2006-01-02")
	for _, c := range []struct{ name, had, want string }{
		{"Screenshot 2023-07-14 at 09.30.15.png", "created", "2023-07-14 09:30:15.000Z"},
		// The clock in a name is better than the modified time of a file that was copied around.
		{"Screenshot 2023-07-15 at 09.30.15.png", "2024-02-02 02:02:02.000Z", "2023-07-15 09:30:15.000Z"},
		// A day alone gives way to a modified time on that day, and beats one that is not.
		{"IMG-20230401-WA0001.png", "2023-04-01 18:05:00.000Z", "2023-04-01 18:05:00.000Z"},
		{"IMG-20230401-WA0002.png", "created", "2023-04-01 12:00:00.002Z"},
		{"IMG_0001.png", "2022-02-02 02:02:02.000Z", "2022-02-02 02:02:02.000Z"},
		{"IMG_0002.png", "created", today},
	} {
		id, b := w.photo(c.name, append(png(nil), c.name...), "image/png")
		w.setTaken(id, c.had)
		w.run(b)
		if got := w.fields(id).TakenAt; got != c.want && (c.want != today || got[:10] != today) {
			t.Errorf("%s: takenAt = %q, want %q", c.name, got, c.want)
		}
	}
	// A date in the file beats the name.
	id, b := w.photo("IMG_20200101_101010.jpg", clockJPEG("2021:07:14 09:30:00", "", "", 0, 0, 0), "image/jpeg")
	w.run(b)
	if got := w.fields(id).TakenAt; got != "2021-07-14 09:30:00.000Z" {
		t.Errorf("a photo with EXIF: takenAt = %q", got)
	}
}

func TestDatesBackfillMovesOnlyPhotosOnTheirUploadDay(t *testing.T) {
	w := newWorld(t)
	add := func(name, had string, data []byte) string {
		id, _ := w.photo(name, append(data, name...), "image/png")
		w.setTaken(id, had)
		return id
	}
	named := add("Screenshot 2023-07-14 at 09.30.15.png", "created", png(nil))
	inside := add("IMG_1.png", "created", xmpPNG(`<photoshop:DateCreated>2022-03-04T05:06:07+01:00</photoshop:DateCreated>`))
	dated := add("Screenshot 2023-07-16 at 09.30.15.png", "2021-01-01 01:01:01.000Z", png(nil))
	unknown := add("IMG_2.png", "created", png(nil))
	before := map[string]fields{named: w.fields(named), unknown: w.fields(unknown)}
	changes := 0
	w.worker.WorkspaceChanged = func(string) { changes++ }

	job := jobs.Job{ID: "d", Type: extract.DatesBackfillJobType, Workspace: w.ws.Id}
	for i := 0; i < 2; i++ { // the second run finds nothing to change
		if err := w.worker.BackfillDates(context.Background(), nil, job); err != nil {
			t.Fatal(err)
		}
	}
	for id, want := range map[string]string{
		named: "2023-07-14 09:30:15.000Z", inside: "2022-03-04 04:06:07.000Z", dated: "2021-01-01 01:01:01.000Z", unknown: before[unknown].TakenAt,
	} {
		if got := w.fields(id).TakenAt; got != want {
			t.Errorf("takenAt of %s = %q, want %q", id, got, want)
		}
	}
	if got := w.fields(named).Updated; got != before[named].Updated {
		t.Errorf("updated moved from %q to %q", before[named].Updated, got)
	}
	if changes != 1 {
		t.Errorf("the workspace was announced %d times, want once", changes)
	}
}
