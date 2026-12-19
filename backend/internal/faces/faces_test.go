// @file faces_test.go
// @description Tests People against a temporary app with a stub analyzer (no Compass needed): the owner-only switch and the member notice, the scan job and its gate, online assignment, the nightly grouping into suggested people, naming, review answers, merge, hide, remove, hand-drawn boxes, the face crop and its token, the person filter of the timeline, purge with the photo, and turning People off.
// Used by: go test.
package faces_test

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"image"
	"math"
	"net/http"
	"strings"
	"testing"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tests"
	"github.com/gen2brain/webp"

	"drift/internal/blobs"
	"drift/internal/faces"
	"drift/internal/items"
	"drift/internal/jobs"
	"drift/internal/testutil"
)

// stub is the faces registered per grey level of a test photo.
type stub map[uint8][]faces.Found

// greyAnalyzer reads a test photo's grey level (as WebP decodes it) and answers with the faces registered for it.
type greyAnalyzer struct {
	faces  stub
	levels map[int]uint8 // decoded level -> the level the photo was made with
	// errs fails the photos of a level; calls counts the calls per level.
	errs  map[uint8]error
	calls map[uint8]int
}

func (g *greyAnalyzer) Analyze(_ context.Context, raw []byte) (faces.Analysis, error) {
	img, err := webp.Decode(bytes.NewReader(raw))
	if err != nil {
		return faces.Analysis{}, err
	}
	r, _, _, _ := img.At(img.Bounds().Dx()/2, img.Bounds().Dy()/2).RGBA()
	level := g.levels[int(r>>8)]
	g.calls[level]++
	if err := g.errs[level]; err != nil {
		return faces.Analysis{}, err
	}
	return faces.Analysis{Faces: g.faces[level]}, nil
}

// direction is a unit embedding near axis a, tilted toward axis b by t (0 = exactly a).
func direction(a, b int, t float64) faces.Embedding {
	var e faces.Embedding
	e[a] = float32(math.Cos(t))
	e[b] = float32(math.Sin(t))
	return e
}

func face(e faces.Embedding, x float64) faces.Found {
	return faces.Found{X: x, Y: 0.2, W: 0.2, H: 0.25, Score: 0.95, Quality: 0.9, Embedding: e}
}

type world struct {
	t       *testing.T
	s       *testutil.Server
	svc     *faces.Service
	ws      *core.Record
	owner   string
	member  string
	stub    stub
	grey    *greyAnalyzer
	now     time.Time
	photoNo int
}

func newWorld(t *testing.T) *world {
	w := &world{t: t, stub: stub{}, now: time.Date(2026, 11, 10, 14, 0, 0, 0, time.Local)}
	w.grey = &greyAnalyzer{faces: w.stub, levels: map[int]uint8{}, errs: map[uint8]error{}, calls: map[uint8]int{}}
	w.s = testutil.NewServer(t, func(app *tests.TestApp) {
		m := jobs.New(app, 1)
		w.svc = faces.New(app, blobs.NewStore(app), m)
		w.svc.Analyzer = w.grey
		w.svc.Now = func() time.Time { return w.now }
		w.svc.RegisterJobs(m)
		app.OnServe().BindFunc(func(se *core.ServeEvent) error {
			w.svc.RegisterRoutes(se.Router)
			return se.Next()
		})
	})
	app := w.s.App
	o := testutil.CreateUser(t, app, "owner@example.com")
	mem := testutil.CreateUser(t, app, "member@example.com")
	w.ws = testutil.CreateWorkspace(t, app, o, "Home")
	testutil.AddMember(t, app, w.ws, o, "owner")
	testutil.AddMember(t, app, w.ws, mem, "member")
	w.owner, w.member = testutil.Token(t, o), testutil.Token(t, mem)
	return w
}

func (w *world) call(method, path, token, body string) (int, map[string]any) {
	w.t.Helper()
	sep := "?"
	if strings.Contains(path, "?") {
		sep = "&"
	}
	rec := w.s.Do(testutil.Request{Method: method, URL: path + sep + "workspace=" + w.ws.Id, Token: token, Body: body})
	var out map[string]any
	_ = json.Unmarshal(rec.Body.Bytes(), &out)
	return rec.Code, out
}

func (w *world) ok(method, path, token, body string) map[string]any {
	w.t.Helper()
	code, out := w.call(method, path, token, body)
	if code >= 300 {
		w.t.Fatalf("%s %s: %d %v", method, path, code, out)
	}
	return out
}

