// @file groups_test.go
// @description Tests the live photo, burst and motion photo readers: the Apple MakerNote of a JPEG and a HEIC-style block, the MOV `keys` and `ilst` identifier, Android burst names, Google XMP lengths and Samsung's trailer, and that extraction stores them as `meta.group` and `meta.motion` (and removes them again).
package extract_test

import (
	"bytes"
	"context"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"testing"

	"drift/internal/extract"
	"drift/internal/jobs"
)

// appleExif builds a big-endian TIFF block whose Exif IFD holds an Apple MakerNote with the given tags.
func appleExif(contentID, burstUUID string) []byte {
	be := binary.BigEndian
	note := []byte("Apple iOS\x00\x00\x01MM")
	entries := 0
	if contentID != "" {
		entries++
	}
	if burstUUID != "" {
		entries++
	}
	tail := 14 + 2 + entries*12 + 4
	data := []byte{}
	var ifd []byte
	ifd = be.AppendUint16(ifd, uint16(entries))
	add := func(tag uint16, s string) {
		ifd = be.AppendUint16(ifd, tag)
		ifd = be.AppendUint16(ifd, 2)
		ifd = be.AppendUint32(ifd, uint32(len(s)+1))
		ifd = be.AppendUint32(ifd, uint32(tail+len(data)))
		data = append(append(data, s...), 0)
	}
	if burstUUID != "" {
		add(0x000B, burstUUID)
	}
	if contentID != "" {
		add(0x0011, contentID)
	}
	ifd = be.AppendUint32(ifd, 0)
	note = append(append(note, ifd...), data...)

	// TIFF: header, IFD0 (Exif pointer), Exif IFD (MakerNote)
	var t []byte
	t = append(t, 'M', 'M', 0, 0x2a)
	t = be.AppendUint32(t, 8)
	t = be.AppendUint16(t, 1)
	t = be.AppendUint16(t, 0x8769)
	t = be.AppendUint16(t, 4)
	t = be.AppendUint32(t, 1)
	t = be.AppendUint32(t, 8+2+12+4)
	t = be.AppendUint32(t, 0)
	t = be.AppendUint16(t, 1)
	t = be.AppendUint16(t, 0x927C)
	t = be.AppendUint16(t, 7)
	t = be.AppendUint32(t, uint32(len(note)))
	t = be.AppendUint32(t, uint32(len(t)+4+4))
	t = be.AppendUint32(t, 0)
	return append(t, note...)
}

func jpegWithExif(tiff []byte, extra ...[]byte) []byte {
	out := []byte{0xFF, 0xD8}
	seg := append([]byte("Exif\x00\x00"), tiff...)
	out = append(out, 0xFF, 0xE1, byte((len(seg)+2)>>8), byte(len(seg)+2))
	out = append(out, seg...)
	for _, e := range extra {
		out = append(out, e...)
	}
	return append(out, 0xFF, 0xD9)
}

const liveID = "A1B2C3D4-0000-4000-8000-0123456789AB"

func TestImageGroupFromAppleMakerNote(t *testing.T) {
	g := extract.ImageGroup(jpegWithExif(appleExif(liveID, "")), "IMG_0001.JPG")
	if g == nil || g.ID() != "live:"+liveID {
		t.Fatalf("live photo group = %+v", g)
	}
	g = extract.ImageGroup(jpegWithExif(appleExif("", "BURST-UUID-1")), "IMG_0002.JPG")
	if g == nil || g.ID() != "burst:BURST-UUID-1" {
		t.Fatalf("burst group = %+v", g)
	}
	// A HEIC keeps the same EXIF block somewhere in its head.
	heic := append([]byte("\x00\x00\x00\x18ftypheic\x00\x00\x00\x00mif1heic"), appleExif(liveID, "")...)
	if g := extract.ImageGroup(heic, "IMG_0003.HEIC"); g == nil || g.ID() != "live:"+liveID {
		t.Fatalf("HEIC group = %+v", g)
	}
	if g := extract.ImageGroup(jpegWithExif(appleExif("", "")), "IMG_0004.JPG"); g != nil {
		t.Fatalf("plain photo has group %+v", g)
	}
}

func TestBurstNamesOfAndroid(t *testing.T) {
	cases := []struct {
		name  string
		id    string
		cover bool
	}{
		{"IMG_20150813_161139_BURST001_COVER.jpg", "burst:android-img_20150813_161139", true},
		{"IMG_20150813_161139_BURST002.jpg", "burst:android-img_20150813_161139", false},
		{"00001IMG_00001_BURST20181231103545123_COVER.JPG", "burst:android-20181231103545123", true},
		{"00007IMG_00007_BURST20181231103545123.JPG", "burst:android-20181231103545123", false},
	}
	for _, c := range cases {
		g := extract.ImageGroup(nil, c.name)
		if g == nil || g.ID() != c.id || g.Cover != c.cover {
			t.Errorf("%s: %+v, want %s cover=%v", c.name, g, c.id, c.cover)
		}
	}
	if g := extract.ImageGroup(nil, "holiday burst.jpg"); g != nil {
		t.Errorf("ordinary name grouped: %+v", g)
	}
}

