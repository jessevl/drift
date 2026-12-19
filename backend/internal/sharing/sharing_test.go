// @file sharing_test.go
// @description Security and behavior tests of links and file requests: token storage, subtree scope (including path tricks, other workspaces and the trash), revocation, expiry, download limits, passwords and their rate limit, zips, file request uploads and their limits.
package sharing_test

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"mime/multipart"
	"net/http"
	"strings"
	"testing"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tests"

	"drift/internal/blobs"
	"drift/internal/items"
	"drift/internal/sharing"
	"drift/internal/testutil"
	"drift/internal/types"
	"drift/internal/uploads"
	"drift/internal/workspaces"
)

type world struct {
	t       *testing.T
	s       *testutil.Server
	svc     *sharing.Service
	store   *blobs.Store
	owner   string // the creator's auth header
	member  string // another member of the workspace
	outside string // a user who belongs to no workspace
	ws      *core.Record
	other   *core.Record // a second workspace of the creator
	now     time.Time
}

// counting is a limiter that allows n events per key and never resets.
type counting struct {
	max  int
	seen map[string]int
}

func (c *counting) Allow(key string) bool {
	c.seen[key]++
	return c.seen[key] <= c.max
}

func newWorld(t *testing.T, limits sharing.Limits) *world {
	w := &world{t: t, now: time.Now()}
	var up *uploads.Server
	var drop *uploads.Drop
	s := testutil.NewServer(t, func(app *tests.TestApp) {
		workspaces.RegisterHooks(app)
		items.RegisterHooks(app)
		w.store = blobs.NewStore(app)
		svc, err := sharing.New(w.store, limits, "")
		if err != nil {
			t.Fatal(err)
		}
		svc.Now = func() time.Time { return w.now }
		w.svc = svc
		up, err = uploads.New(&uploads.Service{App: app, Store: w.store})
		if err != nil {
			t.Fatal(err)
		}
		drop = svc.Drop(app)
		app.OnServe().BindFunc(func(se *core.ServeEvent) error {
			svc.RegisterRoutes(se.Router)
			svc.RegisterPublicRoutes(se.Router)
			if err := up.RegisterDropRoutes(se.Router, drop); err != nil {
				return err
			}
			return se.Next()
		})
	})
	w.s = s
	owner := testutil.CreateUser(t, s.App, "owner@example.com")
	member := testutil.CreateUser(t, s.App, "member@example.com")
	outside := testutil.CreateUser(t, s.App, "outside@example.com")
	w.owner, w.member, w.outside = testutil.Token(t, owner), testutil.Token(t, member), testutil.Token(t, outside)
	w.ws = testutil.CreateWorkspace(t, s.App, owner, "Team")
	w.other = testutil.CreateWorkspace(t, s.App, owner, "Elsewhere")
	testutil.AddMember(t, s.App, w.ws, member, "member")
	return w
}

func generous() sharing.Limits {
	big := func() sharing.Limiter { return &counting{max: 1 << 30, seen: map[string]int{}} }
	return sharing.Limits{IP: big(), Password: big(), PasswordLink: big(), Upload: big(), UploadLink: big(), Submit: big(), SubmitLink: big()}
}

func (w *world) item(parent, name, kind string) *core.Record {
	return testutil.CreateItem(w.t, w.s.App, w.ws, parent, name, kind)
}

func (w *world) file(parent, name string, data []byte) *core.Record {
	w.t.Helper()
	rec := w.item(parent, name, types.TypeFile)
	b, err := w.store.Ingest(context.Background(), w.ws.Id, bytes.NewReader(data), "text/plain")
	if err != nil {
		w.t.Fatal(err)
	}
	var blobID string
	if err := w.s.App.DB().NewQuery("SELECT id FROM blobs WHERE sha256 = {:s}").Bind(dbx.Params{"s": b.SHA256}).Row(&blobID); err != nil {
		w.t.Fatal(err)
	}
	if _, err := w.s.App.DB().NewQuery(`INSERT INTO file_versions (id, item, blob, size, created) VALUES ('ver' || {:i}, {:i}, {:b}, {:n}, '2026-01-01 00:00:00.000Z')`).
		Bind(dbx.Params{"i": rec.Id, "b": blobID, "n": len(data)}).Execute(); err != nil {
		w.t.Fatal(err)
	}
	if _, err := w.s.App.DB().NewQuery("UPDATE items SET currentVersion = 'ver' || id WHERE id = {:i}").Bind(dbx.Params{"i": rec.Id}).Execute(); err != nil {
		w.t.Fatal(err)
	}
	return rec
}