// photo creates a photo whose m variant is a solid grey of level r (the stub's key).
func (w *world) photo(r uint8) string {
	w.t.Helper()
	app := w.s.App
	w.photoNo++
	it := testutil.CreateItem(w.t, app, w.ws, "", fmt.Sprintf("p%d.jpg", w.photoNo), "file")
	img := image.NewRGBA(image.Rect(0, 0, 64, 48))
	for i := 0; i < len(img.Pix); i += 4 {
		img.Pix[i], img.Pix[i+1], img.Pix[i+2], img.Pix[i+3] = r, r, r, 255
	}
	var buf bytes.Buffer
	if err := webp.Encode(&buf, img, webp.Options{Lossless: true}); err != nil {
		w.t.Fatal(err)
	}
	decoded, err := webp.Decode(bytes.NewReader(buf.Bytes()))
	if err != nil {
		w.t.Fatal(err)
	}
	level, _, _, _ := decoded.At(32, 24).RGBA()
	w.grey.levels[int(level>>8)] = r
	sha := fmt.Sprintf("%064x", w.photoNo)
	fs, err := app.NewFilesystem()
	if err != nil {
		w.t.Fatal(err)
	}
	defer fs.Close()
	if err := fs.Upload(buf.Bytes(), blobs.VariantKey(sha, "m")); err != nil {
		w.t.Fatal(err)
	}
	taken := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC).Add(time.Duration(w.photoNo) * time.Hour).Format("2006-01-02 15:04:05.000Z")
	if _, err := app.DB().NewQuery(`UPDATE items SET mime = 'image/jpeg', currentVersion = {:v}, thumbs = {:t}, takenAt = {:at} WHERE id = {:id}`).
		Bind(dbx.Params{"v": "v" + sha[:8], "t": `{"m":"` + sha + `"}`, "at": taken, "id": it.Id}).Execute(); err != nil {
		w.t.Fatal(err)
	}
	return it.Id
}

func (w *world) scanAll() {
	w.t.Helper()
	if err := w.svc.ScanWorkspace(context.Background(), w.ws.Id); err != nil {
		w.t.Fatal(err)
	}
}

func (w *world) count(q string) int {
	w.t.Helper()
	var n int
	if err := w.s.App.DB().NewQuery(q).Bind(dbx.Params{"ws": w.ws.Id}).Row(&n); err != nil {
		w.t.Fatal(err)
	}
	return n
}

func (w *world) enable() {
	w.t.Helper()
	w.ok("PATCH", "/api/people/settings", w.owner, `{"enabled":true,"nightOnly":false}`)
}

func TestSettingsAreOwnerOnlyWithANoticeForMembers(t *testing.T) {
	w := newWorld(t)
	if code, _ := w.call("GET", "/api/people", w.member, ""); code != http.StatusConflict {
		t.Fatalf("people while off: %d", code)
	}
	got := w.ok("GET", "/api/people/settings", w.member, "")
	if got["enabled"] != false || got["canManage"] != false || got["nightOnly"] != false || got["notice"] != false {
		t.Fatalf("member settings while off: %v", got)
	}
	if code, _ := w.call("PATCH", "/api/people/settings", w.member, `{"enabled":true}`); code != http.StatusForbidden {
		t.Fatalf("member turned People on: %d", code)
	}
	got = w.ok("PATCH", "/api/people/settings", w.owner, `{"enabled":true}`)
	if got["enabled"] != true || got["canManage"] != true || got["nightOnly"] != false || got["notice"] != false {
		t.Fatalf("owner after turning on: %v", got)
	}
	if n := w.count(`SELECT COUNT(*) FROM jobs WHERE type = 'faces' AND target = {:ws} AND state = 'pending'`); n != 1 {
		t.Fatalf("%d scan jobs queued", n)
	}
	if got := w.ok("GET", "/api/people/settings", w.member, ""); got["notice"] != true {
		t.Fatalf("member notice: %v", got)
	}
	if code, _ := w.call("POST", "/api/people/notice", w.member, ""); code != http.StatusNoContent {
		t.Fatalf("dismiss: %d", code)
	}
	if got := w.ok("GET", "/api/people/settings", w.member, ""); got["notice"] != false {
		t.Fatalf("notice after dismissing: %v", got)
	}
}

