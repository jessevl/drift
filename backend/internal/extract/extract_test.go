// @file extract_test.go
// @description Tests the extraction job end to end on a test app: text, Markdown, CSV, DOCX and PDF files become searchable by their content, dates and sizes land in the items, and version guards and limits hold.
package extract_test

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/binary"
	"fmt"
	"strings"
	"testing"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"drift/internal/blobs"
	"drift/internal/extract"
	"drift/internal/jobs"
	"drift/internal/search"
	"drift/internal/testutil"
	"drift/internal/thumbs"
)

type world struct {
	t      *testing.T
	app    core.App
	store  *blobs.Store
	ws     *core.Record
	worker *extract.Worker
}

func newWorld(t *testing.T) *world {
	t.Helper()
	app := testutil.NewApp(t)
	user := testutil.CreateUser(t, app, "a@example.com")
	store := blobs.NewStore(app)
	gen := thumbs.NewGenerator()
	t.Cleanup(func() { _ = gen.Close() })
	return &world{t: t, app: app, store: store, ws: testutil.CreateWorkspace(t, app, user, "Team"), worker: &extract.Worker{Store: store, PDF: gen}}
}

// file creates a file item whose current version is a new blob with these bytes.
func (w *world) file(name string, data []byte, mime string) (*core.Record, *blobs.Blob) {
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

func (w *world) run(b *blobs.Blob) {
	w.t.Helper()
	if err := w.worker.Handle(context.Background(), jobs.Job{ID: "j", Type: extract.JobType, Target: b.SHA256, Attempt: 1}); err != nil {
		w.t.Fatal(err)
	}
}

type fields struct{ DocText, Excerpt, Meta, TakenAt, Updated string }

func (w *world) fields(id string) fields {
	w.t.Helper()
	var f fields
	err := w.app.DB().NewQuery("SELECT docText, excerpt, COALESCE(meta, '') AS meta, takenAt, updated FROM items WHERE id = {:id}").
		Bind(dbx.Params{"id": id}).Row(&f.DocText, &f.Excerpt, &f.Meta, &f.TakenAt, &f.Updated)
	if err != nil {
		w.t.Fatal(err)
	}
	return f
}

// found reports whether a content search for the word returns the item.
func (w *world) found(word, id string) bool {
	w.t.Helper()
	res, err := search.Run(w.app, search.Params{Query: word, Workspace: w.ws.Id, Limit: 20, Include: []string{"content"}})
	if err != nil {
		w.t.Fatal(err)
	}
	for _, it := range res.Items {
		if it.ID == id {
			return true
		}
	}
	return false
}

func docx(paragraphs ...string) []byte {
	var body strings.Builder
	for _, p := range paragraphs {
		body.WriteString("<w:p><w:r><w:t>" + p + "</w:t></w:r></w:p>")
	}
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	f, _ := zw.Create("word/document.xml")
	_, _ = f.Write([]byte(`<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>` + body.String() + `</w:body></w:document>`))
	_ = zw.Close()
	return buf.Bytes()
}

// pdf builds a small valid PDF with one text line per page.
func pdf(lines ...string) []byte {
	var buf bytes.Buffer
	offsets := []int{}
	obj := func(body string) {
		offsets = append(offsets, buf.Len())
		fmt.Fprintf(&buf, "%d 0 obj\n%s\nendobj\n", len(offsets), body)
	}
	buf.WriteString("%PDF-1.4\n")
	obj("<< /Type /Catalog /Pages 2 0 R >>")
	kids := make([]string, len(lines))
	for i := range lines {
		kids[i] = fmt.Sprintf("%d 0 R", 4+i*2)
	}
	obj(fmt.Sprintf("<< /Type /Pages /Kids [%s] /Count %d >>", strings.Join(kids, " "), len(lines)))
	obj("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>")
	for i, line := range lines {
		obj(fmt.Sprintf("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents %d 0 R /Resources << /Font << /F1 3 0 R >> >> >>", 5+i*2))
		stream := fmt.Sprintf("BT /F1 24 Tf 72 700 Td (%s) Tj ET", line)
		obj(fmt.Sprintf("<< /Length %d >>\nstream\n%s\nendstream", len(stream), stream))
	}
	xref := buf.Len()
	fmt.Fprintf(&buf, "xref\n0 %d\n0000000000 65535 f \n", len(offsets)+1)
	for _, o := range offsets {
		fmt.Fprintf(&buf, "%010d 00000 n \n", o)
	}
	fmt.Fprintf(&buf, "trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n", len(offsets)+1, xref)
	return buf.Bytes()
}

func TestTextMarkdownAndCSVBecomeSearchable(t *testing.T) {
	w := newWorld(t)
	md, mdBlob := w.file("notes.md", []byte("# Plans\n\nThe quokka migration needs a budget.\n"), "text/markdown")
	csv, csvBlob := w.file("data.csv", []byte("name,city\nAda,Wellington\nGrace,Zanzibar\n"), "text/csv")
	txt, txtBlob := w.file("readme.txt", []byte("plain pangolin text"), "text/plain")
	before := w.fields(md.Id).Updated

	w.run(mdBlob)
	w.run(csvBlob)
	w.run(txtBlob)

	for word, id := range map[string]string{"quokka": md.Id, "Zanzibar": csv.Id, "pangolin": txt.Id} {
		if !w.found(word, id) {
			t.Errorf("a search for %q does not find its file", word)
		}
	}
	f := w.fields(md.Id)
	if !strings.Contains(f.DocText, "quokka migration") || !strings.HasPrefix(f.Excerpt, "# Plans The quokka") {
		t.Errorf("docText = %q excerpt = %q", f.DocText, f.Excerpt)
	}
	if f.Updated != before {
		t.Error("extracting must not touch `updated`")
	}
	if w.found("pangolin", md.Id) {
		t.Error("a file is found by words it does not contain")
	}
}

func TestDOCXBecomesSearchable(t *testing.T) {
	w := newWorld(t)
	item, b := w.file("letter.docx", docx("Dear walrus,", "The icebreaker arrives on Tuesday."), "application/vnd.openxmlformats-officedocument.wordprocessingml.document")
	w.run(b)
	if !w.found("icebreaker", item.Id) || !w.found("walrus", item.Id) {
		t.Errorf("docText = %q", w.fields(item.Id).DocText)
	}
	if got := w.fields(item.Id).DocText; got != "Dear walrus,\nThe icebreaker arrives on Tuesday." {
		t.Errorf("paragraphs are not kept apart: %q", got)
	}
}

func TestPDFBecomesSearchableAndOnlyTheFirstFiftyPagesAreRead(t *testing.T) {
	w := newWorld(t)
	item, b := w.file("report.pdf", pdf("Quarterly narwhal forecast", "Second page about lemurs"), "application/pdf")
	w.run(b)
	if !w.found("narwhal", item.Id) || !w.found("lemurs", item.Id) {
		t.Fatalf("docText = %q", w.fields(item.Id).DocText)
	}
	if meta := w.fields(item.Id).Meta; !strings.Contains(meta, `"pages":2`) {
		t.Errorf("meta = %s", meta)
	}

	lines := make([]string, 60)
	for i := range lines {
		lines[i] = fmt.Sprintf("pagemarker%02d", i+1)
	}
	long, lb := w.file("long.pdf", pdf(lines...), "application/pdf")
	w.run(lb)
	f := w.fields(long.Id)
	if !strings.Contains(f.DocText, "pagemarker50") || strings.Contains(f.DocText, "pagemarker51") {
		t.Errorf("expected pages 1-50 only, got %d bytes", len(f.DocText))
	}
	if !strings.Contains(f.Meta, `"pages":60`) {
		t.Errorf("meta = %s", f.Meta)
	}
}

func TestUnreadableFilesCompleteWithoutText(t *testing.T) {
	w := newWorld(t)
	notPDF, b1 := w.file("broken.pdf", []byte("this is not a pdf"), "application/pdf")
	notZip, b2 := w.file("broken.docx", []byte("nor is this"), "application/vnd.openxmlformats-officedocument.wordprocessingml.document")
	binary, b3 := w.file("data.txt", append([]byte("text"), make([]byte, 400)...), "text/plain")
	for _, b := range []*blobs.Blob{b1, b2, b3} {
		w.run(b) // must not fail: a retry would not help
	}
	for _, id := range []string{notPDF.Id, notZip.Id, binary.Id} {
		if f := w.fields(id); f.DocText != "" {
			t.Errorf("%s got text %q", id, f.DocText)
		}
	}
}

func TestLongTextIsCutAtTheFieldMaximum(t *testing.T) {
	w := newWorld(t)
	big := strings.Repeat("léopard ", extract.MaxTextBytes/8+5000)
	item, b := w.file("big.txt", []byte(big), "text/plain")
	w.run(b)
	got := w.fields(item.Id).DocText
	if len(got) > extract.MaxTextBytes || len(got) < extract.MaxTextBytes-4 {
		t.Errorf("stored %d bytes, limit %d", len(got), extract.MaxTextBytes)
	}
}

func TestOnlyTheCurrentVersionReceivesTheText(t *testing.T) {
	w := newWorld(t)
	item, old := w.file("a.txt", []byte("first version zebra"), "text/plain")
	_, fresh := w.file("b.txt", []byte("second version okapi"), "text/plain")
	// The item moves on to the second blob before the job for the first one runs.
	var ver string
	_ = w.app.DB().NewQuery("SELECT v.id FROM file_versions v JOIN blobs b ON b.id = v.blob WHERE b.sha256 = {:s}").Bind(dbx.Params{"s": fresh.SHA256}).Row(&ver)
	_, _ = w.app.DB().NewQuery("UPDATE items SET currentVersion = {:v} WHERE id = {:i}").Bind(dbx.Params{"v": ver, "i": item.Id}).Execute()
	w.run(old)
	if got := w.fields(item.Id).DocText; got != "" {
		t.Errorf("an older file's text was written onto the newer version: %q", got)
	}
}

func TestChangedIsCalledWithTheBlob(t *testing.T) {
	w := newWorld(t)
	var got string
	w.worker.Changed = func(sha string) { got = sha }
	_, b := w.file("a.txt", []byte("words"), "text/plain")
	w.run(b)
	if got != b.SHA256 {
		t.Errorf("Changed(%q)", got)
	}
}

// --- dates ---------------------------------------------------------------------------------------------------

// exifJPEG builds the head of a JPEG whose Exif block holds DateTimeOriginal (and optionally an offset).
func exifJPEG(original, offset string) []byte {
	order := binary.BigEndian
	ascii := func(s string) []byte { return append([]byte(s), 0) }
	// TIFF: header, IFD0 {ExifIFD pointer}, Exif IFD {DateTimeOriginal [, OffsetTimeOriginal]}, then the strings.
	exifEntries := 1
	if offset != "" {
		exifEntries = 2
	}
	ifd0 := 8
	exifIFD := ifd0 + 2 + 12 + 4
	data := exifIFD + 2 + exifEntries*12 + 4
	tiff := make([]byte, data)
	copy(tiff, "MM\x00\x2a")
	order.PutUint32(tiff[4:], uint32(ifd0))
	order.PutUint16(tiff[ifd0:], 1)
	entry := func(at int, tag, typ uint16, count uint32, value uint32) {
		order.PutUint16(tiff[at:], tag)
		order.PutUint16(tiff[at+2:], typ)
		order.PutUint32(tiff[at+4:], count)
		order.PutUint32(tiff[at+8:], value)
	}
	entry(ifd0+2, 0x8769, 4, 1, uint32(exifIFD))
	order.PutUint16(tiff[exifIFD:], uint16(exifEntries))
	stringsAt := data
	original = original + "\x00"
	entry(exifIFD+2, 0x9003, 2, uint32(len(original)), uint32(stringsAt))
	tiff = append(tiff, []byte(original)...)
	if offset != "" {
		entry(exifIFD+2+12, 0x9011, 2, uint32(len(offset)+1), uint32(len(tiff)))
		tiff = append(tiff, ascii(offset)...)
	}
	app1 := append([]byte("Exif\x00\x00"), tiff...)
	var out bytes.Buffer
	out.Write([]byte{0xFF, 0xD8, 0xFF, 0xE1})
	_ = binary.Write(&out, binary.BigEndian, uint16(len(app1)+2))
	out.Write(app1)
	out.Write([]byte{0xFF, 0xD9})
	return out.Bytes()
}

func TestImageDatesComeFromExif(t *testing.T) {
	got := extract.ImageTakenAt(exifJPEG("2021:07:14 09:30:00", ""))
	if want := time.Date(2021, 7, 14, 9, 30, 0, 0, time.UTC); !got.Equal(want) {
		t.Errorf("taken at %v, want %v", got, want)
	}
	got = extract.ImageTakenAt(exifJPEG("2021:07:14 09:30:00", "+02:00"))
	if want := time.Date(2021, 7, 14, 7, 30, 0, 0, time.UTC); !got.Equal(want) {
		t.Errorf("with an offset: %v, want %v", got, want)
	}
	// The same TIFF block inside another container (HEIC, WebP, PNG) is found by its header.
	jpeg := exifJPEG("2019:12:31 23:59:58", "")
	wrapped := append([]byte("\x00\x00\x00\x18ftypheic\x00\x00\x00\x00heicmif1\x00\x00\x00\x06Exif\x00\x00"), jpeg[12:]...)
	if got := extract.ImageTakenAt(wrapped); got.Year() != 2019 || got.Month() != 12 {
		t.Errorf("TIFF inside a container: %v", got)
	}
	for _, junk := range [][]byte{nil, []byte("not an image"), exifJPEG("0000:00:00 00:00:00", ""), exifJPEG("2999:01:01 00:00:00", ""), {0xFF, 0xD8, 0xFF}} {
		if got := extract.ImageTakenAt(junk); !got.IsZero() {
			t.Errorf("junk or implausible input gave %v", got)
		}
	}
}

func TestVideoDatesComeFromTheMovieHeader(t *testing.T) {
	box := func(kind string, payload []byte) []byte {
		out := make([]byte, 8, 8+len(payload))
		binary.BigEndian.PutUint32(out, uint32(8+len(payload)))
		copy(out[4:], kind)
		return append(out, payload...)
	}
	created := time.Date(2022, 3, 5, 10, 0, 0, 0, time.UTC)
	mvhd := make([]byte, 100)
	binary.BigEndian.PutUint32(mvhd[4:], uint32(created.Sub(time.Date(1904, 1, 1, 0, 0, 0, 0, time.UTC))/time.Second))
	binary.BigEndian.PutUint32(mvhd[12:], 1000) // timescale
	binary.BigEndian.PutUint32(mvhd[16:], 90_000)
	// A "mdat" with 1 MB of payload sits before the "moov", as phones write it.
	file := append(box("ftyp", []byte("isom\x00\x00\x00\x00")), box("mdat", make([]byte, 1<<20))...)
	file = append(file, box("moov", box("mvhd", mvhd))...)

	info, ok := extract.ParseMP4(bytes.NewReader(file))
	if !ok || !info.Created.Equal(created) || info.Duration != 90 {
		t.Errorf("info = %+v ok = %v", info, ok)
	}
	if _, ok := extract.ParseMP4(bytes.NewReader([]byte("nothing here"))); ok {
		t.Error("garbage parsed as a movie")
	}
}

func TestImagesAndVideosStoreTheirDates(t *testing.T) {
	w := newWorld(t)
	var announced []string
	w.worker.WorkspaceChanged = func(ws string) { announced = append(announced, ws) }
	item, b := w.file("IMG_1.jpg", exifJPEG("2020:02:29 12:00:00", ""), "image/jpeg")
	w.run(b)
	if len(announced) != 1 || announced[0] != w.ws.Id {
		t.Errorf("a new takenAt announced %v, want the workspace once", announced)
	}
	if got := w.fields(item.Id).TakenAt; !strings.HasPrefix(got, "2020-02-29 12:00:00") {
		t.Errorf("takenAt = %q", got)
	}
	plain, pb := w.file("plain.jpg", []byte("\xff\xd8\xff\xd9"), "image/jpeg")
	_, _ = w.app.DB().NewQuery("UPDATE items SET takenAt = '2024-01-01 00:00:00.000Z' WHERE id = {:i}").Bind(dbx.Params{"i": plain.Id}).Execute()
	w.run(pb)
	if got := w.fields(plain.Id).TakenAt; got != "2024-01-01 00:00:00.000Z" {
		t.Errorf("a file without EXIF keeps its upload date, got %q", got)
	}
	if len(announced) != 1 {
		t.Errorf("a file whose date did not change announced the workspace: %v", announced)
	}
}

func TestEnqueueOnlyForReadableTypes(t *testing.T) {
	for mime, want := range map[string]bool{
		"text/markdown": true, "application/pdf": true, "image/heic": true, "video/mp4": true,
		"application/vnd.openxmlformats-officedocument.wordprocessingml.document": true,
		"application/zip": false, "audio/mpeg": true, "application/octet-stream": false,
	} {
		if got := extract.KindOf(mime) != extract.KindNone; got != want {
			t.Errorf("%s: %v", mime, got)
		}
	}
}

func TestAnItemDeletedBeforeItsTurnIsSkippedOnTheLastAttempt(t *testing.T) {
	w := newWorld(t)
	b, err := w.store.Ingest(context.Background(), w.ws.Id, bytes.NewReader([]byte("words")), "text/plain")
	if err != nil {
		t.Fatal(err)
	}
	j := jobs.Job{ID: "j", Type: extract.JobType, Target: b.SHA256, Attempt: 1}
	if err := w.worker.Handle(context.Background(), j); err == nil {
		t.Fatal("the first attempt should retry: the file may not exist yet")
	}
	j.Attempt = 3
	if err := w.worker.Handle(context.Background(), j); err != nil {
		t.Fatalf("the last attempt must complete without a failed job row: %v", err)
	}
}

// A date hint from the uploader (items.NewFile.TakenHint) sits in takenAt until the file's own metadata has a date:
// EXIF replaces it, a file without one keeps it.
func TestExifBeatsTheUploaderDateHint(t *testing.T) {
	w := newWorld(t)
	hint := "2023-07-14 09:30:15.250Z"
	withExif, b1 := w.file("a.jpg", exifJPEG("2020:02:29 12:00:00", ""), "image/jpeg")
	without, b2 := w.file("b.jpg", []byte("\xff\xd8\xff\xd9"), "image/jpeg")
	for _, id := range []string{withExif.Id, without.Id} {
		if _, err := w.app.DB().NewQuery("UPDATE items SET takenAt = {:t} WHERE id = {:i}").Bind(dbx.Params{"t": hint, "i": id}).Execute(); err != nil {
			t.Fatal(err)
		}
	}
	w.run(b1)
	w.run(b2)
	if got := w.fields(withExif.Id).TakenAt; !strings.HasPrefix(got, "2020-02-29 12:00:00") {
		t.Errorf("EXIF should win over the hint, got %q", got)
	}
	if got := w.fields(without.Id).TakenAt; got != hint {
		t.Errorf("a file without a date keeps the hint, got %q", got)
	}
}

func TestAVersionWithoutGPSKeepsThePhotosPlace(t *testing.T) {
	w := newWorld(t)
	item, _ := w.file("IMG_1.jpg", exifJPEG("2020:02:29 12:00:00", ""), "image/jpeg")
	_, _ = w.app.DB().NewQuery(`UPDATE items SET lat = 52.09, lon = 5.12, meta = '{"place":{"cc":"NL"},"geo":1}' WHERE id = {:i}`).Bind(dbx.Params{"i": item.Id}).Execute()
	// An editor export without EXIF becomes the second version.
	data := []byte("\xff\xd8\xff\xd9")
	nb, err := w.store.Ingest(context.Background(), w.ws.Id, bytes.NewReader(data), "image/jpeg")
	if err != nil {
		t.Fatal(err)
	}
	v2 := core.GenerateDefaultRandomId()
	_, _ = w.app.DB().NewQuery(`INSERT INTO file_versions (id, item, blob, size, created) VALUES ({:id}, {:item}, {:blob}, {:size}, '')`).Bind(dbx.Params{"id": v2, "item": item.Id, "blob": nb.ID, "size": nb.Size}).Execute()
	_, _ = w.app.DB().NewQuery("UPDATE items SET currentVersion = {:v} WHERE id = {:i}").Bind(dbx.Params{"v": v2, "i": item.Id}).Execute()
	w.run(nb)
	var lat float64
	_ = w.app.DB().NewQuery("SELECT lat FROM items WHERE id = {:i}").Bind(dbx.Params{"i": item.Id}).Row(&lat)
	if f := w.fields(item.Id); lat != 52.09 || !strings.Contains(f.Meta, `"cc":"NL"`) {
		t.Errorf("lat %v meta %s: the place was lost", lat, f.Meta)
	}
}
