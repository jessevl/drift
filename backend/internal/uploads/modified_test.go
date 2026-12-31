// @file modified_test.go
// @description The `modified` upload field (the file's modified time on the sender's device) becomes a new photo's capture date until extraction finds one; out-of-range and malformed values are ignored.
package uploads_test

import (
	"bytes"
	"fmt"
	"mime/multipart"
	"net/http"
	"strings"
	"testing"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/testutil"
	"drift/internal/uploads"
)

func (e *env) takenAt(item string) (taken, created string) {
	e.t.Helper()
	var r struct {
		Taken   string `db:"takenAt"`
		Created string `db:"created"`
	}
	if err := e.s.App.DB().NewQuery("SELECT takenAt, created FROM items WHERE id = {:id}").Bind(dbx.Params{"id": item}).One(&r); err != nil {
		e.t.Fatal(err)
	}
	return r.Taken, r.Created
}

func (e *env) tusModified(name, modified string) string {
	e.t.Helper()
	meta := e.meta(name, "", "suffix")
	meta["filetype"] = "image/png"
	if modified != "" {
		meta["modified"] = modified
	}
	create, finish := e.tus(e.member, meta, []byte("\x89PNG\r\n\x1a\n not a real picture"))
	if finish == nil {
		e.t.Fatalf("create %s: %d %s", name, create.Code, create.Body.String())
	}
	return finish.Header().Get(uploads.HeaderItem)
}

func TestModifiedBecomesTheTakenDateOfANewPhoto(t *testing.T) {
	e := newEnv(t, 0)
	at := time.Date(2023, 7, 14, 9, 30, 15, 250_000_000, time.UTC)
	item := e.tusModified("Screenshot.png", fmt.Sprint(at.UnixMilli()))
	taken, _ := e.takenAt(item)
	if taken != "2023-07-14 09:30:15.250Z" {
		t.Errorf("takenAt = %q, want the modified time", taken)
	}
}

func TestModifiedOutOfRangeOrMalformedKeepsTheUploadTime(t *testing.T) {
	e := newEnv(t, 0)
	cases := map[string]string{
		"absent":    "",
		"future":    fmt.Sprint(time.Now().Add(48 * time.Hour).UnixMilli()),
		"before80":  fmt.Sprint(time.Date(1979, 12, 31, 0, 0, 0, 0, time.UTC).UnixMilli()),
		"negative":  "-5",
		"text":      "yesterday",
		"fractions": "1700000000000.5",
		"seconds":   "1700000000", // seconds read as milliseconds fall in 1970: ignored, not trusted
	}
	for name, value := range cases {
		item := e.tusModified(name+".png", value)
		taken, created := e.takenAt(item)
		if !strings.HasPrefix(taken, created[:16]) {
			t.Errorf("%s: takenAt = %q, want the upload time (%q)", name, taken, created)
		}
	}
	// A clock a few hours ahead is still accepted.
	soon := time.Now().Add(3 * time.Hour).UTC()
	item := e.tusModified("soon.png", fmt.Sprint(soon.UnixMilli()))
	if taken, _ := e.takenAt(item); !strings.HasPrefix(taken, soon.Format("2006-01-02 15:04")) {
		t.Errorf("a modified time 3 hours ahead was ignored: %q", taken)
	}
}

func TestModifiedLeavesNonMediaAlone(t *testing.T) {
	e := newEnv(t, 0)
	meta := e.meta("notes.txt", "", "suffix")
	meta["modified"] = fmt.Sprint(time.Date(2020, 1, 1, 0, 0, 0, 0, time.UTC).UnixMilli())
	_, finish := e.tus(e.member, meta, []byte("plain words"))
	taken, _ := e.takenAt(finish.Header().Get(uploads.HeaderItem))
	if taken != "" {
		t.Errorf("a text file got takenAt %q", taken)
	}
}

func TestBatchModifiedAppliesToTheNextFileOnly(t *testing.T) {
	e := newEnv(t, 0)
	var buf bytes.Buffer
	w := multipart.NewWriter(&buf)
	_ = w.WriteField("workspace", e.ws.Id)
	_ = w.WriteField("parent", "")
	_ = w.WriteField("conflict", "suffix")
	_ = w.WriteField("modified", fmt.Sprint(time.Date(2021, 5, 6, 7, 8, 9, 0, time.UTC).UnixMilli()))
	for _, name := range []string{"a.png", "b.png"} {
		h := make(map[string][]string)
		h["Content-Disposition"] = []string{fmt.Sprintf(`form-data; name="files"; filename=%q`, name)}
		h["Content-Type"] = []string{"image/png"}
		part, _ := w.CreatePart(h)
		_, _ = part.Write([]byte("\x89PNG\r\n\x1a\n " + name))
	}
	_ = w.Close()
	rec := e.s.Do(testutil.Request{Method: http.MethodPost, URL: "/api/uploads/batch", Token: e.member, Body: buf.String(), ContentType: w.FormDataContentType()})
	if rec.Code != http.StatusOK {
		t.Fatalf("batch = %d %s", rec.Code, rec.Body.String())
	}
	res := decodeResults(t, rec)
	if taken, _ := e.takenAt(res[0].Item); taken != "2021-05-06 07:08:09.000Z" {
		t.Errorf("first file takenAt = %q", taken)
	}
	if taken, created := e.takenAt(res[1].Item); !strings.HasPrefix(taken, created[:16]) {
		t.Errorf("second file takenAt = %q, want the upload time", taken)
	}
}