func TestNightGateDefersTheScan(t *testing.T) {
	w := newWorld(t)
	w.stub[10] = []faces.Found{face(direction(0, 1, 0), 0.1)}
	w.ok("PATCH", "/api/people/settings", w.owner, `{"enabled":true,"nightOnly":true}`)
	id := w.photo(10)
	if _, err := w.s.App.DB().NewQuery(`DELETE FROM jobs`).Execute(); err != nil { // the scan queued by turning it on
		t.Fatal(err)
	}
	if err := w.svc.Step(context.Background(), w.ws.Id, id); err != nil {
		t.Fatal(err)
	}
	if n := w.count(`SELECT COUNT(*) FROM faces WHERE workspace = {:ws}`); n != 0 {
		t.Fatalf("scanned at 14:00 with Only at night: %d faces", n)
	}
	var runAfter string
	_ = w.s.App.DB().NewQuery(`SELECT runAfter FROM jobs WHERE type = 'faces' AND state = 'pending' ORDER BY runAfter DESC LIMIT 1`).Row(&runAfter)
	if want := time.Date(2026, 11, 11, 1, 0, 0, 0, time.Local).UTC().Format("2006-01-02 15:04"); !strings.HasPrefix(runAfter, want) {
		t.Fatalf("scan queued for %s, want %s", runAfter, want)
	}
	w.now = time.Date(2026, 11, 11, 2, 0, 0, 0, time.Local)
	if err := w.svc.Step(context.Background(), w.ws.Id, id); err != nil {
		t.Fatal(err)
	}
	if n := w.count(`SELECT COUNT(*) FROM faces WHERE workspace = {:ws}`); n != 1 {
		t.Fatalf("%d faces at 02:00", n)
	}
	w.ok("PATCH", "/api/people/settings", w.owner, `{"paused":true}`)
	w.stub[30] = []faces.Found{face(direction(0, 1, 0), 0.1)}
	if err := w.svc.Step(context.Background(), w.ws.Id, w.photo(30)); err != nil {
		t.Fatal(err)
	}
	if n := w.count(`SELECT COUNT(*) FROM faces WHERE workspace = {:ws}`); n != 1 {
		t.Fatalf("scanned while paused: %d faces", n)
	}
}

