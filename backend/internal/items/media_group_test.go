// @file media_group_test.go
// @description Tests live photos and bursts in the items API: the timeline and the tile fields (hidden members folded away, group count), Make cover, Keep only this, and the motion endpoint (the embedded byte range, Range requests, a token, no motion, members only).
package items_test

import (
	"bytes"
	"context"
	"fmt"
	"net/http"
	"testing"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"

	"drift/internal/blobs"
	"drift/internal/mediagroup"
	"drift/internal/testutil"
)

func (a *api) grouped(name, mime, taken, group string, cover bool) string {
	a.t.Helper()
	id := a.create("", name, "file")
	kind, key, _ := bytes.Cut([]byte(group), []byte(":"))
	meta := fmt.Sprintf(`{"gx":1,"group":{"kind":%q,"key":%q,"cover":%v}}`, kind, key, cover)
	if _, err := a.s.App.DB().NewQuery("UPDATE items SET mime = {:m}, takenAt = {:t}, meta = {:meta} WHERE id = {:id}").
		Bind(dbx.Params{"m": mime, "t": taken, "meta": meta, "id": id}).Execute(); err != nil {
		a.t.Fatal(err)
	}
	if _, err := mediagroup.Sync(a.s.App, id); err != nil {
		a.t.Fatal(err)
	}
	return id
}

func TestTimelineFoldsAwayHiddenMembersAndTilesCarryTheGroup(t *testing.T) {
	a := newMediaAPI(t)
	still := a.grouped("IMG_1.HEIC", "image/heic", "2026-06-01 10:00:00.000Z", "live:U1", false)
	video := a.grouped("IMG_1.MOV", "video/quicktime", "2026-06-01 10:00:00.000Z", "live:U1", false)
	f1 := a.grouped("b1.jpg", "image/jpeg", "2026-06-02 10:00:00.000Z", "burst:B1", false)
	f2 := a.grouped("b2.jpg", "image/jpeg", "2026-06-02 10:00:01.000Z", "burst:B1", false)
	f3 := a.grouped("b3.jpg", "image/jpeg", "2026-06-02 10:00:02.000Z", "burst:B1", false)
	plain := a.create("", "plain.jpg", "file")
	if _, err := a.s.App.DB().NewQuery("UPDATE items SET mime = 'image/jpeg', takenAt = '2026-06-03 10:00:00.000Z' WHERE id = {:id}").Bind(dbx.Params{"id": plain}).Execute(); err != nil {
		t.Fatal(err)
	}
	page := a.get("/api/media?workspace=" + a.ws.Id)
	same(t, a.idsOf(page), []string{plain, f1, still})
	for _, it := range page["items"].([]any) {
		m := it.(map[string]any)
		switch m["id"] {
		case f1:
			if m["mediaGroup"] != "burst:B1" || m["groupCount"].(float64) != 3 {
				t.Errorf("burst tile = %v", m)
			}
		case still:
			if m["mediaGroup"] != "live:U1" || m["groupCount"].(float64) != 2 {
				t.Errorf("live tile = %v", m)
			}
		case plain:
			if m["mediaGroup"] != nil {
				t.Errorf("plain tile has a group: %v", m)
			}
		}
	}
	code, summary := a.call("GET", "/api/media/summary?workspace="+a.ws.Id+"&months=2026-06", a.member, "")
	if code != 200 {
		t.Fatal(code)
	}
	total, _ := summary["total"].(float64)
	if total != 3 {
		t.Errorf("the status line counts %v for a live photo, a burst and a plain photo, want 3: %v", total, summary)
	}

	// Members of a group.
	code, g := a.call("GET", "/api/media/"+f2+"/group", a.member, "")
	if code != 200 || g["kind"] != "burst" || g["cover"] != f1 || len(g["members"].([]any)) != 3 {
		t.Fatalf("group = %d %v", code, g)
	}
	_ = video
	if code, _ := a.call("GET", "/api/media/"+f2+"/group", a.outsider, ""); code != http.StatusForbidden {
		t.Errorf("outsider: %d", code)
	}

	// Make cover.
	if code, _ := a.call("POST", "/api/media/"+f3+"/cover", a.member, ""); code != http.StatusNoContent {
		t.Fatalf("cover: %d", code)
	}
	same(t, a.idsOf(a.get("/api/media?workspace="+a.ws.Id+"&kind=photo")), []string{plain, f3, still})

	// Keep only this: the other frames go to the trash and the kept one is an ordinary photo again.
	code, res := a.call("POST", "/api/media/"+f3+"/keep-only", a.member, "")
	if code != 200 || len(res["trashed"].([]any)) != 2 {
		t.Fatalf("keep only: %d %v", code, res)
	}
	same(t, a.idsOf(a.get("/api/media?workspace="+a.ws.Id+"&kind=photo")), []string{plain, f3, still})
	if code, _ := a.call("POST", "/api/media/"+still+"/keep-only", a.member, ""); code != http.StatusBadRequest {
		t.Errorf("keep only on a live photo: %d", code)
	}
}