// share makes a link as the owner and returns its token and id.
func (w *world) share(item string, body string) (token, id string) {
	w.t.Helper()
	rec := w.s.Do(testutil.Request{Method: "POST", URL: "/api/items/" + item + "/shares", Token: w.owner, Body: body})
	if rec.Code != http.StatusOK {
		w.t.Fatalf("create share = %d %s", rec.Code, rec.Body.String())
	}
	var out struct {
		Share struct{ ID string } `json:"share"`
		Token string              `json:"token"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
		w.t.Fatal(err)
	}
	return out.Token, out.Share.ID
}

func (w *world) pub(token, rest string, headers ...string) (int, []byte) {
	w.t.Helper()
	h := map[string]string{}
	for i := 0; i+1 < len(headers); i += 2 {
		h[headers[i]] = headers[i+1]
	}
	rec := w.s.Do(testutil.Request{Method: "GET", URL: "/api/public/s/" + token + rest, Headers: h})
	return rec.Code, rec.Body.Bytes()
}

func (w *world) status(token, rest string) int {
	code, _ := w.pub(token, rest)
	return code
}

func TestTheTokenIsNeverStored(t *testing.T) {
	w := newWorld(t, generous())
	folder := w.item("", "Shared", types.TypeFolder)
	token, id := w.share(folder.Id, `{"allowDownload":true}`)
	if len(token) != 43 {
		t.Fatalf("token has %d characters, want 43 (32 bytes in base64url)", len(token))
	}
	var hash string
	if err := w.s.App.DB().NewQuery("SELECT tokenHash FROM shares WHERE id = {:id}").Bind(dbx.Params{"id": id}).Row(&hash); err != nil {
		t.Fatal(err)
	}
	if hash == token || hash != sharing.HashToken(token) || len(hash) != 64 {
		t.Fatalf("stored hash = %q", hash)
	}
	var dump string
	if err := w.s.App.DB().NewQuery("SELECT json_group_array(json_object('a', tokenHash, 'b', passwordHash)) FROM shares").Row(&dump); err != nil {
		t.Fatal(err)
	}
	if strings.Contains(dump, token) {
		t.Fatal("the raw token is in the shares table")
	}
	// The member endpoints list the link without any secret.
	rec := w.s.Get("/api/items/"+folder.Id+"/shares", w.owner)
	if strings.Contains(rec.Body.String(), token) || strings.Contains(rec.Body.String(), hash) {
		t.Fatalf("listing leaks a secret: %s", rec.Body.String())
	}
	if code := w.status(token, ""); code != http.StatusOK {
		t.Fatalf("the link does not open: %d", code)
	}
	if code := w.status(token[:42]+"x", ""); code != http.StatusNotFound {
		t.Errorf("a wrong token = %d", code)
	}
	if code := w.status("short", ""); code != http.StatusNotFound {
		t.Errorf("a malformed token = %d", code)
	}
}

func TestALinkOnlyReachesItsSubtree(t *testing.T) {
	w := newWorld(t, generous())
	shared := w.item("", "Shared", types.TypeFolder)
	inner := w.item(shared.Id, "Inner", types.TypeFolder)
	inside := w.file(inner.Id, "inside.txt", []byte("inside"))
	sibling := w.item("", "Shared-sibling", types.TypeFolder) // a name that starts like the shared folder
	secret := w.file(sibling.Id, "secret.txt", []byte("secret"))
	topSecret := w.file("", "top.txt", []byte("top"))
	foreign := testutil.CreateItem(t, w.s.App, w.other, "", "foreign.txt", types.TypeFile)
	trashed := w.file(shared.Id, "trashed.txt", []byte("trashed"))
	token, _ := w.share(shared.Id, `{"allowDownload":true}`)

	for _, ok := range []string{"root", shared.Id, inner.Id, inside.Id} {
		if code := w.status(token, "/items/"+ok); code != http.StatusOK {
			t.Errorf("item %s = %d, want 200", ok, code)
		}
	}
	if code, body := w.pub(token, "/items/"+inside.Id+"/content"); code != http.StatusOK || string(body) != "inside" {
		t.Errorf("inside content = %d %q", code, body)
	}
	for name, id := range map[string]string{"sibling folder": sibling.Id, "file in the sibling": secret.Id, "root file": topSecret.Id, "other workspace": foreign.Id,
		"dots": "..", "dotted id": inner.Id + "/../" + secret.Id, "empty": "", "percent": "%2e%2e", "guess": "aaaaaaaaaaaaaaa"} {
		for _, rest := range []string{"", "/children", "/content", "/source", "/download", "/page"} {
			if id == "" {
				continue
			}
			code := w.status(token, "/items/"+id+rest)
			if code == http.StatusOK || code == http.StatusPartialContent {
				t.Errorf("%s%s was reachable (%d)", name, rest, code)
			}
		}
	}
	if code, body := w.pub(token, "/items/"+secret.Id+"/content"); code == http.StatusOK || strings.Contains(string(body), "secret") {
		t.Errorf("sibling content leaked: %d %q", code, body)
	}
	// A zip names its items too.
	if code := w.status(token, "/zip?ids="+inside.Id+","+secret.Id); code != http.StatusNotFound {
		t.Errorf("zip with an outside id = %d", code)
	}
	if code := w.status(token, "/zip?ids="+foreign.Id); code != http.StatusNotFound {
		t.Errorf("zip with a foreign id = %d", code)
	}

	// The trash ends access to the item and to everything below it.
	if _, err := items.SoftDelete(w.s.App, trashed.Id); err != nil {
		t.Fatal(err)
	}
	if code := w.status(token, "/items/"+trashed.Id+"/content"); code != http.StatusNotFound {
		t.Errorf("a trashed file = %d", code)
	}
	code, body := w.pub(token, "/items/"+shared.Id+"/children")
	if code != http.StatusOK || strings.Contains(string(body), "trashed.txt") {
		t.Errorf("the listing shows a trashed file: %s", body)
	}
	// Moving a file out of the folder takes it out of the link.
	if _, err := w.s.App.DB().NewQuery("UPDATE items SET parent = '', path = '/' WHERE id = {:id}").Bind(dbx.Params{"id": inside.Id}).Execute(); err != nil {
		t.Fatal(err)
	}
	if code := w.status(token, "/items/"+inside.Id+"/content"); code != http.StatusNotFound {
		t.Errorf("a moved-out file = %d", code)
	}
}

func TestATrashedRootEndsTheLink(t *testing.T) {
	w := newWorld(t, generous())
	folder := w.item("", "Gone soon", types.TypeFolder)
	token, _ := w.share(folder.Id, `{}`)
	if _, err := items.SoftDelete(w.s.App, folder.Id); err != nil {
		t.Fatal(err)
	}
	if code := w.status(token, ""); code != http.StatusGone {
		t.Fatalf("a trashed item = %d, want 410", code)
	}
}

func TestRevokedExpiredAndOverLimitLinks(t *testing.T) {
	w := newWorld(t, generous())
	folder := w.item("", "Docs", types.TypeFolder)
	file := w.file(folder.Id, "a.txt", []byte("0123456789"))

	token, id := w.share(folder.Id, `{"allowDownload":true}`)
	if code := w.status(token, "/items/"+file.Id+"/download"); code != http.StatusOK {
		t.Fatalf("download = %d", code)
	}
	rec := w.s.Do(testutil.Request{Method: "PATCH", URL: "/api/shares/" + id, Token: w.owner, Body: `{"revoked":true}`})
	if rec.Code != http.StatusOK {
		t.Fatalf("revoke = %d %s", rec.Code, rec.Body.String())
	}
	for _, rest := range []string{"", "/items/root", "/items/" + file.Id + "/content", "/items/" + file.Id + "/download", "/zip"} {
		if code := w.status(token, rest); code != http.StatusGone {
			t.Errorf("revoked link %q = %d, want 410", rest, code)
		}
	}

	// Expiry: a link made for an hour stops working when the clock passes it.
	soon := w.now.Add(time.Hour).UTC().Format(time.RFC3339)
	expiring, _ := w.share(folder.Id, fmt.Sprintf(`{"expires":%q}`, soon))
	if code := w.status(expiring, ""); code != http.StatusOK {
		t.Fatalf("a fresh expiring link = %d", code)
	}
	w.now = w.now.Add(2 * time.Hour)
	if code := w.status(expiring, ""); code != http.StatusGone {
		t.Fatalf("an expired link = %d, want 410", code)
	}
	w.now = w.now.Add(-2 * time.Hour)

	// A past expiry is refused when the link is made.
	rec = w.s.Do(testutil.Request{Method: "POST", URL: "/api/items/" + folder.Id + "/shares", Token: w.owner, Body: fmt.Sprintf(`{"expires":%q}`, w.now.Add(-time.Hour).UTC().Format(time.RFC3339))})
	if rec.Code != http.StatusBadRequest {
		t.Errorf("a past expiry = %d", rec.Code)
	}

	// Download limit: one download, then none, while previews keep working.
	limited, _ := w.share(folder.Id, `{"allowDownload":true,"downloadLimit":1}`)
	if code, body := w.pub(limited, "/items/"+file.Id+"/download"); code != http.StatusOK || string(body) != "0123456789" {
		t.Fatalf("the first download = %d %q", code, body)
	}
	if code := w.status(limited, "/items/"+file.Id+"/download"); code != http.StatusGone {
		t.Errorf("the second download = %d, want 410", code)
	}
	if code := w.status(limited, "/zip"); code != http.StatusGone {
		t.Errorf("a zip past the limit = %d, want 410", code)
	}
	if code := w.status(limited, "/items/"+file.Id+"/content"); code != http.StatusOK {
		t.Errorf("a preview past the limit = %d", code)
	}
	code, body := w.pub(limited, "")
	var meta struct {
		AllowDownload bool `json:"allowDownload"`
		DownloadsLeft int  `json:"downloadsLeft"`
	}
	_ = json.Unmarshal(body, &meta)
	if code != http.StatusOK || meta.AllowDownload || meta.DownloadsLeft != 0 {
		t.Errorf("metadata past the limit = %d %s", code, body)
	}

	// Downloads turned off: previews work, downloads and zips do not.
	viewOnly, _ := w.share(folder.Id, `{"allowDownload":false}`)
	if code := w.status(viewOnly, "/items/"+file.Id+"/content"); code != http.StatusOK {
		t.Errorf("a view-only preview = %d", code)
	}
	if code := w.status(viewOnly, "/items/"+file.Id+"/download"); code != http.StatusForbidden {
		t.Errorf("a view-only download = %d, want 403", code)
	}
	if code := w.status(viewOnly, "/zip"); code != http.StatusForbidden {
		t.Errorf("a view-only zip = %d, want 403", code)
	}
}

func TestDownloadsAreCountedOnceAndLogged(t *testing.T) {
	w := newWorld(t, generous())
	folder := w.item("", "Docs", types.TypeFolder)
	file := w.file(folder.Id, "a.txt", []byte("0123456789"))
	token, id := w.share(folder.Id, `{"allowDownload":true}`)

	w.pub(token, "")
	w.pub(token, "/items/"+file.Id+"/download")
	// A resumed download does not use another one.
	w.pub(token, "/items/"+file.Id+"/download", "Range", "bytes=5-")
	code, body := w.pub(token, "/zip")
	if code != http.StatusOK {
		t.Fatalf("zip = %d", code)
	}
	zr, err := zip.NewReader(bytes.NewReader(body), int64(len(body)))
	if err != nil {
		t.Fatal(err)
	}
	var names []string
	for _, f := range zr.File {
		names = append(names, f.Name)
	}
	if !strings.Contains(strings.Join(names, ","), "a.txt") {
		t.Errorf("zip entries = %v", names)
	}
	var opens, downloads int
	if err := w.s.App.DB().NewQuery("SELECT openCount, downloadCount FROM shares WHERE id = {:id}").Bind(dbx.Params{"id": id}).Row(&opens, &downloads); err != nil {
		t.Fatal(err)
	}
	if opens != 1 || downloads != 2 {
		t.Errorf("opens = %d, downloads = %d, want 1 and 2", opens, downloads)
	}
	var actions string
	if err := w.s.App.DB().NewQuery("SELECT group_concat(action || ':' || COALESCE(json_extract(data, '$.count'), 0)) FROM activity WHERE workspace = {:ws}").Bind(dbx.Params{"ws": w.ws.Id}).Row(&actions); err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{"shared:1", "link_opened:1", "downloaded_via_link:2"} {
		if !strings.Contains(actions, want) {
			t.Errorf("activity %q lacks %q", actions, want)
		}
	}
}

func TestPasswordLinks(t *testing.T) {
	w := newWorld(t, generous())
	folder := w.item("", "Private", types.TypeFolder)
	file := w.file(folder.Id, "a.txt", []byte("hello"))
	token, id := w.share(folder.Id, `{"allowDownload":true,"password":"hunter22"}`)

	var stored string
	_ = w.s.App.DB().NewQuery("SELECT passwordHash FROM shares WHERE id = {:id}").Bind(dbx.Params{"id": id}).Row(&stored)
	if stored == "" || strings.Contains(stored, "hunter22") {
		t.Fatalf("stored password = %q", stored)
	}

	// Locked: the metadata says so and shows nothing else; everything else answers 401.
	code, body := w.pub(token, "")
	if code != http.StatusOK || !strings.Contains(string(body), `"passwordRequired":true`) || strings.Contains(string(body), "Private") {
		t.Fatalf("locked meta = %d %s", code, body)
	}
	for _, rest := range []string{"/items/root", "/items/root/children", "/items/" + file.Id + "/content", "/items/" + file.Id + "/download", "/zip"} {
		if code := w.status(token, rest); code != http.StatusUnauthorized {
			t.Errorf("locked %s = %d, want 401", rest, code)
		}
	}
	unlock := func(password string, cookies ...*http.Cookie) *http.Response {
		rec := w.s.Do(testutil.Request{Method: "POST", URL: "/api/public/s/" + token + "/unlock", Body: fmt.Sprintf(`{"password":%q}`, password)})
		return rec.Result()
	}
	if res := unlock("wrong"); res.StatusCode != http.StatusForbidden {
		t.Fatalf("wrong password = %d", res.StatusCode)
	}
	res := unlock("hunter22")
	if res.StatusCode != http.StatusOK {
		t.Fatalf("right password = %d", res.StatusCode)
	}
	cookies := res.Cookies()
	if len(cookies) != 1 || !cookies[0].HttpOnly || cookies[0].MaxAge != 3600 {
		t.Fatalf("cookie = %+v", cookies)
	}
	withCookie := func(rest string, c *http.Cookie) int {
		req := testutil.Request{Method: "GET", URL: "/api/public/s/" + token + rest, Headers: map[string]string{"Cookie": c.Name + "=" + c.Value}}
		return w.s.Do(req).Code
	}
	if code := withCookie("/items/"+file.Id+"/content", cookies[0]); code != http.StatusOK {
		t.Errorf("with the cookie = %d", code)
	}
	// A forged cookie does nothing.
	forged := &http.Cookie{Name: cookies[0].Name, Value: strings.Split(cookies[0].Value, ".")[0] + ".deadbeef"}
	if code := withCookie("/items/root", forged); code != http.StatusUnauthorized {
		t.Errorf("a forged cookie = %d", code)
	}
	// The cookie lasts an hour.
	w.now = w.now.Add(61 * time.Minute)
	if code := withCookie("/items/root", cookies[0]); code != http.StatusUnauthorized {
		t.Errorf("an old cookie = %d", code)
	}
	w.now = w.now.Add(-61 * time.Minute)
	// Changing the password ends every cookie.
	rec := w.s.Do(testutil.Request{Method: "PATCH", URL: "/api/shares/" + id, Token: w.owner, Body: `{"password":"another-one"}`})
	if rec.Code != http.StatusOK {
		t.Fatal(rec.Body.String())
	}
	if code := withCookie("/items/root", cookies[0]); code != http.StatusUnauthorized {
		t.Errorf("a cookie after a password change = %d", code)
	}
}

func TestPasswordGuessesAreRateLimited(t *testing.T) {
	limits := generous()
	limits.Password = &counting{max: 3, seen: map[string]int{}}
	w := newWorld(t, limits)
	folder := w.item("", "Private", types.TypeFolder)
	token, _ := w.share(folder.Id, `{"password":"hunter22"}`)
	codes := []int{}
	for i := 0; i < 5; i++ {
		rec := w.s.Do(testutil.Request{Method: "POST", URL: "/api/public/s/" + token + "/unlock", Body: `{"password":"nope"}`})
		codes = append(codes, rec.Code)
	}
	want := []int{403, 403, 403, 429, 429}
	for i := range want {
		if codes[i] != want[i] {
			t.Fatalf("codes = %v, want %v", codes, want)
		}
	}
	// Even the right password is refused once the limit is hit.
	rec := w.s.Do(testutil.Request{Method: "POST", URL: "/api/public/s/" + token + "/unlock", Body: `{"password":"hunter22"}`})
	if rec.Code != http.StatusTooManyRequests {
		t.Errorf("right password while limited = %d", rec.Code)
	}
}

func TestOnlyMembersMakeLinksAndOnlyMakersChangeThem(t *testing.T) {
	w := newWorld(t, generous())
	folder := w.item("", "Docs", types.TypeFolder)
	if rec := w.s.Do(testutil.Request{Method: "POST", URL: "/api/items/" + folder.Id + "/shares", Token: w.outside, Body: `{}`}); rec.Code != http.StatusForbidden {
		t.Errorf("an outsider created a link: %d", rec.Code)
	}
	if rec := w.s.Do(testutil.Request{Method: "POST", URL: "/api/items/" + folder.Id + "/shares", Body: `{}`}); rec.Code != http.StatusUnauthorized {
		t.Errorf("an anonymous caller created a link: %d", rec.Code)
	}
	_, id := w.share(folder.Id, `{}`)
	if rec := w.s.Do(testutil.Request{Method: "PATCH", URL: "/api/shares/" + id, Token: w.member, Body: `{"revoked":true}`}); rec.Code != http.StatusForbidden {
		t.Errorf("another member revoked the link: %d", rec.Code)
	}
	if rec := w.s.Do(testutil.Request{Method: "PATCH", URL: "/api/shares/" + id, Token: w.outside, Body: `{"revoked":true}`}); rec.Code != http.StatusForbidden {
		t.Errorf("an outsider revoked the link: %d", rec.Code)
	}
	if rec := w.s.Get("/api/items/"+folder.Id+"/shares", w.outside); rec.Code != http.StatusForbidden {
		t.Errorf("an outsider listed links: %d", rec.Code)
	}
	if rec := w.s.Get("/api/workspaces/"+w.ws.Id+"/sharing", w.owner); rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), id) {
		t.Errorf("the Shared view data = %d %s", rec.Code, rec.Body.String())
	}
	if rec := w.s.Get("/api/workspaces/"+w.ws.Id+"/sharing", w.member); strings.Contains(rec.Body.String(), id) {
		t.Errorf("another member sees the link in their Shared view")
	}
}

func TestAPageLinkRendersTheBodyWithoutLeakingOutsideItems(t *testing.T) {
	w := newWorld(t, generous())
	folder := w.item("", "Notes", types.TypeFolder)
	inside := w.file(folder.Id, "chart.txt", []byte("chart"))
	outside := w.file("", "private.txt", []byte("private"))
	page := w.item(folder.Id, "Plan", types.TypePage)
	doc := fmt.Sprintf(`{"b1":{"id":"b1","type":"HeadingOne","meta":{"order":0,"depth":0},"value":[{"id":"e1","type":"heading-one","children":[{"text":"Hello"}],"props":{}}]},
		"b2":{"id":"b2","type":"Paragraph","meta":{"order":1,"depth":0},"value":[{"id":"e2","type":"paragraph","children":[{"text":"Bold","bold":true},{"type":"link","props":{"url":"javascript:alert(1)"},"children":[{"text":"bad"}]}],"props":{}}]},
		"b3":{"id":"b3","type":"ItemEmbed","meta":{"order":2,"depth":0},"value":[{"id":"e3","type":"item-embed","children":[{"text":""}],"props":{"itemId":%q}}]},
		"b4":{"id":"b4","type":"ItemEmbed","meta":{"order":3,"depth":0},"value":[{"id":"e4","type":"item-embed","children":[{"text":""}],"props":{"itemId":%q}}]}}`, inside.Id, outside.Id)
	page.Set("doc", doc)
	if err := w.s.App.Save(page); err != nil {
		t.Fatal(err)
	}
	token, _ := w.share(page.Id, `{}`)
	code, body := w.pub(token, "/items/root/page")
	if code != http.StatusOK {
		t.Fatalf("page = %d %s", code, body)
	}
	text := string(body)
	if !strings.Contains(text, "Hello") || !strings.Contains(text, `"heading1"`) {
		t.Errorf("body = %s", text)
	}
	if strings.Contains(text, "javascript:") {
		t.Errorf("an unsafe link survived: %s", text)
	}
	if strings.Contains(text, "private.txt") || strings.Contains(text, outside.Id) {
		t.Errorf("an item outside the share leaked: %s", text)
	}
	// The page is its own share root, so its sibling file in the folder is not covered even though the embed names it.
	if !strings.Contains(text, `"inShare":false`) {
		t.Errorf("no anonymous card for the outside embed: %s", text)
	}
	if code := w.status(token, "/items/"+inside.Id+"/content"); code != http.StatusNotFound {
		t.Errorf("a sibling of a shared page = %d", code)
	}
}

// batch builds a multipart body for the file request upload.
func batch(t *testing.T, name string, files map[string]string) (string, string) {
	t.Helper()
	var buf bytes.Buffer
	mw := multipart.NewWriter(&buf)
	if name != "" {
		_ = mw.WriteField("name", name)
	}
	for fname, content := range files {
		fw, err := mw.CreateFormFile("files", fname)
		if err != nil {
			t.Fatal(err)
		}
		_, _ = fw.Write([]byte(content))
	}
	_ = mw.Close()
	return buf.String(), mw.FormDataContentType()
}

func (w *world) request(folder string, body string) (token, id string) {
	w.t.Helper()
	rec := w.s.Do(testutil.Request{Method: "POST", URL: "/api/folders/" + folder + "/requests", Token: w.owner, Body: body})
	if rec.Code != http.StatusOK {
		w.t.Fatalf("create request = %d %s", rec.Code, rec.Body.String())
	}
	var out struct {
		Request struct{ ID string } `json:"request"`
		Token   string              `json:"token"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &out)
	return out.Token, out.Request.ID
}