func TestScanGroupNameReviewAndTimeline(t *testing.T) {
	w := newWorld(t)
	w.enable()
	// Four photos of A (slightly different), one of B, one of A and B together.
	for i := 0; i < 4; i++ {
		w.stub[uint8(50+10*i)] = []faces.Found{face(direction(0, 1, 0.1*float64(i)), 0.3)}
	}
	w.stub[100] = []faces.Found{face(direction(5, 6, 0), 0.3)}
	w.stub[110] = []faces.Found{face(direction(0, 1, 0.05), 0.1), face(direction(5, 6, 0.05), 0.6)}
	var photos []string
	for _, r := range []uint8{50, 60, 70, 80, 100, 110} {
		photos = append(photos, w.photo(r))
	}
	w.scanAll()
	w.scanAll() // nothing left to do
	if n := w.count(`SELECT COUNT(*) FROM face_scans WHERE workspace = {:ws}`); n != 6 {
		t.Fatalf("%d photos scanned", n)
	}
	if n := w.count(`SELECT COUNT(*) FROM faces WHERE workspace = {:ws}`); n != 7 {
		t.Fatalf("%d faces", n)
	}
	if err := w.svc.Cluster(context.Background(), w.ws.Id); err != nil {
		t.Fatal(err)
	}
	list := w.ok("GET", "/api/people", w.member, "")
	sugg := list["suggested"].([]any)
	if len(sugg) != 1 || len(list["people"].([]any)) != 0 {
		t.Fatalf("after grouping: %v", list)
	}
	a := sugg[0].(map[string]any)
	if a["faceCount"].(float64) != 5 || !strings.Contains(a["cover"].(string), "/thumb?") {
		t.Fatalf("suggested group: %v", a)
	}
	aid := a["id"].(string)
	if err := w.svc.Cluster(context.Background(), w.ws.Id); err != nil { // stable: the same group, not a new one
		t.Fatal(err)
	}
	if again := w.ok("GET", "/api/people", w.member, "")["suggested"].([]any); len(again) != 1 || again[0].(map[string]any)["id"] != aid {
		t.Fatalf("second grouping changed the group: %v", again)
	}
	named := w.ok("PATCH", "/api/people/"+aid, w.member, `{"name":"  Ana "}`)
	if named["name"] != "Ana" {
		t.Fatalf("rename: %v", named)
	}
	// A new photo of A is assigned on its own; one that is only close goes to review.
	w.stub[120] = []faces.Found{face(direction(0, 1, 0.15), 0.4)}
	w.stub[130] = []faces.Found{face(direction(0, 1, 1.25), 0.4)} // about 0.44 to the centre: a question, not an assignment
	auto, close := w.photo(120), w.photo(130)
	for _, id := range []string{auto, close} {
		if err := w.svc.Step(context.Background(), w.ws.Id, id); err != nil {
			t.Fatal(err)
		}
	}
	if p := w.ok("GET", "/api/people/"+aid, w.member, "")["person"].(map[string]any); p["faceCount"].(float64) != 6 {
		t.Fatalf("after the new photo: %v", p)
	}
	rev := w.ok("GET", "/api/people/review", w.member, "")
	if rev["total"].(float64) != 1 {
		t.Fatalf("review: %v", rev)
	}
	q := rev["items"].([]any)[0].(map[string]any)
	if q["person"].(map[string]any)["name"] != "Ana" || len(q["refs"].([]any)) == 0 || q["item"].(map[string]any)["id"] != close {
		t.Fatalf("review item: %v", q)
	}
	fid := q["face"].(map[string]any)["id"].(string)
	w.ok("PATCH", "/api/faces/"+fid, w.member, `{"reject":"`+aid+`"}`)
	if n := w.ok("GET", "/api/people/review", w.member, "")["total"].(float64); n != 0 {
		t.Fatalf("review after No: %v", n)
	}
	w.ok("PATCH", "/api/faces/"+fid, w.member, `{"person":"`+aid+`"}`) // changed my mind: yes
	page, err := items.ListMediaQuery(w.s.App, items.MediaQuery{Workspace: w.ws.Id, Person: aid})
	if err != nil {
		t.Fatal(err)
	}
	if len(page.Items) != 7 {
		t.Fatalf("Ana's timeline has %d photos, want 7", len(page.Items))
	}
	// Name B through a face of the photo with both; "Often with" sees them together.
	fs := w.ok("GET", "/api/faces?item="+photos[5], w.member, "")["faces"].([]any)
	if len(fs) != 2 {
		t.Fatalf("faces of the group photo: %v", fs)
	}
	var bFace string
	for _, f := range fs {
		if f.(map[string]any)["person"] != aid {
			bFace = f.(map[string]any)["id"].(string)
		}
	}
	got := w.ok("PATCH", "/api/faces/"+bFace, w.member, `{"name":"Ben"}`)
	if got["personName"] != "Ben" || got["assignedBy"] != "user" {
		t.Fatalf("named face: %v", got)
	}
	often := w.ok("GET", "/api/people/"+aid, w.member, "")["oftenWith"].([]any)
	if len(often) != 1 || often[0].(map[string]any)["name"] != "Ben" || often[0].(map[string]any)["count"].(float64) != 1 {
		t.Fatalf("often with: %v", often)
	}
	if code, out := w.call("PATCH", "/api/people/"+aid, w.member, `{"name":"ben"}`); code != http.StatusConflict || out["data"].(map[string]any)["conflict"] == "" {
		t.Fatalf("duplicate name: %d %v", code, out)
	}
}