// movie builds an MP4 whose moov holds a keys and ilst pair for the content identifier (and one unrelated key first).
func movie(id string) []byte {
	box := func(kind string, body ...[]byte) []byte {
		b := bytes.Join(body, nil)
		return append(binary.BigEndian.AppendUint32(nil, uint32(8+len(b))), append([]byte(kind), b...)...)
	}
	key := func(name string) []byte { return box("mdta", []byte(name)) }
	keys := box("keys", []byte{0, 0, 0, 0, 0, 0, 0, 2}, key("com.apple.quicktime.model"), key("com.apple.quicktime.content.identifier"))
	item := func(index uint32, value string) []byte {
		data := box("data", []byte{0, 0, 0, 1, 0, 0, 0, 0}, []byte(value))
		return append(binary.BigEndian.AppendUint32(nil, uint32(8+len(data))), append(binary.BigEndian.AppendUint32(nil, index), data...)...)
	}
	ilst := box("ilst", item(1, "iPhone"), item(2, id))
	moov := box("moov", box("meta", []byte{0, 0, 0, 0}, keys, ilst))
	return append(box("ftyp", []byte("qt  \x00\x00\x00\x00")), moov...)
}

func TestVideoGroupFromQuickTimeKeys(t *testing.T) {
	g := extract.VideoGroup(bytes.NewReader(movie(liveID)))
	if g == nil || g.ID() != "live:"+liveID {
		t.Fatalf("group = %+v", g)
	}
	if g := extract.VideoGroup(bytes.NewReader(movie(""))); g != nil {
		t.Fatalf("empty identifier grouped: %+v", g)
	}
}

func xmp(body string) []byte {
	return []byte(`<?xpacket begin=""?><x:xmpmeta xmlns:x="adobe:ns:meta/">` + body + `</x:xmpmeta>`)
}

func TestGoogleMotionPhotos(t *testing.T) {
	mp4 := append([]byte("\x00\x00\x00\x18ftypmp42\x00\x00\x00\x00mp42isom"), bytes.Repeat([]byte{1}, 500)...)
	cases := map[string][]byte{
		"container": xmp(fmt.Sprintf(`<rdf:Description GCamera:MotionPhoto="1"><Container:Directory><rdf:Seq>
			<rdf:li><Container:Item Item:Mime="image/jpeg" Item:Semantic="Primary" Item:Length="0"/></rdf:li>
			<rdf:li><Container:Item Item:Mime="video/mp4" Item:Semantic="MotionPhoto" Item:Length="%d"/></rdf:li>
			</rdf:Seq></Container:Directory></rdf:Description>`, len(mp4))),
		"micro video": xmp(fmt.Sprintf(`<rdf:Description GCamera:MicroVideo="1" GCamera:MicroVideoOffset="%d"/>`, len(mp4))),
	}
	for name, x := range cases {
		file := append(jpegWithExif(nil, x), mp4...)
		head := file[:len(file)-len(mp4)]
		m, ok := extract.ImageMotion(bytes.NewReader(file), head, int64(len(file)))
		if !ok || m.Length != int64(len(mp4)) || m.Offset != int64(len(file)-len(mp4)) {
			t.Errorf("%s: %+v %v", name, m, ok)
		}
	}
	// A length that does not point at an MP4 is refused.
	file := append(jpegWithExif(nil, cases["container"]), bytes.Repeat([]byte{9}, 600)...)
	if _, ok := extract.ImageMotion(bytes.NewReader(file), file[:100], int64(len(file))); ok {
		t.Error("a range without ftyp was accepted")
	}
	// A still without the flag has none.
	plain := jpegWithExif(nil, xmp(`<rdf:Description GCamera:MotionPhoto="0"/>`))
	if _, ok := extract.ImageMotion(bytes.NewReader(plain), plain, int64(len(plain))); ok {
		t.Error("plain photo has motion")
	}
}