func (w *world) send(token, name string, files map[string]string, addr string) *http.Response {
	body, ct := batch(w.t, name, files)
	return w.s.Do(testutil.Request{Method: "POST", URL: "/api/public/r/" + token + "/upload", Body: body, ContentType: ct, RemoteAddr: addr}).Result()
}

func (w *world) children(folder string) []string {
	var names []string
	_ = w.s.App.DB().NewQuery("SELECT name FROM items WHERE parent = {:p} AND deleted = '' ORDER BY name").Bind(dbx.Params{"p": folder}).Column(&names)
	return names
}

func TestFileRequestsReceiveFilesIntoTheFolder(t *testing.T) {
	w := newWorld(t, generous())
	folder := w.item("", "Inbox", types.TypeFolder)
	token, id := w.request(folder.Id, `{"title":"Send photos","message":"Thanks!","requireName":true}`)

	rec := w.s.Do(testutil.Request{Method: "GET", URL: "/api/public/r/" + token})
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), "Send photos") || strings.Contains(rec.Body.String(), folder.Id) {
		t.Fatalf("request meta = %d %s", rec.Code, rec.Body.String())
	}
	// A name is required.
	if res := w.send(token, "", map[string]string{"a.txt": "a"}, ""); res.StatusCode != http.StatusBadRequest {
		t.Fatalf("no name = %d", res.StatusCode)
	}
	res := w.send(token, "Ana / Smith", map[string]string{"one.txt": "1", "two.txt": "22"}, "")
	if res.StatusCode != http.StatusOK {
		t.Fatalf("upload = %d", res.StatusCode)
	}
	subs := w.children(folder.Id)
	if len(subs) != 1 || subs[0] != "Ana - Smith" {
		t.Fatalf("subfolders = %v", subs)
	}
	var sub string
	_ = w.s.App.DB().NewQuery("SELECT id FROM items WHERE parent = {:p}").Bind(dbx.Params{"p": folder.Id}).Row(&sub)
	if got := w.children(sub); len(got) != 2 || got[0] != "one.txt" || got[1] != "two.txt" {
		t.Fatalf("files = %v", got)
	}
	// The same name again joins the same folder; a clash gets the suffix instead of overwriting.
	w.send(token, "Ana / Smith", map[string]string{"one.txt": "changed"}, "")
	if got := w.children(sub); len(got) != 3 || got[0] != "one (2).txt" {
		t.Fatalf("files after a clash = %v", got)
	}
	var count int
	var action, by string
	_ = w.s.App.DB().NewQuery("SELECT receivedCount FROM file_requests WHERE id = {:id}").Bind(dbx.Params{"id": id}).Row(&count)
	_ = w.s.App.DB().NewQuery("SELECT action, COALESCE(json_extract(data, '$.by'), '') FROM activity WHERE action = 'file_request_received' ORDER BY created DESC LIMIT 1").Row(&action, &by)
	if count != 3 || action != "file_request_received" || by != "Ana - Smith" {
		t.Errorf("received = %d, activity = %q by %q", count, action, by)
	}
	// An uploaded document package is stored as the plain file it is.
	w.send(token, "Ana", map[string]string{"x.dpage": "not a package"}, "")
	var kind string
	_ = w.s.App.DB().NewQuery("SELECT type FROM items WHERE name = 'x.dpage'").Row(&kind)
	if kind != "file" {
		t.Errorf("x.dpage is a %q, want a plain file", kind)
	}
}