func TestMergeHideRemoveAndHandDrawnFaces(t *testing.T) {
	w := newWorld(t)
	w.enable()
	p1, p2 := w.photo(50), w.photo(51)
	ana := w.ok("POST", "/api/faces", w.member, `{"item":"`+p1+`","box":{"x":0.1,"y":0.1,"w":0.2,"h":0.2},"name":"Ana"}`)
	if ana["manual"] != true || ana["personName"] != "Ana" {
		t.Fatalf("tag someone: %v", ana)
	}
	other := w.ok("POST", "/api/faces", w.member, `{"item":"`+p2+`","box":{"x":0.5,"y":0.1,"w":0.2,"h":0.2},"name":"Anna"}`)
	if code, _ := w.call("POST", "/api/faces", w.member, `{"item":"`+p2+`","box":{"x":0.9,"y":0.1,"w":0.5,"h":0.2}}`); code != http.StatusBadRequest {
		t.Fatalf("box outside the photo: %d", code)
	}
	merged := w.ok("POST", "/api/people/merge", w.member, `{"into":"`+ana["person"].(string)+`","from":["`+other["person"].(string)+`"]}`)
	if merged["name"] != "Ana" || merged["faceCount"].(float64) != 2 {
		t.Fatalf("merge: %v", merged)
	}
	if n := w.count(`SELECT COUNT(*) FROM people WHERE workspace = {:ws}`); n != 1 {
		t.Fatalf("%d people after merge", n)
	}
	id := merged["id"].(string)
	if code, _ := w.call("POST", "/api/people/hide", w.member, `{"ids":["`+id+`"]}`); code != http.StatusNoContent {
		t.Fatalf("hide: %d", code)
	}
	list := w.ok("GET", "/api/people?hidden=1", w.member, "")
	if len(list["people"].([]any)) != 0 || list["hiddenCount"].(float64) != 1 || len(list["hidden"].([]any)) != 1 {
		t.Fatalf("hidden: %v", list)
	}
	if code, _ := w.call("DELETE", "/api/faces/"+other["id"].(string), w.member, ""); code != http.StatusNoContent {
		t.Fatalf("delete a hand-drawn box: %d", code)
	}
	if p := w.ok("GET", "/api/people/"+id, w.member, "")["person"].(map[string]any); p["faceCount"].(float64) != 1 {
		t.Fatalf("count after deleting a box: %v", p)
	}
	if code, _ := w.call("DELETE", "/api/people/"+id, w.member, ""); code != http.StatusNoContent {
		t.Fatalf("remove: %d", code)
	}
	if f := w.ok("GET", "/api/faces?item="+p1, w.member, "")["faces"].([]any); len(f) != 1 || f[0].(map[string]any)["person"] != "" {
		t.Fatalf("faces after removing the person: %v", f)
	}
}

func TestFaceThumbNeedsAValidToken(t *testing.T) {
	w := newWorld(t)
	w.enable()
	f := w.ok("POST", "/api/faces", w.member, `{"item":"`+w.photo(60)+`","box":{"x":0.2,"y":0.2,"w":0.3,"h":0.3},"name":"Ana"}`)
	thumb := f["thumb"].(string)
	rec := w.s.Do(testutil.Request{Method: "GET", URL: thumb})
	if rec.Code != http.StatusOK || rec.Header().Get("Content-Type") != "image/jpeg" || !strings.Contains(rec.Header().Get("Cache-Control"), "immutable") {
		t.Fatalf("thumb: %d %v", rec.Code, rec.Header())
	}
	if _, _, err := image.Decode(bytes.NewReader(rec.Body.Bytes())); err != nil {
		t.Fatalf("thumb is not an image: %v", err)
	}
	forged := strings.Replace(thumb, "/faces/"+f["id"].(string)+"/", "/faces/other0000000001/", 1)
	if rec := w.s.Do(testutil.Request{Method: "GET", URL: forged}); rec.Code != http.StatusUnauthorized {
		t.Fatalf("token of another face: %d", rec.Code)
	}
	if rec := w.s.Do(testutil.Request{Method: "GET", URL: "/api/faces/" + f["id"].(string) + "/thumb?workspace=" + w.ws.Id}); rec.Code != http.StatusUnauthorized {
		t.Fatalf("no token: %d", rec.Code)
	}
}

