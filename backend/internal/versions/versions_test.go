// @file versions_test.go
// @description Tests file versions: listing, restore (a new version on the old blob, no new bytes), labels, access, and retention with a fake clock (blob references and the quota follow).
package versions_test

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"testing"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tests"

	"drift/internal/blobs"
	"drift/internal/items"
	"drift/internal/testutil"
	"drift/internal/types"
	"drift/internal/versions"
	"drift/internal/workspaces"
)

type world struct {
	t               *testing.T
	s               *testutil.Server
	store           *blobs.Store
	ws              *core.Record
	token, outsider string
}

func newWorld(t *testing.T) *world {
	var store *blobs.Store
	s := testutil.NewServer(t, func(app *tests.TestApp) {
		workspaces.RegisterHooks(app)
		items.RegisterHooks(app)
		store = blobs.NewStore(app)
		app.OnServe().BindFunc(func(se *core.ServeEvent) error {
			versions.RegisterRoutes(se.Router)
			return se.Next()
		})
	})
	user := testutil.CreateUser(t, s.App, "member@example.com")
	other := testutil.CreateUser(t, s.App, "outsider@example.com")
	return &world{t: t, s: s, store: store, ws: testutil.CreateWorkspace(t, s.App, user, "Team"),
		token: testutil.Token(t, user), outsider: testutil.Token(t, other)}
}

// content returns distinct bytes of the given size, identified by n.
func content(n, size int) []byte {
	return bytes.Repeat([]byte(fmt.Sprintf("v%03d|", n)), size/5+1)[:size]
}

func (w *world) ingest(data []byte) *blobs.Blob {
	w.t.Helper()
	b, err := w.store.Ingest(context.Background(), w.ws.Id, bytes.NewReader(data), "text/plain")
	if err != nil {
		w.t.Fatal(err)
	}
	return b
}

// fileWith creates a file whose history holds one version per entry of data, oldest first, one day apart ending at end.
func (w *world) fileWith(name string, data [][]byte, spacing time.Duration, end time.Time) string {
	w.t.Helper()
	var id string
	for i, d := range data {
		b := w.ingest(d)
		err := w.s.App.RunInTransaction(func(tx core.App) error {
			if i == 0 {
				var err error
				id, _, err = items.CreateFile(tx, items.NewFile{Workspace: w.ws.Id, Name: name, Mime: "text/plain", Blob: b})
				return err
			}
			return items.AddVersion(tx, id, "", b, "text/plain")
		})
		if err != nil {
			w.t.Fatal(err)
		}
	}
	// Spread the history over time: version i is (len-1-i) spacings before end.
	var ids []string
	if err := w.s.App.DB().NewQuery("SELECT id FROM file_versions WHERE item = {:i} ORDER BY rowid").Bind(dbx.Params{"i": id}).Column(&ids); err != nil {
		w.t.Fatal(err)
	}
	for i, v := range ids {
		at := end.Add(-time.Duration(len(ids)-1-i) * spacing).UTC().Format("2006-01-02 15:04:05.000Z")
		if _, err := w.s.App.DB().NewQuery("UPDATE file_versions SET created = {:c} WHERE id = {:id}").Bind(dbx.Params{"c": at, "id": v}).Execute(); err != nil {
			w.t.Fatal(err)
		}
	}
	return id
}

func (w *world) call(method, url, token, body string) (int, map[string]any) {
	w.t.Helper()
	rec := w.s.Do(testutil.Request{Method: method, URL: url, Token: token, Body: body})
	var out map[string]any
	_ = json.Unmarshal(rec.Body.Bytes(), &out)
	return rec.Code, out
}

func (w *world) refCount(sha string) int64 {
	w.t.Helper()
	var n int64
	if err := w.s.App.DB().NewQuery("SELECT refCount FROM blobs WHERE workspace = {:w} AND sha256 = {:s}").Bind(dbx.Params{"w": w.ws.Id, "s": sha}).Row(&n); err != nil {
		w.t.Fatalf("blob %s: %v", sha[:6], err)
	}
	return n
}

func (w *world) storageUsed() int64 {
	w.t.Helper()
	var n int64
	if err := w.s.App.DB().NewQuery("SELECT storageUsed FROM workspaces WHERE id = {:w}").Bind(dbx.Params{"w": w.ws.Id}).Row(&n); err != nil {
		w.t.Fatal(err)
	}
	return n
}

func (w *world) versionCount(item string) int {
	w.t.Helper()
	var n int
	if err := w.s.App.DB().NewQuery("SELECT COUNT(*) FROM file_versions WHERE item = {:i}").Bind(dbx.Params{"i": item}).Row(&n); err != nil {
		w.t.Fatal(err)
	}
	return n
}