func TestFileRequestLimits(t *testing.T) {
	limits := generous()
	limits.Upload = &counting{max: 2, seen: map[string]int{}}
	w := newWorld(t, limits)
	folder := w.item("", "Inbox", types.TypeFolder)
	token, id := w.request(folder.Id, `{"maxFileSize":10}`)

	res := w.send(token, "", map[string]string{"big.txt": strings.Repeat("x", 11)}, "")
	var out struct {
		Results []struct {
			Status string
			Code   int
		}
	}
	_ = json.NewDecoder(res.Body).Decode(&out)
	if res.StatusCode != http.StatusOK || len(out.Results) != 1 || out.Results[0].Status != "error" || out.Results[0].Code != http.StatusRequestEntityTooLarge {
		t.Fatalf("an oversize file = %d %+v", res.StatusCode, out)
	}
	if res := w.send(token, "", map[string]string{"ok.txt": "fits"}, ""); res.StatusCode != http.StatusOK {
		t.Fatalf("a file within the cap = %d", res.StatusCode)
	}
	// The third upload from the same address is refused.
	if res := w.send(token, "", map[string]string{"more.txt": "x"}, ""); res.StatusCode != http.StatusTooManyRequests {
		t.Fatalf("past the rate limit = %d, want 429", res.StatusCode)
	}
	// Another address has its own allowance.
	if res := w.send(token, "", map[string]string{"more.txt": "x"}, "198.51.100.7:1234"); res.StatusCode != http.StatusOK {
		t.Fatalf("another address = %d", res.StatusCode)
	}
	if got := w.children(folder.Id); len(got) != 2 {
		t.Errorf("stored = %v", got)
	}

	// Revoked and expired requests take nothing.
	rec := w.s.Do(testutil.Request{Method: "PATCH", URL: "/api/requests/" + id, Token: w.owner, Body: `{"revoked":true}`})
	if rec.Code != http.StatusOK {
		t.Fatal(rec.Body.String())
	}
	if res := w.send(token, "", map[string]string{"late.txt": "x"}, "203.0.113.9:1"); res.StatusCode != http.StatusGone {
		t.Errorf("a revoked request = %d, want 410", res.StatusCode)
	}
	if rec := w.s.Do(testutil.Request{Method: "GET", URL: "/api/public/r/" + token}); rec.Code != http.StatusGone {
		t.Errorf("a revoked request page = %d", rec.Code)
	}
	if rec := w.s.Do(testutil.Request{Method: "GET", URL: "/api/public/r/" + strings.Repeat("A", 43)}); rec.Code != http.StatusNotFound {
		t.Errorf("an unknown request = %d", rec.Code)
	}
}