func TestMotionEndpointServesTheEmbeddedVideo(t *testing.T) {
	a := newMediaAPI(t)
	video := append([]byte("\x00\x00\x00\x18ftypmp42\x00\x00\x00\x00mp42isom"), bytes.Repeat([]byte("v"), 1000)...)
	still := append(bytes.Repeat([]byte{0xAB}, 700), video...)
	store := blobs.NewStore(a.s.App)
	b, err := store.Ingest(context.Background(), a.ws.Id, bytes.NewReader(still), "image/jpeg")
	if err != nil {
		t.Fatal(err)
	}
	item := a.create("", "motion.jpg", "file")
	db := a.s.App.DB()
	if _, err := db.NewQuery(`INSERT INTO file_versions (id, item, blob, size, created) VALUES ('ver000000000001', {:i}, {:b}, {:s}, '')`).
		Bind(dbx.Params{"i": item, "b": b.ID, "s": b.Size}).Execute(); err != nil {
		t.Fatal(err)
	}
	meta := fmt.Sprintf(`{"motion":{"offset":%d,"length":%d}}`, len(still)-len(video), len(video))
	if _, err := db.NewQuery("UPDATE items SET currentVersion = 'ver000000000001', mime = 'image/jpeg', meta = {:m} WHERE id = {:i}").Bind(dbx.Params{"m": meta, "i": item}).Execute(); err != nil {
		t.Fatal(err)
	}
	url := "/api/media/" + item + "/motion"
	rec := a.s.Do(testutil.Request{Method: "GET", URL: url, Token: a.member})
	if rec.Code != 200 || rec.Header().Get("Content-Type") != "video/mp4" || !bytes.Equal(rec.Body.Bytes(), video) {
		t.Fatalf("motion: %d %s, %d bytes", rec.Code, rec.Header().Get("Content-Type"), rec.Body.Len())
	}
	rec = a.s.Do(testutil.Request{Method: "GET", URL: url, Token: a.member, Headers: map[string]string{"Range": "bytes=10-19"}})
	if rec.Code != http.StatusPartialContent || !bytes.Equal(rec.Body.Bytes(), video[10:20]) {
		t.Errorf("range: %d %q", rec.Code, rec.Body.String())
	}
	if rec := a.s.Do(testutil.Request{Method: "GET", URL: url}); rec.Code != http.StatusUnauthorized {
		t.Errorf("anonymous: %d", rec.Code)
	}
	if code, _ := a.call("GET", url, a.outsider, ""); code != http.StatusForbidden {
		t.Errorf("outsider: %d", code)
	}
	// A blob token works for a <video> element, which cannot send headers.
	token, err := blobs.MintToken(a.s.App, a.memberUser.Id, b.SHA256, testNow().Add(60e9))
	if err != nil {
		t.Fatal(err)
	}
	if rec := a.s.Do(testutil.Request{Method: "GET", URL: url + "?t=" + token}); rec.Code != 200 || !bytes.Equal(rec.Body.Bytes(), video) {
		t.Errorf("token: %d", rec.Code)
	}
	// A photo without motion, and a range that leaves the file.
	plain := a.create("", "plain.jpg", "file")
	if code, _ := a.call("GET", "/api/media/"+plain+"/motion", a.member, ""); code != http.StatusNotFound {
		t.Errorf("no motion: %d", code)
	}
	if _, err := db.NewQuery("UPDATE items SET meta = '{\"motion\":{\"offset\":5,\"length\":99999}}' WHERE id = {:i}").Bind(dbx.Params{"i": item}).Execute(); err != nil {
		t.Fatal(err)
	}
	if code, _ := a.call("GET", url, a.member, ""); code != http.StatusNotFound {
		t.Errorf("range beyond the file: %d", code)
	}
}

func testNow() time.Time { return time.Now() }