func versionList(body map[string]any) []map[string]any {
	raw, _ := body["versions"].([]any)
	out := make([]map[string]any, len(raw))
	for i, v := range raw {
		out[i], _ = v.(map[string]any)
	}
	return out
}

func TestRestoreMakesANewVersionOnTheOldBlob(t *testing.T) {
	w := newWorld(t)
	first, second := content(1, 100), content(2, 250)
	id := w.fileWith("notes.txt", [][]byte{first, second}, time.Hour, time.Now())
	used := w.storageUsed()

	code, body := w.call("GET", "/api/items/"+id+"/versions", w.token, "")
	if code != http.StatusOK {
		t.Fatalf("list = %d", code)
	}
	list := versionList(body)
	if len(list) != 2 || list[0]["current"] != true || list[0]["size"] != float64(250) || list[1]["size"] != float64(100) {
		t.Fatalf("list = %v", list)
	}
	oldID, oldSHA := list[1]["id"].(string), list[1]["sha"].(string)

	code, body = w.call("POST", "/api/items/"+id+"/versions/"+oldID+"/restore", w.token, "")
	if code != http.StatusOK {
		t.Fatalf("restore = %d %v", code, body)
	}
	list = versionList(body)
	if len(list) != 3 {
		t.Fatalf("history has %d versions after a restore, want 3: %v", len(list), list)
	}
	if list[0]["current"] != true || list[0]["sha"] != oldSHA || list[0]["id"] == oldID || list[0]["size"] != float64(100) {
		t.Errorf("the new version should be current and point at the old blob: %v", list[0])
	}
	if list[1]["current"] == true || list[2]["current"] == true {
		t.Errorf("only the new version is current: %v", list)
	}
	if w.refCount(oldSHA) != 2 {
		t.Errorf("refCount of the restored blob = %d, want 2", w.refCount(oldSHA))
	}
	if w.storageUsed() != used {
		t.Errorf("storageUsed %d -> %d: a restore copies no bytes", used, w.storageUsed())
	}
	var size int64
	if err := w.s.App.DB().NewQuery("SELECT size FROM items WHERE id = {:i}").Bind(dbx.Params{"i": id}).Row(&size); err != nil || size != 100 {
		t.Errorf("item size = %d (%v), want 100", size, err)
	}

	// Errors.
	if code, _ := w.call("POST", "/api/items/"+id+"/versions/"+list[0]["id"].(string)+"/restore", w.token, ""); code != http.StatusBadRequest {
		t.Errorf("restoring the current version = %d, want 400", code)
	}
	if code, _ := w.call("POST", "/api/items/"+id+"/versions/nope/restore", w.token, ""); code != http.StatusNotFound {
		t.Errorf("unknown version = %d, want 404", code)
	}
	if code, _ := w.call("POST", "/api/items/"+id+"/versions/"+oldID+"/restore", w.outsider, ""); code != http.StatusForbidden {
		t.Errorf("outsider = %d, want 403", code)
	}
	if code, _ := w.call("GET", "/api/items/"+id+"/versions", "", ""); code != http.StatusUnauthorized {
		t.Errorf("anonymous = %d, want 401", code)
	}
}

func TestRestoringAPhotoEditKeepsItsRecipeAndOriginal(t *testing.T) {
	w := newWorld(t)
	id := w.fileWith("beach.jpg", [][]byte{content(1, 100), content(2, 120), content(3, 140)}, time.Hour, time.Now())
	var ids []string
	if err := w.s.App.DB().NewQuery("SELECT id FROM file_versions WHERE item = {:i} ORDER BY rowid").Bind(dbx.Params{"i": id}).Column(&ids); err != nil || len(ids) != 3 {
		t.Fatalf("versions %v (%v)", ids, err)
	}
	original, edit := ids[0], ids[1]
	recipe := `{"edit":{"v":2,"recipe":{"v":2,"light":{"exposure":0.4}},"base":"` + original + `"}}`
	if _, err := w.s.App.DB().NewQuery("UPDATE file_versions SET meta = {:m}, editBase = {:b} WHERE id = {:id}").Bind(dbx.Params{"m": recipe, "b": original, "id": edit}).Execute(); err != nil {
		t.Fatal(err)
	}

	code, body := w.call("POST", "/api/items/"+id+"/versions/"+edit+"/restore", w.token, "")
	if code != http.StatusOK {
		t.Fatalf("restore = %d %v", code, body)
	}
	list := versionList(body)
	if len(list) != 4 || list[0]["current"] != true || list[0]["edited"] != true {
		t.Fatalf("the restored edit should be the current version and an edit: %v", list)
	}
	var meta, base string
	if err := w.s.App.DB().NewQuery("SELECT COALESCE(meta, ''), editBase FROM file_versions WHERE id = {:id}").Bind(dbx.Params{"id": list[0]["id"]}).Row(&meta, &base); err != nil {
		t.Fatal(err)
	}
	if base != original || !strings.Contains(meta, `"exposure":0.4`) {
		t.Errorf("restored version: editBase %q meta %q, want the edit's original and recipe", base, meta)
	}
	// A plain version stays plain.
	code, body = w.call("POST", "/api/items/"+id+"/versions/"+ids[2]+"/restore", w.token, "")
	if list := versionList(body); code != http.StatusOK || list[0]["edited"] != false {
		t.Errorf("restoring a plain version = %d %v", code, list)
	}
}