func TestPurgeWithThePhotoAndTurningOff(t *testing.T) {
	w := newWorld(t)
	w.enable()
	w.stub[150] = []faces.Found{face(direction(2, 3, 0), 0.3)}
	w.stub[160] = []faces.Found{face(direction(2, 3, 0.05), 0.3)}
	p1, p2 := w.photo(150), w.photo(160)
	w.scanAll()
	fs := w.ok("GET", "/api/faces?item="+p1, w.member, "")["faces"].([]any)
	ana := w.ok("PATCH", "/api/faces/"+fs[0].(map[string]any)["id"].(string), w.member, `{"name":"Ana"}`)["person"].(string)
	fs2 := w.ok("GET", "/api/faces?item="+p2, w.member, "")["faces"].([]any)
	w.ok("PATCH", "/api/faces/"+fs2[0].(map[string]any)["id"].(string), w.member, `{"person":"`+ana+`"}`)
	// Trash keeps the faces; the purge removes them and counts the person down by delta.
	if _, err := w.s.App.DB().NewQuery(`UPDATE items SET deleted = '2026-01-01 00:00:00.000Z', deletedRoot = id WHERE id = {:id}`).Bind(dbx.Params{"id": p1}).Execute(); err != nil {
		t.Fatal(err)
	}
	if n := w.count(`SELECT COUNT(*) FROM faces WHERE workspace = {:ws}`); n != 2 {
		t.Fatalf("trash removed faces: %d left", n)
	}
	if _, err := items.PurgeExpired(w.s.App, "2026-02-01 00:00:00.000Z"); err != nil {
		t.Fatal(err)
	}
	if n := w.count(`SELECT COUNT(*) FROM faces WHERE workspace = {:ws}`); n != 1 {
		t.Fatalf("%d faces after the purge", n)
	}
	if n := w.count(`SELECT faceCount FROM people WHERE workspace = {:ws}`); n != 1 {
		t.Fatalf("faceCount %d after the purge", n)
	}
	if n := w.count(`SELECT COUNT(*) FROM face_scans WHERE workspace = {:ws}`); n != 1 {
		t.Fatalf("%d scan marks after the purge", n)
	}
	// Turning off deletes everything (the job runs the purge).
	if got := w.ok("PATCH", "/api/people/settings", w.owner, `{"enabled":false}`); got["purging"] != true {
		t.Fatalf("turning off: %v", got)
	}
	if code, _ := w.call("GET", "/api/people", w.member, ""); code != http.StatusConflict {
		t.Fatalf("people while purging: %d", code)
	}
	if err := faces.Purge(w.s.App, w.ws.Id); err != nil {
		t.Fatal(err)
	}
	for _, table := range []string{"faces", "people", "face_scans", "face_notices"} {
		if n := w.count(`SELECT COUNT(*) FROM ` + table + ` WHERE workspace = {:ws}`); n != 0 {
			t.Fatalf("%d rows left in %s", n, table)
		}
	}
	if got := w.ok("GET", "/api/people/settings", w.owner, ""); got["enabled"] != false || got["purging"] != false {
		t.Fatalf("after the purge: %v", got)
	}
}

// The catch-up must not sit behind a scan queued for the night: turning Only at night off, or Compass coming back,
// moves a waiting scan to now, and "Analyse now" runs it despite the night option. One run handles every photo.
func TestWaitingScanIsMovedUpAndAnalyseNowRunsAll(t *testing.T) {
	w := newWorld(t)
	for i := 0; i < 5; i++ {
		w.stub[uint8(20+10*i)] = []faces.Found{face(direction(0, 1, 0.1*float64(i)), 0.3)}
		w.photo(uint8(20 + 10*i))
	}
	w.ok("PATCH", "/api/people/settings", w.owner, `{"enabled":true,"nightOnly":true}`)
	// The scan queued by turning People on waits for 01:00 (as a run that found the gate closed would leave it).
	if _, err := w.s.App.DB().NewQuery(`UPDATE jobs SET runAfter = {:at} WHERE type = 'faces'`).
		Bind(dbx.Params{"at": time.Date(2026, 11, 11, 1, 0, 0, 0, time.Local).UTC().Format("2006-01-02 15:04:05.000Z")}).Execute(); err != nil {
		t.Fatal(err)
	}
	m := w.svc.Jobs
	var runAfter string
	var status map[string]any
	query := `SELECT runAfter FROM jobs WHERE type = 'faces' AND state = 'pending'`
	if err := w.s.App.DB().NewQuery(query).Row(&runAfter); err != nil || !strings.HasPrefix(runAfter, time.Date(2026, 11, 11, 1, 0, 0, 0, time.Local).UTC().Format("2006-01-02 15:04")) {
		t.Fatalf("waiting scan: %q %v", runAfter, err)
	}
	status, _ = w.ok("GET", "/api/people/settings", w.owner, "")["status"].(map[string]any)
	if status["state"] != "waiting" || status["until"] == "" || status["total"] != float64(5) || status["analysed"] != float64(0) {
		t.Fatalf("waiting status: %v", status)
	}
	if code, _ := w.call("POST", "/api/people/analyse-now", w.member, ""); code != http.StatusForbidden {
		t.Fatalf("member analysed now: %d", code)
	}
	w.ok("POST", "/api/people/analyse-now", w.owner, "")
	var payload, state string
	_ = w.s.App.DB().NewQuery(`SELECT runAfter, COALESCE(payload, '') FROM jobs WHERE type = 'faces' AND state = 'pending'`).Row(&runAfter, &payload)
	if payload != `{"force":true}` || runAfter > time.Now().UTC().Add(time.Minute).Format("2006-01-02 15:04:05.000Z") {
		t.Fatalf("analyse now left the job at %s with payload %q", runAfter, payload)
	}
	m.PollInterval = 20 * time.Millisecond
	if err := m.Start(context.Background()); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(m.Stop)
	deadline := time.Now().Add(10 * time.Second)
	for time.Now().Before(deadline) {
		_ = w.s.App.DB().NewQuery(`SELECT state FROM jobs WHERE type = 'faces' ORDER BY updated DESC LIMIT 1`).Row(&state)
		if state == "done" {
			break
		}
		time.Sleep(30 * time.Millisecond)
	}
	if n := w.count(`SELECT COUNT(*) FROM face_scans WHERE workspace = {:ws}`); n != 5 {
		t.Fatalf("%d of 5 photos analysed by one Analyse now", n)
	}
	if n := w.count(`SELECT COUNT(*) FROM jobs WHERE type = 'faces' AND state = 'pending'`); n != 0 {
		var dump []string
		_ = w.s.App.DB().NewQuery(`SELECT state || " " || runAfter || " " || COALESCE(payload, "") FROM jobs WHERE type = 'faces'`).Column(&dump)
		t.Fatalf("%d scan jobs still pending after all photos were done: %v", n, dump)
	}
	status, _ = w.ok("GET", "/api/people/settings", w.owner, "")["status"].(map[string]any)
	if status["state"] != "done" || status["analysed"] != float64(5) || status["faces"] != float64(5) {
		t.Fatalf("done status: %v", status)
	}
}