func TestParseModified(t *testing.T) {
	now := time.Date(2026, 12, 8, 12, 0, 0, 0, time.UTC)
	if got := uploads.ParseModified("1700000000000", now); got.UnixMilli() != 1700000000000 {
		t.Errorf("valid value gave %v", got)
	}
	for _, v := range []string{"", " ", "x", "0", "315532799999", fmt.Sprint(now.Add(25 * time.Hour).UnixMilli())} {
		if got := uploads.ParseModified(v, now); !got.IsZero() {
			t.Errorf("%q gave %v, want zero", v, got)
		}
	}
	if got := uploads.ParseModified("315532800000", now); got.IsZero() {
		t.Error("1980-01-01 itself is accepted")
	}
}

func TestSendingAPhotoAgainRepairsItsUploadDate(t *testing.T) {
	e := newEnv(t, 0)
	at := fmt.Sprint(time.Date(2023, 7, 14, 9, 30, 15, 0, time.UTC).UnixMilli())
	photo := []byte("\x89PNG\r\n\x1a\n a picture without a date")
	send := func(name, conflict, modified string, data []byte) uploads.Result {
		t.Helper()
		var buf bytes.Buffer
		w := multipart.NewWriter(&buf)
		for _, f := range [][2]string{{"workspace", e.ws.Id}, {"parent", ""}, {"conflict", conflict}, {"modified", modified}} {
			_ = w.WriteField(f[0], f[1])
		}
		part, _ := w.CreateFormFile("files", name)
		_, _ = part.Write(data)
		_ = w.Close()
		return decodeResults(t, e.s.Do(testutil.Request{Method: http.MethodPost, URL: "/api/uploads/batch", Token: e.member, Body: buf.String(), ContentType: w.FormDataContentType()}))[0]
	}

	item := send("IMG_1.png", "suffix", "", photo).Item
	// Another picture under the name is a conflict like any other and says nothing about this one's date.
	if res := send("IMG_1.png", "ask", at, append([]byte(nil), append(photo[:len(photo)-1], 'X')...)); res.Code != http.StatusConflict {
		t.Errorf("another picture = %+v, want 409", res)
	}
	photo[len(photo)-1] = 'e'
	if taken, created := e.takenAt(item); !strings.HasPrefix(taken, created[:16]) {
		t.Fatalf("takenAt = %q before the repair, want the upload time", taken)
	}
	if res := send("IMG_1.png", "ask", at, photo); res.Status != uploads.Skipped || res.Item != item {
		t.Errorf("the same picture = %+v, want it skipped", res)
	}
	if taken, _ := e.takenAt(item); taken != "2023-07-14 09:30:15.000Z" {
		t.Errorf("takenAt = %q, want the modified time", taken)
	}
	// A date that is known stays.
	later := fmt.Sprint(time.Date(2024, 1, 1, 0, 0, 0, 0, time.UTC).UnixMilli())
	send("IMG_1.png", "skip", later, photo)
	if taken, _ := e.takenAt(item); taken != "2023-07-14 09:30:15.000Z" {
		t.Errorf("a known date moved to %q", taken)
	}
	if n := e.count("SELECT COUNT(*) FROM items WHERE type = 'file'", nil); n != 1 {
		t.Errorf("%d files, want the one", n)
	}
}

func TestResumableUploadOfAPhotoThatIsHereRepairsItsUploadDate(t *testing.T) {
	e := newEnv(t, 0)
	data := []byte("\x89PNG\r\n\x1a\n not a real picture") // what tusModified sends
	item := e.tusModified("IMG_2.png", "")
	meta := e.meta("IMG_2.png", "", "ask")
	meta["modified"] = fmt.Sprint(time.Date(2023, 7, 14, 9, 30, 15, 0, time.UTC).UnixMilli())
	if create, _ := e.tus(e.member, meta, append(data, '!')); create.Code != http.StatusConflict {
		t.Fatalf("another size = %d, want 409", create.Code)
	}
	if taken, created := e.takenAt(item); !strings.HasPrefix(taken, created[:16]) {
		t.Errorf("a file of another size changed the date to %q", taken)
	}
	if create, _ := e.tus(e.member, meta, data); create.Code != http.StatusConflict || create.Header().Get(uploads.HeaderStatus) != "skipped" {
		t.Fatalf("the same photo = %d, want 409 that says skipped", create.Code)
	}
	if taken, _ := e.takenAt(item); taken != "2023-07-14 09:30:15.000Z" {
		t.Errorf("takenAt = %q, want the modified time", taken)
	}
}

// The date in a photo's name is there from the start: the job that reads metadata may be hours behind.
func TestADateInTheNameIsTakenAtOnce(t *testing.T) {
	e := newEnv(t, 0)
	unpacked := fmt.Sprint(time.Now().UnixMilli())
	for name, want := range map[string]string{
		"IMG-20180816-WA0127.jpg":               "2018-08-16 12:00:00.127Z",
		"Screenshot 2019-07-11 at 18.54.18.png": "2019-07-11 18:54:18.000Z",
	} {
		for _, modified := range []string{unpacked, ""} {
			if taken, _ := e.takenAt(e.tusModified(name, modified)); taken != want {
				t.Errorf("%s with modified %q: takenAt = %q, want %q", name, modified, taken, want)
			}
		}
	}
	// The name says only the day, the modified time also the hour.
	at := time.Date(2018, 8, 16, 21, 5, 0, 0, time.UTC)
	if taken, _ := e.takenAt(e.tusModified("IMG-20180816-WA0001.jpg", fmt.Sprint(at.UnixMilli()))); taken != "2018-08-16 21:05:00.000Z" {
		t.Errorf("takenAt = %q, want the modified time on the day in the name", taken)
	}
}