func TestVersionsOnlyExistForLiveFiles(t *testing.T) {
	w := newWorld(t)
	page := testutil.CreateItem(t, w.s.App, w.ws, "", "Plan.dpage", types.TypePage)
	// A page has a history of its own (pages_test.go); the file-only parts stay closed to other types.
	folder := testutil.CreateItem(t, w.s.App, w.ws, "", "Docs", types.TypeFolder)
	if code, _ := w.call("GET", "/api/items/"+folder.Id+"/versions", w.token, ""); code != http.StatusNotFound {
		t.Errorf("folder = %d, want 404", code)
	}
	if code, _ := w.call("GET", "/api/items/"+page.Id+"/versions", w.token, ""); code != http.StatusOK {
		t.Errorf("page = %d, want 200", code)
	}
	id := w.fileWith("a.txt", [][]byte{content(1, 10)}, time.Hour, time.Now())
	if _, err := items.SoftDelete(w.s.App, id); err != nil {
		t.Fatal(err)
	}
	if code, _ := w.call("GET", "/api/items/"+id+"/versions", w.token, ""); code != http.StatusNotFound {
		t.Errorf("trashed file = %d, want 404", code)
	}
}

func TestLabelling(t *testing.T) {
	w := newWorld(t)
	id := w.fileWith("a.txt", [][]byte{content(1, 10), content(2, 10)}, time.Hour, time.Now())
	_, body := w.call("GET", "/api/items/"+id+"/versions", w.token, "")
	target := versionList(body)[1]["id"].(string)

	code, body := w.call("PATCH", "/api/items/"+id+"/versions/"+target, w.token, `{"label":"  Signed contract "}`)
	if code != http.StatusOK || versionList(body)[1]["label"] != "Signed contract" {
		t.Fatalf("label = %d %v", code, body)
	}
	if code, _ := w.call("PATCH", "/api/items/"+id+"/versions/"+target, w.token, `{"label":"`+strings.Repeat("x", 201)+`"}`); code != http.StatusBadRequest {
		t.Errorf("long label = %d, want 400", code)
	}
	if code, _ := w.call("PATCH", "/api/items/"+id+"/versions/nope", w.token, `{"label":"x"}`); code != http.StatusNotFound {
		t.Errorf("unknown version = %d, want 404", code)
	}
	if code, _ := w.call("PATCH", "/api/items/"+id+"/versions/"+target, w.outsider, `{"label":"x"}`); code != http.StatusForbidden {
		t.Errorf("outsider = %d, want 403", code)
	}
	code, body = w.call("PATCH", "/api/items/"+id+"/versions/"+target, w.token, `{"label":""}`)
	if code != http.StatusOK || versionList(body)[1]["label"] != "" {
		t.Errorf("clearing the label = %d %v", code, body)
	}
}

func TestPolicyOfClampsWhatItReads(t *testing.T) {
	cases := []struct {
		settings string
		want     versions.Policy
	}{
		{"", versions.Policy{Keep: 20, Days: 30, PageDays: 365}},
		{"not json", versions.Policy{Keep: 20, Days: 30, PageDays: 365}},
		{`{"versions":{"keep":5,"days":7}}`, versions.Policy{Keep: 5, Days: 7, PageDays: 365}},
		{`{"versions":{"keep":0,"days":0}}`, versions.Policy{Keep: 20, Days: 0, PageDays: 365}}, // 0 versions would delete the history
		{`{"versions":{"keep":99999,"days":-3}}`, versions.Policy{Keep: 20, Days: 30, PageDays: 365}},
		{`{"other":1}`, versions.Policy{Keep: 20, Days: 30, PageDays: 365}},
		{`{"versions":{"pageDays":90,"keepAllPages":true}}`, versions.Policy{Keep: 20, Days: 30, PageDays: 90, KeepAllPages: true}},
		{`{"versions":{"pageDays":3}}`, versions.Policy{Keep: 20, Days: 30, PageDays: 365}}, // under a month would drop recent history
	}
	for _, c := range cases {
		if got := versions.PolicyOf(c.settings); got != c.want {
			t.Errorf("PolicyOf(%q) = %+v, want %+v", c.settings, got, c.want)
		}
	}
}