func TestNewFacesAreGroupedSoonNotAtNight(t *testing.T) {
	w := newWorld(t)
	w.enable()
	for i := 0; i < 3; i++ {
		w.stub[uint8(20+10*i)] = []faces.Found{face(direction(0, 1, 0.1*float64(i)), 0.3)}
		w.photo(uint8(20 + 10*i))
	}
	pending := `SELECT COUNT(*) FROM jobs WHERE type = 'faces-cluster' AND state = 'pending'`
	w.scanAll() // the scan ends when nothing is left: it queues the grouping of what it found
	w.scanAll() // a second end while that grouping waits does not queue another
	if n := w.count(pending); n != 1 {
		t.Fatalf("%d groupings queued when the scan ended", n)
	}
	m := w.svc.Jobs
	m.PollInterval = 20 * time.Millisecond
	if err := m.Start(context.Background()); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(m.Stop)
	people := `SELECT COUNT(*) FROM people WHERE workspace = {:ws} AND faceCount >= 3`
	for deadline := time.Now().Add(10 * time.Second); w.count(people) == 0 && time.Now().Before(deadline); {
		time.Sleep(30 * time.Millisecond)
	}
	m.Stop()
	if n := w.count(people); n != 1 {
		t.Fatalf("%d suggested people after the grouping", n)
	}
	if n := w.count(`SELECT newFaces FROM face_settings WHERE workspace = {:ws}`); n != 0 {
		t.Fatalf("new faces after the grouping: %d", n)
	}
	w.scanAll() // nothing new: no grouping
	if n := w.count(pending); n != 0 {
		t.Fatalf("%d groupings queued without new faces", n)
	}
	// An upload's faces step queues one grouping a little later; a second upload joins it.
	for _, r := range []uint8{60, 70} {
		w.stub[r] = []faces.Found{face(direction(5, 6, float64(r)/1000), 0.3)}
		if err := w.svc.Step(context.Background(), w.ws.Id, w.photo(r)); err != nil {
			t.Fatal(err)
		}
	}
	var runAfter string
	if err := w.s.App.DB().NewQuery(`SELECT runAfter FROM jobs WHERE type = 'faces-cluster' AND state = 'pending'`).Row(&runAfter); err != nil {
		t.Fatal(err)
	}
	if want := w.now.Add(faces.ClusterSettle).UTC().Format("2006-01-02 15:04"); !strings.HasPrefix(runAfter, want) {
		t.Fatalf("grouping after uploads runs at %s, want %s", runAfter, want)
	}
}
