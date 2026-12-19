// @file similar_test.go
// @description Tests the Duplicates view beyond identical bytes over HTTP: same-photo groups (hash distance, aspect ratio, the suggested copy), similar groups (time window, camera), "not duplicates", keeping one (favourites and album places move, the others go to the trash), the tab counts, and members only.
package items_test

import (
	"fmt"
	"net/http"
	"testing"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tests"

	"drift/internal/analyze"
	"drift/internal/blobs"
	"drift/internal/items"
	"drift/internal/photoscope"
	"drift/internal/testutil"
	"drift/internal/workspaces"
)

func newMediaAPI(t *testing.T) *api {
	s := testutil.NewServer(t, func(app *tests.TestApp) {
		workspaces.RegisterHooks(app)
		items.RegisterHooks(app)
		app.OnServe().BindFunc(func(se *core.ServeEvent) error {
			items.RegisterRoutes(se.Router)
			items.RegisterMotionRoute(se.Router, blobs.NewStore(app))
			return se.Next()
		})
	})
	member := testutil.CreateUser(t, s.App, "member@example.com")
	outsider := testutil.CreateUser(t, s.App, "outsider@example.com")
	testutil.CreateWorkspace(t, s.App, outsider, "Elsewhere")
	return &api{t: t, s: s, member: testutil.Token(t, member), outsider: testutil.Token(t, outsider),
		ws: testutil.CreateWorkspace(t, s.App, member, "Team"), memberUser: member}
}

// hashed makes a photo with a hash and its bands, as the analyze job leaves it.
func (a *api) hashed(name, mime string, hash analyze.Hash, w, h int, taken, camera string) string {
	a.t.Helper()
	return a.hashedIn("", name, mime, hash, w, h, taken, camera)
}

func (a *api) hashedIn(parent, name, mime string, hash analyze.Hash, w, h int, taken, camera string) string {
	a.t.Helper()
	id := a.create(parent, name, "file")
	meta := fmt.Sprintf(`{"width":%d,"height":%d,"exif":{"camera":%q}}`, w, h, camera)
	if camera == "" {
		meta = fmt.Sprintf(`{"width":%d,"height":%d}`, w, h)
	}
	db := a.s.App.DB()
	if _, err := db.NewQuery("UPDATE items SET mime = {:m}, takenAt = {:t}, phash = {:p}, meta = {:meta}, size = {:size} WHERE id = {:id}").
		Bind(dbx.Params{"m": mime, "t": taken, "p": int64(hash), "meta": meta, "size": w * h / 10, "id": id}).Execute(); err != nil {
		a.t.Fatal(err)
	}
	for band := 0; band < analyze.Bands; band++ {
		if _, err := db.NewQuery("INSERT INTO media_phash (workspace, band, value, item) VALUES ({:ws}, {:b}, {:v}, {:id})").
			Bind(dbx.Params{"ws": a.ws.Id, "b": band, "v": hash.Band(band), "id": id}).Execute(); err != nil {
			a.t.Fatal(err)
		}
	}
	return id
}

func (a *api) groups(kind string) []any {
	a.t.Helper()
	code, body := a.call("GET", "/api/duplicates?workspace="+a.ws.Id+"&kind="+kind, a.member, "")
	if code != http.StatusOK {
		a.t.Fatalf("%s groups: %d %v", kind, code, body)
	}
	g, _ := body["groups"].([]any)
	return g
}

func memberIDs(g any) map[string]bool {
	out := map[string]bool{}
	for _, it := range g.(map[string]any)["items"].([]any) {
		out[it.(map[string]any)["id"].(string)] = true
	}
	return out
}

const base analyze.Hash = 0x0F0F_1234_ABCD_5678