func TestRetentionKeepsTheRightVersions(t *testing.T) {
	w := newWorld(t)
	now := time.Date(2026, 6, 1, 12, 0, 0, 0, time.UTC)

	// 25 versions, three days apart: the newest 20 are v5..v24, those from the last 30 days are v14..v24.
	var data [][]byte
	for i := 0; i < 25; i++ {
		data = append(data, content(i, 100))
	}
	long := w.fileWith("long.txt", data, 72*time.Hour, now)
	// A short history stays whole whatever its age.
	short := w.fileWith("short.txt", [][]byte{content(100, 40), content(101, 40), content(102, 40)}, 24*time.Hour, now.Add(-200*24*time.Hour))

	// v2 of the long file is labelled: kept forever.
	rows := func(item string) []string {
		var ids []string
		if err := w.s.App.DB().NewQuery("SELECT id FROM file_versions WHERE item = {:i} ORDER BY created, rowid").Bind(dbx.Params{"i": item}).Column(&ids); err != nil {
			t.Fatal(err)
		}
		return ids
	}
	before := rows(long)
	if err := versions.SetLabel(w.s.App, long, before[2], "release"); err != nil {
		t.Fatal(err)
	}
	usedBefore := w.storageUsed()
	shaOf := func(version string) string {
		var sha string
		if err := w.s.App.DB().NewQuery("SELECT b.sha256 FROM file_versions v JOIN blobs b ON b.id = v.blob WHERE v.id = {:v}").Bind(dbx.Params{"v": version}).Row(&sha); err != nil {
			t.Fatal(err)
		}
		return sha
	}
	doomedSHAs := []string{shaOf(before[0]), shaOf(before[1]), shaOf(before[3]), shaOf(before[4])}

	res, err := versions.Prune(w.s.App, now)
	if err != nil {
		t.Fatal(err)
	}
	if res.Versions != 4 {
		t.Fatalf("pruned %d versions, want 4 (v0, v1, v3, v4)", res.Versions)
	}
	after := rows(long)
	if len(after) != 21 || after[0] != before[2] || after[1] != before[5] {
		t.Fatalf("kept %d versions, first %v; want the labelled v2, then v5..v24", len(after), after[:2])
	}
	if w.versionCount(short) != 3 {
		t.Errorf("the short history lost versions: %d", w.versionCount(short))
	}
	for _, sha := range doomedSHAs {
		if n := w.refCount(sha); n != 0 {
			t.Errorf("pruned blob %s has refCount %d, want 0", sha[:6], n)
		}
	}
	if n := w.refCount(shaOf(before[2])); n != 1 {
		t.Errorf("the labelled blob has refCount %d, want 1", n)
	}

	// The bytes and the quota go with the blob garbage collection, after its grace period.
	if n, err := w.store.CollectGarbage(context.Background(), now.Add(blobs.GCGrace+time.Hour).UTC().Format("2006-01-02 15:04:05.000Z")); err != nil || n != 4 {
		t.Fatalf("collected %d blobs (%v), want 4", n, err)
	}
	if got := w.storageUsed(); got != usedBefore-4*100 {
		t.Errorf("storageUsed = %d, want %d", got, usedBefore-400)
	}

	// A second run finds nothing.
	if res, err := versions.Prune(w.s.App, now); err != nil || res.Versions != 0 {
		t.Errorf("second run pruned %d (%v)", res.Versions, err)
	}
}

func TestRetentionFollowsTheWorkspaceSettings(t *testing.T) {
	w := newWorld(t)
	now := time.Date(2026, 6, 1, 12, 0, 0, 0, time.UTC)
	var data [][]byte
	for i := 0; i < 10; i++ {
		data = append(data, content(i, 30))
	}
	id := w.fileWith("a.txt", data, 48*time.Hour, now)

	w.ws.Set("settings", `{"versions":{"keep":3,"days":5}}`)
	if err := w.s.App.Save(w.ws); err != nil {
		t.Fatal(err)
	}
	if _, err := versions.Prune(w.s.App, now); err != nil {
		t.Fatal(err)
	}
	// Newest 3, or younger than 5 days (the last three at 0, 2 and 4 days): three versions stay.
	if n := w.versionCount(id); n != 3 {
		t.Fatalf("%d versions left, want 3", n)
	}

	// Fewer days keep fewer, but never fewer than `keep`.
	w.ws.Set("settings", `{"versions":{"keep":1,"days":0}}`)
	if err := w.s.App.Save(w.ws); err != nil {
		t.Fatal(err)
	}
	if _, err := versions.Prune(w.s.App, now); err != nil {
		t.Fatal(err)
	}
	if n := w.versionCount(id); n != 1 {
		t.Fatalf("%d versions left, want only the current one", n)
	}
}