func TestAFileRequestNeedsALiveFolderAndAShareLinkIsNotARequest(t *testing.T) {
	w := newWorld(t, generous())
	folder := w.item("", "Inbox", types.TypeFolder)
	file := w.file("", "a.txt", []byte("a"))
	if rec := w.s.Do(testutil.Request{Method: "POST", URL: "/api/folders/" + file.Id + "/requests", Token: w.owner, Body: `{}`}); rec.Code != http.StatusBadRequest {
		t.Errorf("a request on a file = %d", rec.Code)
	}
	shareToken, _ := w.share(folder.Id, `{}`)
	// A share token does not open a request, and a request token does not open a share.
	if rec := w.s.Do(testutil.Request{Method: "GET", URL: "/api/public/r/" + shareToken}); rec.Code != http.StatusNotFound {
		t.Errorf("a share token as a request = %d", rec.Code)
	}
	reqToken, _ := w.request(folder.Id, `{}`)
	if code := w.status(reqToken, ""); code != http.StatusNotFound {
		t.Errorf("a request token as a share = %d", code)
	}
	// And the Drop is not a way into the app: an upload endpoint with a share token takes nothing.
	if res := w.send(shareToken, "", map[string]string{"a.txt": "x"}, ""); res.StatusCode != http.StatusNotFound {
		t.Errorf("an upload with a share token = %d", res.StatusCode)
	}
}