func TestSamePhotoGroupsRespectDistanceAspectAndSuggestTheOriginal(t *testing.T) {
	a := newMediaAPI(t)
	orig := a.hashed("IMG_1.heic", "image/heic", base, 4032, 3024, "2026-06-01 10:00:00.000Z", "")
	jpg := a.hashed("IMG_1.jpg", "image/jpeg", base^0b1011, 4032, 3024, "2026-06-01 10:00:00.000Z", "")           // 3 bits
	small := a.hashed("small.webp", "image/webp", base^(1<<20|1<<40), 1600, 1200, "2026-06-02 10:00:00.000Z", "") // 2 bits
	edge := a.hashed("edge.jpg", "image/jpeg", base^0b1111, 4032, 3024, "2026-06-03 10:00:00.000Z", "")           // 4 bits: still the same photo
	far := a.hashed("far.jpg", "image/jpeg", base^0b11111, 4032, 3024, "2026-06-04 10:00:00.000Z", "")            // 5 bits from base, 1 from edge
	shot := a.hashed("screenshot.png", "image/png", base, 1179, 2556, "2026-06-05 10:00:00.000Z", "")             // same bits, other aspect
	other := a.hashed("other.jpg", "image/jpeg", ^base, 4032, 3024, "2026-06-06 10:00:00.000Z", "")               // unrelated
	_ = other

	g := a.groups("same")
	if len(g) != 1 {
		t.Fatalf("%d groups, want 1: %v", len(g), g)
	}
	got := memberIDs(g[0])
	// far joins through edge (1 bit away); the screenshot does not (aspect), nor does the unrelated photo.
	for _, id := range []string{orig, jpg, small, edge, far} {
		if !got[id] {
			t.Errorf("%s is missing from the group %v", id, got)
		}
	}
	if got[shot] || got[other] || len(got) != 5 {
		t.Errorf("group = %v; the screenshot and the unrelated photo must not be in it", got)
	}
	grp := g[0].(map[string]any)
	if grp["suggested"] != orig {
		t.Errorf("suggested = %v, want the HEIC original %s", grp["suggested"], orig)
	}
	if grp["bytes"].(float64) <= 0 {
		t.Errorf("bytes = %v", grp["bytes"])
	}
	if code, _ := a.call("GET", "/api/duplicates?workspace="+a.ws.Id+"&kind=same", a.outsider, ""); code != http.StatusForbidden {
		t.Errorf("outsider: %d", code)
	}
	if code, _ := a.call("GET", "/api/duplicates?workspace="+a.ws.Id+"&kind=nope", a.member, ""); code != http.StatusBadRequest {
		t.Errorf("bad kind: %d", code)
	}
}

func TestNotDuplicatesRemovesThePairs(t *testing.T) {
	a := newMediaAPI(t)
	x := a.hashed("x.jpg", "image/jpeg", base, 100, 100, "2026-06-01 10:00:00.000Z", "")
	y := a.hashed("y.jpg", "image/jpeg", base^1, 100, 100, "2026-06-01 10:00:01.000Z", "")
	if len(a.groups("same")) != 1 {
		t.Fatal("no group to dismiss")
	}
	body := fmt.Sprintf(`{"workspace":%q,"items":[%q,%q]}`, a.ws.Id, x, y)
	if code, resp := a.call("POST", "/api/duplicates/dismiss", a.member, body); code != 200 || resp["dismissed"].(float64) != 1 {
		t.Fatalf("dismiss: %d %v", code, resp)
	}
	if n := len(a.groups("same")) + len(a.groups("similar")); n != 0 {
		t.Errorf("%d groups after Not duplicates", n)
	}
	if code, _ := a.call("POST", "/api/duplicates/dismiss", a.outsider, body); code != http.StatusForbidden {
		t.Errorf("outsider: %d", code)
	}
}

func TestSimilarGroupsNeedTimeAndCamera(t *testing.T) {
	a := newMediaAPI(t)
	s1 := a.hashed("s1.jpg", "image/jpeg", base, 4032, 3024, "2026-06-01 10:00:00.000Z", "iPhone 16 Pro")
	s2 := a.hashed("s2.jpg", "image/jpeg", base^0xFF, 4032, 3024, "2026-06-01 10:00:30.000Z", "iPhone 16 Pro")  // 8 bits, 30 s
	s3 := a.hashed("s3.jpg", "image/jpeg", base^0x3FF, 4032, 3024, "2026-06-01 10:01:20.000Z", "iPhone 16 Pro") // 10 bits from s1, 50 s after s2
	late := a.hashed("late.jpg", "image/jpeg", base^1, 4032, 3024, "2026-06-01 10:30:00.000Z", "iPhone 16 Pro") // close in bits, far in time
	cam := a.hashed("cam.jpg", "image/jpeg", base^3, 4032, 3024, "2026-06-01 10:00:10.000Z", "Pixel 9")         // other camera
	_, _ = late, cam
	g := a.groups("similar")
	if len(g) != 1 {
		t.Fatalf("%d similar groups, want 1: %v", len(g), g)
	}
	got := memberIDs(g[0])
	if len(got) != 3 || !got[s1] || !got[s2] || !got[s3] {
		t.Errorf("group = %v, want s1, s2 and s3 (s3 joins through s2)", got)
	}
}