func TestSamsungMotionTrailer(t *testing.T) {
	mp4 := append([]byte("\x00\x00\x00\x18ftypmp42\x00\x00\x00\x00mp42isom"), bytes.Repeat([]byte{2}, 300)...)
	still := jpegWithExif(nil)
	block := append([]byte("\x00\x00\x00\x00\x00\x00\x00\x10MotionPhoto_Data"), mp4...)
	// SEFH: version, count, one entry (unknown, type, offset back from the directory, length)
	dir := []byte("SEFH")
	dir = binary.LittleEndian.AppendUint32(dir, 107)
	dir = binary.LittleEndian.AppendUint32(dir, 1)
	dir = binary.LittleEndian.AppendUint16(dir, 0)
	dir = binary.LittleEndian.AppendUint16(dir, 2975)
	dir = binary.LittleEndian.AppendUint32(dir, uint32(len(block)))
	dir = binary.LittleEndian.AppendUint32(dir, uint32(len(block)))
	file := append(append(append([]byte{}, still...), block...), dir...)
	file = binary.LittleEndian.AppendUint32(file, uint32(len(dir)))
	file = append(file, "SEFT"...)
	m, ok := extract.ImageMotion(bytes.NewReader(file), still, int64(len(file)))
	if !ok {
		t.Fatal("trailer not read")
	}
	if got := file[m.Offset : m.Offset+m.Length]; !bytes.Equal(got, mp4) {
		t.Fatalf("range holds %d bytes that are not the video (offset %d, length %d)", len(got), m.Offset, m.Length)
	}
}

func TestExtractStoresGroupAndMotionAndClearsThem(t *testing.T) {
	w := newWorld(t)
	mp4 := append([]byte("\x00\x00\x00\x18ftypmp42\x00\x00\x00\x00mp42isom"), bytes.Repeat([]byte{1}, 200)...)
	x := xmp(fmt.Sprintf(`<rdf:Description GCamera:MotionPhoto="1"><Container:Item Item:Semantic="MotionPhoto" Item:Length="%d"/></rdf:Description>`, len(mp4)))
	live := append(jpegWithExif(appleExif(liveID, ""), x), mp4...)
	var analyzed []string
	w.worker.Analyze = func(ws, sha, mime string) { analyzed = append(analyzed, sha) }
	item, b := w.file("IMG_1.jpg", live, "image/jpeg")
	w.run(b)
	var meta struct {
		Group  *extract.Group  `json:"group"`
		Motion *extract.Motion `json:"motion"`
		GX     int             `json:"gx"`
	}
	read := func() {
		meta.Group, meta.Motion, meta.GX = nil, nil, 0
		if err := json.Unmarshal([]byte(w.fields(item.Id).Meta), &meta); err != nil {
			t.Fatal(err)
		}
	}
	read()
	if meta.Group == nil || meta.Group.ID() != "live:"+liveID || meta.Motion == nil || meta.Motion.Length != int64(len(mp4)) || meta.GX != extract.GroupVersion {
		t.Fatalf("meta = %+v", meta)
	}
	if len(analyzed) != 1 || analyzed[0] != b.SHA256 {
		t.Errorf("analyze queued %v", analyzed)
	}
	// An Android burst frame has its key from the file name, per item.
	burst, bb := w.file("IMG_20150813_161139_BURST003.jpg", jpegWithExif(nil), "image/jpeg")
	w.run(bb)
	item = burst
	read()
	if meta.Group == nil || meta.Group.ID() != "burst:android-img_20150813_161139" {
		t.Fatalf("burst meta = %+v", meta.Group)
	}
	// A new version that is no longer part of a group loses the keys: the same item, plain bytes.
	plain, pb := w.file("plain.jpg", jpegWithExif(nil), "image/jpeg")
	if _, err := w.app.DB().NewQuery("UPDATE items SET meta = {:m} WHERE id = {:id}").Bind(map[string]any{"m": w.fields(item.Id).Meta, "id": plain.Id}).Execute(); err != nil {
		t.Fatal(err)
	}
	item = plain
	w.run(pb)
	read()
	if meta.Group != nil || meta.Motion != nil {
		t.Fatalf("plain photo kept %+v %+v", meta.Group, meta.Motion)
	}
}

func TestReprocessReadsPhotosAndVideosWithoutGroupKeys(t *testing.T) {
	w := newWorld(t)
	for name, c := range map[string]struct{ mime, meta string }{
		"old.jpg":  {"image/jpeg", `{"exif":{"iso":100}}`},
		"new.jpg":  {"image/jpeg", `{"exif":{"iso":100},"gx":1}`},
		"old.mov":  {"video/quicktime", `{"duration":3}`},
		"done.mov": {"video/quicktime", `{"duration":3,"gx":1}`},
	} {
		item, _ := w.file(name, []byte(name), c.mime)
		if _, err := w.app.DB().NewQuery("UPDATE items SET mime = {:m}, meta = {:meta} WHERE id = {:id}").Bind(map[string]any{"m": c.mime, "meta": c.meta, "id": item.Id}).Execute(); err != nil {
			t.Fatal(err)
		}
	}
	m := jobs.New(w.app, 1)
	if err := w.worker.Reprocess(context.Background(), m, jobs.Job{ID: "r", Type: extract.ReprocessJobType, Workspace: w.ws.Id}); err != nil {
		t.Fatal(err)
	}
	if n := w.queued(extract.JobType); n != 2 {
		t.Errorf("%d extract jobs, want 2 (old.jpg and old.mov)", n)
	}
}