func TestRetentionKeepsTheCurrentVersionEvenWhenItIsOld(t *testing.T) {
	w := newWorld(t)
	now := time.Date(2026, 6, 1, 12, 0, 0, 0, time.UTC)
	id := w.fileWith("old.txt", [][]byte{content(1, 20), content(2, 20)}, time.Hour, now.Add(-400*24*time.Hour))
	w.ws.Set("settings", `{"versions":{"keep":1,"days":0}}`)
	if err := w.s.App.Save(w.ws); err != nil {
		t.Fatal(err)
	}
	if _, err := versions.Prune(w.s.App, now); err != nil {
		t.Fatal(err)
	}
	if n := w.versionCount(id); n != 1 {
		t.Fatalf("%d versions left, want the current one", n)
	}
	var current string
	if err := w.s.App.DB().NewQuery("SELECT currentVersion FROM items WHERE id = {:i}").Bind(dbx.Params{"i": id}).Row(&current); err != nil {
		t.Fatal(err)
	}
	if n := w.versionCountOf(current); n != 1 {
		t.Errorf("the current version row is gone")
	}
}

func (w *world) versionCountOf(version string) int {
	w.t.Helper()
	var n int
	if err := w.s.App.DB().NewQuery("SELECT COUNT(*) FROM file_versions WHERE id = {:v}").Bind(dbx.Params{"v": version}).Row(&n); err != nil {
		w.t.Fatal(err)
	}
	return n
}

func TestRestoringAPhotoKeepsItsDayPlaceAndCamera(t *testing.T) {
	w := newWorld(t)
	id := w.fileWith("beach.jpg", [][]byte{content(1, 100), content(2, 120)}, time.Hour, time.Now())
	const taken = "2026-11-16 10:30:00.000Z"
	if _, err := w.s.App.DB().NewQuery(`UPDATE items SET mime = 'image/jpeg', takenAt = {:t}, takenOffset = 60, lat = 52.09, lon = 5.12,
		meta = '{"exif":{"camera":"iPhone 15 Pro"},"place":{"cc":"NL"},"geo":1,"width":4000}' WHERE id = {:id}`).Bind(dbx.Params{"t": taken, "id": id}).Execute(); err != nil {
		t.Fatal(err)
	}
	if _, err := w.s.App.DB().NewQuery("UPDATE file_versions SET mime = 'image/jpeg' WHERE item = {:i}").Bind(dbx.Params{"i": id}).Execute(); err != nil {
		t.Fatal(err)
	}
	var first string
	if err := w.s.App.DB().NewQuery("SELECT id FROM file_versions WHERE item = {:i} ORDER BY rowid LIMIT 1").Bind(dbx.Params{"i": id}).Row(&first); err != nil {
		t.Fatal(err)
	}
	if code, body := w.call("POST", "/api/items/"+id+"/versions/"+first+"/restore", w.token, ""); code != http.StatusOK {
		t.Fatalf("restore = %d %v", code, body)
	}
	var got struct {
		Taken  string  `db:"takenAt"`
		Lat    float64 `db:"lat"`
		Meta   string  `db:"meta"`
		Offset int     `db:"takenOffset"`
	}
	if err := w.s.App.DB().NewQuery("SELECT takenAt, lat, COALESCE(meta, '') AS meta, COALESCE(takenOffset, 0) AS takenOffset FROM items WHERE id = {:id}").Bind(dbx.Params{"id": id}).One(&got); err != nil {
		t.Fatal(err)
	}
	if got.Taken != taken || got.Lat != 52.09 || got.Offset != 60 {
		t.Errorf("taken %q lat %v offset %d: the photo moved or lost its position", got.Taken, got.Lat, got.Offset)
	}
	if !strings.Contains(got.Meta, "iPhone 15 Pro") || !strings.Contains(got.Meta, `"cc":"NL"`) || strings.Contains(got.Meta, "width") {
		t.Errorf("meta %s: camera and place stay, the old bytes' dimensions go", got.Meta)
	}
}