func TestFileRequestsAcceptResumableUploads(t *testing.T) {
	w := newWorld(t, generous())
	folder := w.item("", "Inbox", types.TypeFolder)
	token, _ := w.request(folder.Id, `{"maxFileSize":100}`)
	enc := func(v string) string { return base64.StdEncoding.EncodeToString([]byte(v)) }
	create := func(name string, size int, tok string) *http.Response {
		return w.s.Do(testutil.Request{Method: "POST", URL: "/api/public/r-tus/", Headers: map[string]string{
			"Tus-Resumable": "1.0.0", "Upload-Length": fmt.Sprint(size),
			"Upload-Metadata": "name " + enc(name) + ",requestToken " + enc(tok),
		}}).Result()
	}
	if res := create("big.bin", 101, token); res.StatusCode != http.StatusRequestEntityTooLarge {
		t.Fatalf("an oversize upload = %d", res.StatusCode)
	}
	if res := create("a.bin", 5, strings.Repeat("A", 43)); res.StatusCode != http.StatusNotFound {
		t.Fatalf("an unknown token = %d", res.StatusCode)
	}
	res := create("a.bin", 5, token)
	if res.StatusCode != http.StatusCreated {
		t.Fatalf("create = %d", res.StatusCode)
	}
	loc := res.Header.Get("Location")
	rec := w.s.Do(testutil.Request{Method: "PATCH", URL: loc, Body: "hello", ContentType: "application/offset+octet-stream",
		Headers: map[string]string{"Tus-Resumable": "1.0.0", "Upload-Offset": "0"}})
	if rec.Code != http.StatusNoContent {
		t.Fatalf("patch = %d %s", rec.Code, rec.Body.String())
	}
	if got := w.children(folder.Id); len(got) != 1 || got[0] != "a.bin" {
		t.Fatalf("stored = %v", got)
	}
}