func TestKeepMovesFavoritesAndAlbumPlacesThenTrashesTheOthers(t *testing.T) {
	a := newMediaAPI(t)
	keep := a.hashed("keep.heic", "image/heic", base, 4032, 3024, "2026-06-01 10:00:00.000Z", "")
	copyOne := a.hashed("copy.jpg", "image/jpeg", base^1, 4032, 3024, "2026-06-01 10:00:00.000Z", "")
	copyTwo := a.hashed("copy2.jpg", "image/jpeg", base^2, 4032, 3024, "2026-06-01 10:00:00.000Z", "")
	albumA := a.create("", "A.dalbum", "album")
	albumB := a.create("", "B.dalbum", "album")
	db := a.s.App.DB()
	add := func(album, item string) {
		if _, err := db.NewQuery("INSERT INTO album_items (id, created, workspace, album, item, `order`, addedBy) VALUES ({:id}, '', {:ws}, {:a}, {:i}, 1, {:u})").
			Bind(dbx.Params{"id": core.GenerateDefaultRandomId(), "ws": a.ws.Id, "a": album, "i": item, "u": a.memberUser.Id}).Execute(); err != nil {
			t.Fatal(err)
		}
	}
	add(albumA, keep)
	add(albumA, copyOne) // both are in A: the kept photo's own place stays
	add(albumB, copyTwo) // only the copy is in B: B must not lose the photo
	if code, _ := a.call("POST", "/api/items/"+copyOne+"/state", a.member, `{"starred":true}`); code != 200 {
		t.Fatal(code)
	}
	body := fmt.Sprintf(`{"item":%q,"others":[%q,%q]}`, keep, copyOne, copyTwo)
	// The copies were uploaded by someone else: the trash must name the person who kept the other one.
	if _, err := db.NewQuery("UPDATE items SET updatedBy = 'uploader0000000' WHERE id IN ({:a}, {:b})").Bind(dbx.Params{"a": copyOne, "b": copyTwo}).Execute(); err != nil {
		t.Fatal(err)
	}
	code, resp := a.call("POST", "/api/duplicates/keep", a.member, body)
	if code != 200 || len(resp["trashed"].([]any)) != 2 {
		t.Fatalf("keep: %d %v", code, resp)
	}
	var deleter string
	if err := db.NewQuery("SELECT updatedBy FROM items WHERE id = {:i}").Bind(dbx.Params{"i": copyOne}).Row(&deleter); err != nil || deleter != a.memberUser.Id {
		t.Errorf("trashed copy is deleted by %q (%v), want %q", deleter, err, a.memberUser.Id)
	}
	var albums []string
	if err := db.NewQuery("SELECT album FROM album_items WHERE item = {:i} ORDER BY album").Bind(dbx.Params{"i": keep}).Column(&albums); err != nil || len(albums) != 2 {
		t.Errorf("the kept photo is in %v (%v), want both albums", albums, err)
	}
	var left int
	if err := db.NewQuery("SELECT COUNT(*) FROM album_items WHERE item IN ({:a}, {:b})").Bind(dbx.Params{"a": copyOne, "b": copyTwo}).Row(&left); err != nil || left != 0 {
		t.Errorf("%d album rows still point at trashed copies", left)
	}
	var starred int
	if err := db.NewQuery("SELECT COUNT(*) FROM user_item_state WHERE item = {:i} AND starred = 1").Bind(dbx.Params{"i": keep}).Row(&starred); err != nil || starred != 1 {
		t.Errorf("favourite did not move: %d (%v)", starred, err)
	}
	for _, id := range []string{copyOne, copyTwo} {
		var deleted string
		if err := db.NewQuery("SELECT deleted FROM items WHERE id = {:i}").Bind(dbx.Params{"i": id}).Row(&deleted); err != nil || deleted == "" {
			t.Errorf("%s was not trashed", id)
		}
	}
	if n := len(a.groups("same")); n != 0 {
		t.Errorf("%d groups after keeping", n)
	}
	// Members of other workspaces cannot be passed in.
	if code, _ := a.call("POST", "/api/duplicates/keep", a.member, fmt.Sprintf(`{"item":%q,"others":["nonexistent0000"]}`, keep)); code != 200 {
		t.Errorf("unknown ids are skipped, got %d", code)
	}
}

func TestDuplicateSummaryCountsEachTab(t *testing.T) {
	a := newMediaAPI(t)
	a.hashed("a.heic", "image/heic", base, 4000, 3000, "2026-06-01 10:00:00.000Z", "")
	a.hashed("a.jpg", "image/jpeg", base^1, 4000, 3000, "2026-06-01 10:00:00.000Z", "")
	code, body := a.call("GET", "/api/duplicates/summary?workspace="+a.ws.Id, a.member, "")
	if code != 200 {
		t.Fatalf("%d %v", code, body)
	}
	same := body["same"].(map[string]any)
	if same["groups"].(float64) != 1 || same["bytes"].(float64) <= 0 || body["similar"].(map[string]any)["groups"].(float64) != 1 || body["identical"].(map[string]any)["groups"].(float64) != 0 {
		t.Errorf("summary = %v", body)
	}
}

func TestVideosOnlyMatchVideosAndSameVideosHaveTheSameLength(t *testing.T) {
	a := newMediaAPI(t)
	duration := func(id string, seconds float64) {
		t.Helper()
		if _, err := a.s.App.DB().NewQuery("UPDATE items SET meta = json_set(meta, '$.duration', {:d}) WHERE id = {:id}").Bind(dbx.Params{"d": seconds, "id": id}).Execute(); err != nil {
			t.Fatal(err)
		}
	}
	photo := a.hashed("a.jpg", "image/jpeg", base, 1920, 1080, "2026-06-01 10:00:00.000Z", "")
	v1 := a.hashed("a.mp4", "video/mp4", base^1, 1920, 1080, "2026-06-01 10:00:00.000Z", "")
	v2 := a.hashed("a.mov", "video/quicktime", base^2, 1920, 1080, "2026-06-01 10:00:00.000Z", "")
	long := a.hashed("long.mp4", "video/mp4", base^3, 1920, 1080, "2026-06-01 10:00:00.000Z", "")
	duration(v1, 12.0)
	duration(v2, 12.4)
	duration(long, 30.0)

	g := a.groups("same")
	if len(g) != 1 {
		t.Fatalf("%d same groups, want 1 (the two videos): %v", len(g), g)
	}
	got := memberIDs(g[0])
	if !got[v1] || !got[v2] || got[photo] || got[long] || len(got) != 2 {
		t.Errorf("same group = %v: want only the two 12 s videos (photo %s, long %s)", got, photo, long)
	}
	for _, grp := range a.groups("similar") {
		m := memberIDs(grp)
		if m[photo] && (m[v1] || m[v2] || m[long]) {
			t.Errorf("a photo was grouped with a video: %v", m)
		}
	}
}

func TestDuplicateCountIsCachedAndNeverCountsOnTheRequest(t *testing.T) {
	a := newMediaAPI(t)
	a.hashed("a.heic", "image/heic", base, 4000, 3000, "2026-06-01 10:00:00.000Z", "")
	a.hashed("a.jpg", "image/jpeg", base^1, 4000, 3000, "2026-06-01 10:00:00.000Z", "")
	items.ExpireDuplicateCount(a.ws.Id)
	items.ResetDuplicateCountsForTest()
	done := make(chan struct{}, 4)
	defer items.SetCountDoneForTest(func() { done <- struct{}{} })()
	get := func() map[string]any {
		t.Helper()
		code, body := a.call("GET", "/api/duplicates/count?workspace="+a.ws.Id, a.member, "")
		if code != 200 {
			t.Fatalf("%d %v", code, body)
		}
		return body
	}
	if first := get(); first["groups"] != nil {
		t.Fatalf("the first request must answer at once without a figure: %v", first)
	}
	<-done
	if second := get(); second["groups"] != float64(2) { // same photo + similar
		t.Fatalf("count = %v, want 2", second)
	}
	get()
	select {
	case <-done:
		t.Error("a figure inside its TTL was counted again")
	case <-time.After(100 * time.Millisecond):
	}
	if code, _ := a.call("GET", "/api/duplicates/count?workspace="+a.ws.Id, a.outsider, ""); code == 200 {
		t.Error("an outsider read the count")
	}
}

// Scans and documents outside the Photos folders look alike to a perceptual hash (near-white pages), and the view offers
// to trash the "extra" copies: only photos in the Photos folders are grouped, as on the timeline.
func TestSamePhotoGroupsOnlyHoldPhotosFromThePhotosFolders(t *testing.T) {
	testutil.UseRealPhotoScope(t)
	a := newMediaAPI(t)
	photos := a.create("", "Photos", "folder")
	household := a.create("", "Household", "folder")
	if _, err := photoscope.Sync(a.s.App, a.ws.Id); err != nil {
		t.Fatal(err)
	}
	one := a.hashedIn(photos, "one.jpg", "image/jpeg", base, 4032, 3024, "2026-06-01 10:00:00.000Z", "")
	two := a.hashedIn(photos, "two.jpg", "image/jpeg", base^1, 4032, 3024, "2026-06-02 10:00:00.000Z", "")
	scan := a.hashedIn(household, "Passport.jpg", "image/jpeg", base, 4032, 3024, "2026-06-03 10:00:00.000Z", "")

	g := a.groups("same")
	if len(g) != 1 {
		t.Fatalf("%d groups, want 1: %v", len(g), g)
	}
	got := memberIDs(g[0])
	if !got[one] || !got[two] || got[scan] || len(got) != 2 {
		t.Errorf("group = %v, want the two photos and not the scan %s", got, scan)
	}
}
